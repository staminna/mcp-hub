import { lstat, mkdir, mkdtemp, readFile, rename, rm, writeFile } from "fs/promises";
import { dirname, join } from "path";
import { parseMarkdown, skillDirs } from "./markdown.js";
import { HUB_HOME } from "../config/defaults.js";
import { type RepoSkill, type SkillRepo } from "../types.js";

/**
 * Skills from public GitHub repos: list what a repo offers and copy one skill's
 * folder into the first skills folder (~/.claude/skills).
 *
 * - Install only ever downloads from a repo on the list: the built-in ones below plus
 *   the ones the user added from a URL (kept in skill-repos.json), never from an
 *   address sent along with the install. Importing one skill from a link puts the
 *   link's repo on the list first, then installs the same way.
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

/** Repos the user added from a URL, next to mcp-hub.json. */
export const CUSTOM_REPOS_PATH = join(HUB_HOME, "skill-repos.json");

const REPO_NAME = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})\/[A-Za-z0-9._-]{1,100}$/;

async function loadCustomRepos(): Promise<SkillRepo[]> {
  let saved: unknown;
  try {
    saved = JSON.parse(await readFile(CUSTOM_REPOS_PATH, "utf-8"));
  } catch {
    return []; // missing or unreadable: no added repos
  }
  const list = Array.isArray((saved as { repos?: unknown })?.repos) ? (saved as { repos: unknown[] }).repos : [];
  // A hand-edited file can hold anything: keep only well-formed entries
  return list.flatMap((r) => {
    const { repo, label, description } = (r ?? {}) as Record<string, unknown>;
    if (typeof repo !== "string" || !REPO_NAME.test(repo)) return [];
    return [{ repo, label: typeof label === "string" && label ? label : repo.split("/")[1], description: typeof description === "string" ? description : "", custom: true }];
  });
}

async function saveCustomRepos(repos: SkillRepo[]): Promise<void> {
  await mkdir(dirname(CUSTOM_REPOS_PATH), { recursive: true });
  const repoList = repos.map(({ repo, label, description }) => ({ repo, label, description }));
  await writeFile(CUSTOM_REPOS_PATH, JSON.stringify({ repos: repoList }, null, 2) + "\n", "utf-8");
}

/** The built-in repos, then the ones the user added. */
export async function allSkillRepos(): Promise<SkillRepo[]> {
  return [...SKILL_REPOS, ...await loadCustomRepos()];
}

const sameRepo = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

async function knownRepo(repo: string): Promise<string> {
  if (!(await allSkillRepos()).some((r) => r.repo === repo)) throw new SkillRepoError(`Unknown skills repo: ${repo}`);
  return repo;
}

/**
 * "owner/name" from what the user pasted: https://github.com/owner/name, github.com/owner/name/tree/main/skills,
 * git@github.com:owner/name.git or just owner/name. Only GitHub: that is where listing and install download from.
 */
