import { lstat, mkdir, mkdtemp, rename, rm, writeFile } from "fs/promises";
import { dirname, join } from "path";
import { parseMarkdown, skillDirs } from "./markdown.js";
import { type RepoSkill, type SkillRepo } from "../types.js";

/**
 * Skills from public GitHub repos: list what a repo offers and copy one skill's
 * folder into the first skills folder (~/.claude/skills).
 *
 * - The repo list is fixed on purpose: install only ever downloads from these,
 *   never from an address the browser sends.
 * - Install never replaces a skill that's already there, and never runs what it copies.
 */
export const SKILL_REPOS: SkillRepo[] = [
  { repo: "anthropics/skills", label: "Anthropic", description: "Anthropic's public skills: documents, design, MCP and skill building." },
  { repo: "obra/superpowers", label: "Superpowers", description: "A software development method as skills: planning, tests first, debugging, review." },
  { repo: "vercel-labs/agent-skills", label: "Vercel", description: "Vercel's skills for React, React Native and deploying." },
  { repo: "huggingface/skills", label: "Hugging Face", description: "Skills for the Hugging Face Hub: models, datasets, training, Spaces." },
  { repo: "openai/skills", label: "OpenAI", description: "OpenAI's skills catalog, written for Codex. Most work in Claude too." },
  { repo: "ComposioHQ/awesome-claude-skills", label: "Composio", description: "A large community collection, including hundreds of app automations through Composio." },
];

/** SKILL.md files read at once: a repo can hold hundreds. */
const READ_AT_ONCE = 16;

/** A listing or install refused for a reason the user can act on. `status` is the HTTP code to answer with. */
export class SkillRepoError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message);
  }
}

interface TreeEntry {
  path: string;
  mode: string;
  type: string;
  size?: number;
}

interface Listing {
  at: number;
  tree: TreeEntry[];
  skills: Omit<RepoSkill, "installed">[];
}

// GitHub allows 60 anonymous API requests an hour; a listing costs one, so keep it a while
const CACHE_MS = 10 * 60 * 1000;
const MAX_FILES = 300;
const MAX_BYTES = 20 * 1024 * 1024;
const SKILL_ID = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

/** Listings by repo. Exported so tests can start clean. */
export const skillRepoCache = new Map<string, Listing>();

async function github(url: string, what: string): Promise<Response> {
  let res: Response;
  try {
    res = await fetch(url, { signal: AbortSignal.timeout(20000) });
  } catch {
    throw new SkillRepoError(`Couldn't reach GitHub for ${what}`, 502);
  }
  if (res.ok) return res;
  if (res.headers.get("x-ratelimit-remaining") === "0") {
    const back = new Date(Number(res.headers.get("x-ratelimit-reset")) * 1000);
    const time = back.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
    throw new SkillRepoError(`GitHub's hourly limit for anonymous requests is used up. Try again after ${time}.`, 429);
  }
  throw new SkillRepoError(`GitHub answered HTTP ${res.status} for ${what}`, 502);
}

const rawUrl = (repo: string, path: string) =>
  `https://raw.githubusercontent.com/${repo}/HEAD/${path.split("/").map(encodeURIComponent).join("/")}`;

const exists = (path: string) => lstat(path).then(() => true, () => false);

function knownRepo(repo: string): string {
  if (!SKILL_REPOS.some((r) => r.repo === repo)) throw new SkillRepoError(`Unknown skills repo: ${repo}`);
  return repo;
}

