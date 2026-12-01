import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, symlinkSync } from "fs";
import { join } from "path";
import {
  CUSTOM_REPOS_PATH, SKILL_REPOS, SkillRepoError, addSkillRepo, allSkillRepos, importSkill, installRepoSkill, listRepoSkills, parseRepoUrl,
  removeSkillRepo, skillRepoCache,
} from "../src/content/skillRepos.js";
import { skillDirs } from "../src/content/markdown.js";
import { read, remove, write } from "./helpers.js";

const REPO = "anthropics/skills";
const root = skillDirs()[0]; // <throwaway home>/.claude/skills, set in tests/setup.ts

/** A pretend GitHub: the repo's tree, and the files raw.githubusercontent.com would serve. */
let tree: { path: string; mode: string; type: string; size?: number }[];
let files: Record<string, string | Buffer>;
const add = (path: string, content: string | Buffer, mode = "100644") => {
  files[path] = content;
  tree.push({ path, mode, type: "blob", size: Buffer.byteLength(content) });
};

const fetchMock = vi.fn(async (input: unknown) => {
  const url = String(input);
  if (url === `https://api.github.com/repos/${REPO}/git/trees/HEAD?recursive=1`) return new Response(JSON.stringify({ tree }));
  const path = decodeURIComponent(url.replace(`https://raw.githubusercontent.com/${REPO}/HEAD/`, ""));
  return path in files ? new Response(files[path]) : new Response("", { status: 404 });
});
const fetched = (part: string) => fetchMock.mock.calls.filter((c) => String(c[0]).includes(part)).length;