export function parseRepoUrl(input: string): string {
  let s = input.trim().replace(/^git@github\.com:/i, "github.com/");
  s = s.replace(/^https?:\/\//i, "").replace(/^www\./i, "");
  if (/^github\.com\//i.test(s)) s = s.slice("github.com/".length);
  // GitHub owners have no dots, so a dot in the first part means another site
  else if (s.split("/")[0].includes(".")) throw new SkillRepoError("Only GitHub repos can be added, like https://github.com/owner/name");
  const [owner = "", name = ""] = s.split(/[/?#]/);
  const repo = `${owner}/${name.replace(/\.git$/i, "")}`;
  if (!REPO_NAME.test(repo) || repo.endsWith("/.") || repo.endsWith("/..")) {
    throw new SkillRepoError(`That isn't a GitHub repo address. Paste one like https://github.com/owner/name`);
  }
  return repo;
}

/** Check a GitHub repo has skills, then add it to the list. */
export async function addSkillRepo(url: string): Promise<SkillRepo> {
  const asked = parseRepoUrl(url);
  const existing = await allSkillRepos();
  const dup = existing.find((r) => sameRepo(r.repo, asked));
  if (dup) throw new SkillRepoError(`${dup.repo} is already on the list`, 409);

  // GitHub's own spelling of the name, so tabs, links and the cache agree
  const res = await github(`https://api.github.com/repos/${asked}`, asked).catch((err) => {
    throw err instanceof SkillRepoError && err.message.includes("HTTP 404")
      ? new SkillRepoError(`GitHub has no public repo called ${asked}`, 404)
      : err;
  });
  const info = (await res.json()) as { full_name?: string; name?: string; description?: string | null };
  const repo = typeof info.full_name === "string" && REPO_NAME.test(info.full_name) ? info.full_name : asked;
  if (existing.some((r) => sameRepo(r.repo, repo))) throw new SkillRepoError(`${repo} is already on the list`, 409);

  const { skills } = await loadListing(repo);
  if (skills.length === 0) throw new SkillRepoError(`${repo} has no skills: no folder in it holds a SKILL.md`);

  const added: SkillRepo = {
    repo,
    label: repo.split("/")[1],
    description: (typeof info.description === "string" ? info.description.trim() : "") || `Added by you: ${skills.length} skills.`,
    custom: true,
  };
  await saveCustomRepos([...await loadCustomRepos(), added]);
  return added;
}

/** Take a repo the user added off the list. Skills already installed from it stay. */
export async function removeSkillRepo(repo: string): Promise<void> {
  if (SKILL_REPOS.some((r) => r.repo === repo)) throw new SkillRepoError(`${repo} is built in and can't be removed`);
  const custom = await loadCustomRepos();
  if (!custom.some((r) => r.repo === repo)) throw new SkillRepoError(`Unknown skills repo: ${repo}`, 404);
  await saveCustomRepos(custom.filter((r) => r.repo !== repo));
  skillRepoCache.delete(repo);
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
  const { skills } = await loadListing(await knownRepo(repo));
  const root = skillDirs()[0];
  return Promise.all(skills.map(async (s) => ({ ...s, installed: await exists(join(root, s.id)) })));
}

/** Copy one skill's folder from a repo on the list into the skills folder. */
export async function installRepoSkill(repo: string, id: string): Promise<{ id: string; path: string; files: number }> {
  const { tree, skills } = await loadListing(await knownRepo(repo));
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

/**
 * The folder a pasted link points at inside its repo: what follows /tree/ or /blob/, without
 * a trailing SKILL.md. It still starts with the branch, and a branch name can hold slashes.
 */
function linkedPath(input: string): string[] {
  const m = input.trim().split(/[?#]/)[0].match(/github\.com\/[^/]+\/[^/]+\/(?:tree|blob)\/(.+)$/i);
  if (!m) return [];
  const parts = m[1].split("/").filter(Boolean).map((part) => {
    try { return decodeURIComponent(part); } catch { return part; }
  });
  if (parts.at(-1) === "SKILL.md") parts.pop();
  return parts;
}

/**
 * Install the one skill a GitHub link points at, e.g. github.com/owner/name/tree/main/skills/pdf.
 * The link's repo joins the list first, exactly as "Add repo" would add it, so install keeps
 * downloading only from repos on the list. A link to a repo with a single skill installs that one.
 */
export async function importSkill(url: string): Promise<{ id: string; path: string; files: number; repo: string; added: boolean }> {
  const asked = parseRepoUrl(url);
  const known = (await allSkillRepos()).find((r) => sameRepo(r.repo, asked));
  const { repo } = known ?? await addSkillRepo(asked);
  const { skills } = await loadListing(repo);

  const path = linkedPath(url);
  let skill = path.length === 0 && skills.length === 1 ? skills[0] : undefined;
  // The branch comes before the folder and may itself be several parts: try each split
  for (let i = 1; !skill && i < path.length; i++) skill = skills.find((s) => s.dir === path.slice(i).join("/"));
  if (!skill) {
    const listed = `${repo} is on your list${known ? "" : " now"}: pick the skill from its tab`;
    throw new SkillRepoError(path.length === 0
      ? `${repo} holds ${skills.length} skills. Paste the link to one skill's folder instead. ${listed}.`
      : `That link doesn't point at a skill's folder in ${repo}. ${listed}.`, 404);
  }
  return { ...await installRepoSkill(repo, skill.id), repo, added: !known };
}