async function loadListing(repo: string): Promise<Listing> {
  const hit = skillRepoCache.get(repo);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit;

  // One request for every path in the repo; a skill is any folder holding a SKILL.md
  const res = await github(`https://api.github.com/repos/${repo}/git/trees/HEAD?recursive=1`, repo);
  const { tree = [] } = (await res.json()) as { tree?: TreeEntry[] };

  const dirs = new Map<string, string>(); // id → folder; the first folder with a name wins
  for (const e of tree) {
    const m = e.type === "blob" ? e.path.match(/^((?:.*\/)?([^/]+))\/SKILL\.md$/) : null;
    if (m && SKILL_ID.test(m[2]) && !dirs.has(m[2])) dirs.set(m[2], m[1]);
  }

  const read = async ([id, dir]: [string, string]) => {
    const inside = tree.filter((e) => e.type === "blob" && e.path.startsWith(dir + "/"));
    // A SKILL.md that can't be read still lists, by folder name
    const text = await github(rawUrl(repo, `${dir}/SKILL.md`), id).then((r) => r.text()).catch(() => "");
    const { frontmatter } = parseMarkdown(text);
    return {
      id,
      repo,
      dir,
      name: typeof frontmatter.name === "string" && frontmatter.name.trim() ? frontmatter.name.trim() : id,
      description: typeof frontmatter.description === "string" ? frontmatter.description.trim() : "",
      files: inside.length,
      bytes: inside.reduce((n, e) => n + (e.size ?? 0), 0),
    };
  };
  const all = [...dirs];
  const skills: Omit<RepoSkill, "installed">[] = [];
  for (let i = 0; i < all.length; i += READ_AT_ONCE) skills.push(...await Promise.all(all.slice(i, i + READ_AT_ONCE).map(read)));

  const listing: Listing = { at: Date.now(), tree, skills: skills.sort((a, b) => a.id.localeCompare(b.id)) };
  skillRepoCache.set(repo, listing);
  return listing;
}

export async function listRepoSkills(repo: string): Promise<RepoSkill[]> {
  const { skills } = await loadListing(knownRepo(repo));
  const root = skillDirs()[0];
  return Promise.all(skills.map(async (s) => ({ ...s, installed: await exists(join(root, s.id)) })));
}

/** Copy one skill's folder from a known repo into the skills folder. */
export async function installRepoSkill(repo: string, id: string): Promise<{ id: string; path: string; files: number }> {
  const { tree, skills } = await loadListing(knownRepo(repo));
  const skill = skills.find((s) => s.id === id);
  if (!skill) throw new SkillRepoError(`${repo} has no skill called ${id}`);

  const root = skillDirs()[0];
  const dest = join(root, id);
  // lstat, so a broken link counts too: nothing that's there is ever replaced
  if (await exists(dest)) throw new SkillRepoError(`${id} is already in your skills folder. Remove it there first to install it again.`, 409);

  const prefix = skill.dir + "/";
  const entries = tree.filter((e) => e.path.startsWith(prefix) && e.type !== "tree");
  const plain = (e: TreeEntry) => e.type === "blob" && (e.mode === "100644" || e.mode === "100755");
  const parts = (e: TreeEntry) => e.path.slice(prefix.length).split("/");
  if (!entries.every((e) => plain(e) && parts(e).every((p) => p && p !== "." && p !== ".." && !p.includes("\\")))) {
    throw new SkillRepoError(`${id} holds links or odd paths, so the hub won't install it. Copy it by hand if you trust it.`);
  }
  if (entries.length > MAX_FILES || skill.bytes > MAX_BYTES) {
    throw new SkillRepoError(`${id} is too big to install from here (${entries.length} files, ${Math.round(skill.bytes / 1024 / 1024)} MB).`);
  }

  // Download everything first: a failed download then leaves nothing on disk
  const bodies: Buffer[] = [];
  for (let i = 0; i < entries.length; i += 8) {
    bodies.push(...await Promise.all(entries.slice(i, i + 8).map(async (e) =>
      Buffer.from(await (await github(rawUrl(repo, e.path), e.path)).arrayBuffer()))));
  }

  // Written next to the destination, then moved into place in one step
  await mkdir(root, { recursive: true });
  const tmp = await mkdtemp(join(root, `.${id}-`));
  try {
    for (const [i, e] of entries.entries()) {
      const file = join(tmp, ...parts(e));
      await mkdir(dirname(file), { recursive: true });
      // Scripts stay runnable, as a git clone would leave them
      await writeFile(file, bodies[i], { mode: e.mode === "100755" ? 0o755 : 0o644 });
    }
    await rename(tmp, dest);
  } catch (err) {
    await rm(tmp, { recursive: true, force: true });
    throw err;
  }
  return { id, path: dest, files: entries.length };
}