beforeEach(() => {
  skillRepoCache.clear();
  remove(root);
  tree = [];
  files = {};
  fetchMock.mockClear();
  vi.stubGlobal("fetch", fetchMock);
  add("README.md", "# Skills");
  tree.push({ path: "skills/pdf", mode: "040000", type: "tree" });
  add("skills/pdf/SKILL.md", "---\nname: PDF tools\ndescription: Fill and read PDFs\n---\n# PDF\n");
  add("skills/pdf/scripts/fill.py", "#!/usr/bin/env python3\n", "100755");
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("the list of skill repos", () => {
  it("is the known repos, each as owner/name", () => {
    expect(SKILL_REPOS.map((r) => r.repo)).toEqual([
      "anthropics/skills", "obra/superpowers", "vercel-labs/agent-skills", "huggingface/skills", "openai/skills", "ComposioHQ/awesome-claude-skills",
    ]);
    for (const r of SKILL_REPOS) expect(r.label && r.description).toBeTruthy();
  });
});

describe("listRepoSkills", () => {
  it("finds every folder with a SKILL.md and reads its name, description and size", async () => {
    add("skills/docx/SKILL.md", "Just text, no front matter");
    add("skills/blank/SKILL.md", '---\nname: "  "\ndescription: 7\n---\n');
    add("SKILL.md", "at the top: not inside a folder, so not a skill");
    add("skills/has space/SKILL.md", "---\nname: nope\n---\n");
    add("elsewhere/pdf/SKILL.md", "---\nname: Second pdf\n---\n");
    tree.push({ path: "skills/unread/SKILL.md", mode: "100644", type: "blob" }); // listed, but the file can't be fetched
    mkdirSync(join(root, "docx"), { recursive: true });

    const list = await listRepoSkills(REPO);
    expect(list.map((s) => s.id)).toEqual(["blank", "docx", "pdf", "unread"]);
    expect(list.find((s) => s.id === "pdf")).toEqual({
      id: "pdf", repo: REPO, dir: "skills/pdf", name: "PDF tools", description: "Fill and read PDFs",
      files: 2, bytes: Buffer.byteLength(files["skills/pdf/SKILL.md"]) + Buffer.byteLength(files["skills/pdf/scripts/fill.py"]),
      installed: false,
    });
    const brief = (id: string) => { const s = list.find((x) => x.id === id)!; return [s.name, s.description, s.installed, s.bytes > 0]; };
    expect(brief("docx")).toEqual(["docx", "", true, true]);
    expect(brief("blank")).toEqual(["blank", "", false, true]);
    expect(brief("unread")).toEqual(["unread", "", false, false]);
  });

  it("reads a big repo's skills a few at a time, not all at once", async () => {
    for (let i = 0; i < 40; i++) add(`skills/s${String(i).padStart(2, "0")}/SKILL.md`, `---\nname: S${i}\n---\n`);
    let open = 0, most = 0;
    vi.stubGlobal("fetch", vi.fn(async (input: unknown) => {
      open++;
      most = Math.max(most, open);
      await new Promise((r) => setTimeout(r, 1));
      open--;
      return fetchMock(input);
    }));
    const list = await listRepoSkills(REPO);
    expect(list).toHaveLength(41);
    expect(list.find((s) => s.id === "s39")!.name).toBe("S39");
    expect(most).toBe(16);
  });

  it("keeps a listing for ten minutes, so GitHub's hourly limit isn't used up", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    await listRepoSkills(REPO);
    await listRepoSkills(REPO);
    expect(fetched("api.github.com")).toBe(1);
    vi.setSystemTime(Date.now() + 9 * 60 * 1000);
    await listRepoSkills(REPO);
    expect(fetched("api.github.com")).toBe(1);
    vi.setSystemTime(Date.now() + 2 * 60 * 1000);
    await listRepoSkills(REPO);
    expect(fetched("api.github.com")).toBe(2);
  });

  it("only reads repos on the list", async () => {
    await expect(listRepoSkills("evil/repo")).rejects.toThrow("Unknown skills repo: evil/repo");
    await expect(installRepoSkill("evil/repo", "pdf")).rejects.toThrow("Unknown skills repo: evil/repo");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("says when GitHub's limit is used up, when it answers with an error, and when it can't be reached", async () => {
    const failing = async (res: () => Response) => {
      vi.stubGlobal("fetch", vi.fn(async () => res()));
      return listRepoSkills(REPO).then(() => null, (e: SkillRepoError) => e);
    };
    const limited = await failing(() => new Response("", { status: 403, headers: { "x-ratelimit-remaining": "0", "x-ratelimit-reset": "1795816858" } }));
    expect(limited!.message).toMatch(/^GitHub's hourly limit for anonymous requests is used up\. Try again after \d\d:\d\d\.$/);
    expect(limited!.status).toBe(429);
    const broken = await failing(() => new Response("", { status: 500 }));
    expect([broken!.message, broken!.status]).toEqual(["GitHub answered HTTP 500 for anthropics/skills", 502]);
    const offline = await failing(() => { throw new Error("offline"); });
    expect([offline!.message, offline!.status]).toEqual(["Couldn't reach GitHub for anthropics/skills", 502]);
    expect(offline).toBeInstanceOf(SkillRepoError);
  });

  it("reads a repo with nothing in it as no skills", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}")));
    expect(await listRepoSkills(REPO)).toEqual([]);
  });
});

describe("installRepoSkill", () => {
  it("copies the skill's whole folder, keeping scripts runnable", async () => {
    const bytes = Buffer.from([0, 255, 1, 254]);
    add("skills/pdf/assets/logo #1.bin", bytes);
    for (let i = 0; i < 9; i++) add(`skills/pdf/reference/part-${i}.md`, `part ${i}`); // more than one batch of downloads
    add("skills/docx/SKILL.md", "another skill: not copied");

    expect(await installRepoSkill(REPO, "pdf")).toEqual({ id: "pdf", path: join(root, "pdf"), files: 12 });
    expect(readdirSync(root)).toEqual(["pdf"]); // no temporary folder left, no other skill
    expect(read(join(root, "pdf", "SKILL.md"))).toBe(files["skills/pdf/SKILL.md"]);
    expect(read(join(root, "pdf", "reference", "part-8.md"))).toBe("part 8");
    expect(readFileSync(join(root, "pdf", "assets", "logo #1.bin"))).toEqual(bytes); // byte for byte, not as text
    const runnable = (...p: string[]) => (statSync(join(root, "pdf", ...p)).mode & 0o111) !== 0;
    expect([runnable("scripts", "fill.py"), runnable("SKILL.md")]).toEqual([true, false]);
    expect((await listRepoSkills(REPO)).find((s) => s.id === "pdf")!.installed).toBe(true);
  });

  it("never replaces a skill that's already there, not even a dangling link", async () => {
    write(join(root, "pdf", "SKILL.md"), "mine");
    const refused = await installRepoSkill(REPO, "pdf").catch((e: SkillRepoError) => e);
    expect(refused).toMatchObject({ status: 409, message: "pdf is already in your skills folder. Remove it there first to install it again." });
    expect(read(join(root, "pdf", "SKILL.md"))).toBe("mine");

    add("skills/docx/SKILL.md", "docx");
    skillRepoCache.clear();
    symlinkSync(join(root, "gone-away"), join(root, "docx"));
    await expect(installRepoSkill(REPO, "docx")).rejects.toMatchObject({ status: 409 });
    expect(fetched("raw.githubusercontent.com/anthropics/skills/HEAD/skills/pdf/scripts")).toBe(0); // nothing was downloaded
  });

  it("refuses a skill the repo doesn't have", async () => {
    await expect(installRepoSkill(REPO, "nope")).rejects.toThrow("anthropics/skills has no skill called nope");
    await expect(installRepoSkill(REPO, "../pdf")).rejects.toThrow("has no skill called ../pdf");
  });

  it.each([
    ["a symlink", { path: "skills/pdf/link", mode: "120000", type: "blob" }],
    ["a submodule", { path: "skills/pdf/vendor", mode: "160000", type: "commit" }],
    ["a path that climbs out", { path: "skills/pdf/../../.zshrc", mode: "100644", type: "blob" }],
    ["a path through .", { path: "skills/pdf/./x", mode: "100644", type: "blob" }],
    ["an empty path part", { path: "skills/pdf//x", mode: "100644", type: "blob" }],
    ["a backslash path", { path: "skills/pdf/a\\..\\b", mode: "100644", type: "blob" }],
  ])("won't install a skill that holds %s", async (_what, entry) => {
    tree.push(entry);
    await expect(installRepoSkill(REPO, "pdf")).rejects.toThrow("pdf holds links or odd paths, so the hub won't install it");
    expect(existsSync(root)).toBe(false);
    expect(fetched("fill.py")).toBe(0);
  });

  it("won't install a skill that's too big, by files or by size", async () => {
    for (let i = 0; i < 299; i++) tree.push({ path: `skills/pdf/many/${i}.txt`, mode: "100644", type: "blob", size: 1 });
    await expect(installRepoSkill(REPO, "pdf")).rejects.toThrow(/pdf is too big to install from here \(301 files, 0 MB\)/);

    tree = tree.filter((e) => !e.path.includes("/many/"));
    tree.push({ path: "skills/pdf/huge.bin", mode: "100644", type: "blob", size: 21 * 1024 * 1024 });
    skillRepoCache.clear();
    await expect(installRepoSkill(REPO, "pdf")).rejects.toThrow(/pdf is too big to install from here \(3 files, 21 MB\)/);
    expect(existsSync(root)).toBe(false);
  });

  it("leaves nothing behind when a download fails", async () => {
    tree.push({ path: "skills/pdf/missing.txt", mode: "100644", type: "blob", size: 3 });
    await expect(installRepoSkill(REPO, "pdf")).rejects.toThrow("GitHub answered HTTP 404 for skills/pdf/missing.txt");
    expect(existsSync(root)).toBe(false);
  });

  it("removes its temporary folder when writing fails", async () => {
    // "notes" is listed as a file and as a folder, so the second write can't happen
    add("skills/pdf/notes", "a file");
    add("skills/pdf/notes/inner.md", "inside it");
    await expect(installRepoSkill(REPO, "pdf")).rejects.toThrow();
    expect(readdirSync(root)).toEqual([]);
  });
});

describe("parseRepoUrl", () => {
  it("reads owner/name from the ways a GitHub repo gets pasted", () => {
    for (const url of [
      "https://github.com/acme/tools", "http://www.github.com/acme/tools/", "github.com/acme/tools.git",
      "https://github.com/acme/tools/tree/main/skills/pdf", "https://github.com/acme/tools?tab=readme", "git@github.com:acme/tools.git",
      "  acme/tools  ",
    ]) expect(parseRepoUrl(url)).toBe("acme/tools");
  });

  it("refuses other sites and anything that isn't a repo", () => {
    expect(() => parseRepoUrl("https://gitlab.com/acme/tools")).toThrow("Only GitHub repos can be added");
    expect(() => parseRepoUrl("https://example.com/skills.zip")).toThrow("Only GitHub repos can be added");
    for (const bad of ["", "acme", "https://github.com/acme", "github.com/-acme/tools", "acme/..", "acme/to ols"]) {
      expect(() => parseRepoUrl(bad), bad).toThrow(SkillRepoError);
    }
  });
});

describe("repos added from a URL", () => {
  const ADDED = "Acme/Tools";
  let exists: boolean;
  const addedFetch = vi.fn(async (input: unknown) => {
    const url = String(input);
    if (url.startsWith("https://api.github.com/repos/acme/tools") && !url.includes("/git/trees")) {
      return exists ? new Response(JSON.stringify({ full_name: ADDED, description: "Acme's skills" })) : new Response("", { status: 404 });
    }
    if (url === `https://api.github.com/repos/${ADDED}/git/trees/HEAD?recursive=1`) return new Response(JSON.stringify({ tree }));
    const path = decodeURIComponent(url.replace(`https://raw.githubusercontent.com/${ADDED}/HEAD/`, ""));
    return path in files ? new Response(files[path]) : new Response("", { status: 404 });
  });

  beforeEach(() => {
    remove(CUSTOM_REPOS_PATH);
    exists = true;
    addedFetch.mockClear();
    vi.stubGlobal("fetch", addedFetch);
  });

  it("checks the repo on GitHub, saves it with GitHub's spelling, and lists and installs from it", async () => {
    const added = await addSkillRepo("https://github.com/acme/tools");
    expect(added).toEqual({ repo: ADDED, label: "Tools", description: "Acme's skills", custom: true });
    expect(JSON.parse(read(CUSTOM_REPOS_PATH))).toEqual({ repos: [{ repo: ADDED, label: "Tools", description: "Acme's skills" }] });

    const all = await allSkillRepos();
    expect(all.slice(0, SKILL_REPOS.length)).toEqual(SKILL_REPOS);
    expect(all.at(-1)).toEqual(added);

    expect((await listRepoSkills(ADDED)).map((s) => s.id)).toEqual(["pdf"]);
    const done = await installRepoSkill(ADDED, "pdf");
    expect(readFileSync(join(done.path, "SKILL.md"), "utf-8")).toContain("PDF tools");
  });

  it("won't add the same repo twice, a built-in one, or one GitHub doesn't have", async () => {
    await addSkillRepo("acme/tools");
    await expect(addSkillRepo("github.com/ACME/tools")).rejects.toMatchObject({ status: 409, message: "Acme/Tools is already on the list" });
    await expect(addSkillRepo("https://github.com/anthropics/skills")).rejects.toThrow("anthropics/skills is already on the list");

    remove(CUSTOM_REPOS_PATH);
    exists = false;
    await expect(addSkillRepo("acme/tools")).rejects.toMatchObject({ status: 404, message: "GitHub has no public repo called acme/tools" });
    expect(existsSync(CUSTOM_REPOS_PATH)).toBe(false);
  });

  it("won't add a repo without skills", async () => {
    tree = [{ path: "README.md", mode: "100644", type: "blob", size: 1 }];
    await expect(addSkillRepo("acme/tools")).rejects.toThrow("Acme/Tools has no skills: no folder in it holds a SKILL.md");
    expect(existsSync(CUSTOM_REPOS_PATH)).toBe(false);
  });

  it("removes only repos you added, and keeps skills installed from them", async () => {
    await addSkillRepo("acme/tools");
    await installRepoSkill(ADDED, "pdf");
    await removeSkillRepo(ADDED);
    expect((await allSkillRepos()).map((r) => r.repo)).toEqual(SKILL_REPOS.map((r) => r.repo));
    expect(existsSync(join(root, "pdf", "SKILL.md"))).toBe(true);
    await expect(listRepoSkills(ADDED)).rejects.toThrow("Unknown skills repo: Acme/Tools");

    await expect(removeSkillRepo("anthropics/skills")).rejects.toThrow("anthropics/skills is built in and can't be removed");
    await expect(removeSkillRepo("nobody/here")).rejects.toMatchObject({ status: 404 });
  });

  it("imports the one skill a link points at, putting its repo on the list first", async () => {
    add("skills/docx/SKILL.md", "---\nname: Word\n---\n");
    const done = await importSkill("https://github.com/acme/tools/tree/main/skills/pdf");
    expect(done).toEqual({ id: "pdf", path: join(root, "pdf"), files: 2, repo: ADDED, added: true });
    expect(read(join(root, "pdf", "SKILL.md"))).toContain("PDF tools");
    expect((await allSkillRepos()).at(-1)!.repo).toBe(ADDED);

    // A link to the SKILL.md itself, on a branch whose name has a slash, with a query: same folder
    const again = await importSkill("https://github.com/acme/tools/blob/feature/x/skills/docx/SKILL.md?plain=1");
    expect(again).toMatchObject({ id: "docx", repo: ADDED, added: false });
    expect(JSON.parse(read(CUSTOM_REPOS_PATH)).repos).toHaveLength(1);
    // Still never replaces what's there
    await expect(importSkill("github.com/acme/tools/tree/main/skills/pdf")).rejects.toMatchObject({ status: 409 });
  });

  it("imports from a link to a repo that holds a single skill, and asks for a folder when it holds more", async () => {
    expect(await importSkill("https://github.com/acme/tools")).toMatchObject({ id: "pdf", added: true });
    remove(root);
    skillRepoCache.clear();
    add("skills/docx/SKILL.md", "---\nname: Word\n---\n");
    await expect(importSkill("acme/tools")).rejects.toMatchObject({
      status: 404, message: "Acme/Tools holds 2 skills. Paste the link to one skill's folder instead. Acme/Tools is on your list: pick the skill from its tab.",
    });
  });

  it("says when a link points at no skill, and that its repo is on the list now", async () => {
    await expect(importSkill("https://github.com/acme/tools/tree/main/skills/nope")).rejects.toMatchObject({
      status: 404, message: "That link doesn't point at a skill's folder in Acme/Tools. Acme/Tools is on your list now: pick the skill from its tab.",
    });
    expect((await allSkillRepos()).at(-1)!.repo).toBe(ADDED);
    // A path that isn't valid percent-encoding is matched as it stands
    await expect(importSkill("https://github.com/acme/tools/tree/main/skills/%E0%A4%A")).rejects.toThrow("doesn't point at a skill's folder");
    // Only GitHub, and only repos that exist and hold skills
    await expect(importSkill("https://example.com/pdf.zip")).rejects.toThrow("Only GitHub repos can be added");
    remove(CUSTOM_REPOS_PATH);
    exists = false;
    await expect(importSkill("https://github.com/acme/tools/tree/main/skills/pdf")).rejects.toMatchObject({ status: 404 });
    expect(existsSync(join(root, "pdf"))).toBe(false);
  });

  it("ignores a broken or hand-edited list file", async () => {
    write(CUSTOM_REPOS_PATH, "not json");
    expect(await allSkillRepos()).toEqual(SKILL_REPOS);
    write(CUSTOM_REPOS_PATH, JSON.stringify({ repos: [{ repo: "../etc" }, { repo: "ok/one" }, null, "x"] }));
    expect((await allSkillRepos()).at(-1)).toEqual({ repo: "ok/one", label: "one", description: "", custom: true });
  });
});
