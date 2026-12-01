import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach, vi } from "vitest";
import { existsSync } from "fs";
import { type Server } from "http";
import { join } from "path";
import { createServer } from "../src/server/index.js";
import { localOnly } from "../src/server/guard.js";
import { HUB_CONFIG_PATH, HUB_ENV_PATH } from "../src/config/defaults.js";
import { saveConfig, loadConfig } from "../src/config/store.js";
import { getAdapter } from "../src/targets/registry.js";
import { CUSTOM_REPOS_PATH, skillRepoCache } from "../src/content/skillRepos.js";
import { server, config, write, read, readJson, remove, home } from "./helpers.js";

let srv: Server;
let base = "";
const api = async (method: string, path: string, body?: unknown) => {
  const res = await fetch(base + path, {
    method,
    headers: body === undefined ? undefined : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json: any = undefined;
  try { json = JSON.parse(text); } catch { /* not json */ }
  return { status: res.status, json, text, type: res.headers.get("content-type") ?? "" };
};

const node = process.execPath;
beforeAll(async () => {
  srv = createServer().listen(0);
  await new Promise((r) => srv.once("listening", r));
  const a = srv.address();
  base = `http://127.0.0.1:${typeof a === "object" && a ? a.port : 0}`;
});
afterAll(() => srv.close());

beforeEach(async () => {
  remove(join(home(), ".cursor"));
  remove(HUB_ENV_PATH);
  await saveConfig(config([
    server({ id: "alpha", name: "Alpha", command: node, args: ["-e", "process.exit(0)"], targets: ["cursor"] }),
    server({ id: "beta", name: "Beta", disabled: true, targets: ["cursor"] }),
  ]));
});

describe("servers API", () => {
  it("lists and gets servers", async () => {
    expect((await api("GET", "/api/servers")).json.map((s: any) => s.id)).toEqual(["alpha", "beta"]);
    expect((await api("GET", "/api/servers/alpha")).json.name).toBe("Alpha");
    expect((await api("GET", "/api/servers/nope")).status).toBe(404);
  });

  it("creates servers with defaults and an id from the name", async () => {
    const r = await api("POST", "/api/servers", { name: "My New Server", command: "npx" });
    expect(r.status).toBe(201);
    expect(r.json).toMatchObject({ id: "my-new-server", transport: "stdio", tags: [], disabled: false, targets: "*" });
    const full = await api("POST", "/api/servers", {
      id: "x", name: "X", transport: "sse", url: "http://x", tags: ["t"], disabled: true, targets: ["cursor"], description: "d",
    });
    expect(full.json).toMatchObject({ id: "x", transport: "sse", tags: ["t"], disabled: true, targets: ["cursor"] });
    expect((await api("POST", "/api/servers", {})).status).toBe(400);
  });

  it("moves a pasted token out of mcp-hub.json into .env on create", async () => {
    const token = "ghp_abcdefghijklmnopqrstuvwxyz123456";
    const r = await api("POST", "/api/servers", { name: "gh", command: "npx", env: { GITHUB_TOKEN: token, MODE: "fast" } });
    expect(r.json.env).toEqual({ GITHUB_TOKEN: "${GH_GITHUB_TOKEN}", MODE: "fast" });
    expect(read(HUB_CONFIG_PATH)).not.toContain(token);
    expect(read(HUB_ENV_PATH)).toContain(`GH_GITHUB_TOKEN=${token}`);
  });

  it("moves a key typed into a header out of mcp-hub.json, on create and on edit", async () => {
    const remote = { name: "Acme", transport: "streamable-http", url: "https://acme.example/mcp" };
    const made = await api("POST", "/api/servers", { ...remote, headers: { Authorization: "Bearer first-key-1234", "x-api-key": "${ACME_KEY}", Accept: "application/json" } });
    expect(made.json.headers).toEqual({ Authorization: "${ACME_AUTHORIZATION}", "x-api-key": "${ACME_KEY}", Accept: "application/json" });
    expect(read(HUB_ENV_PATH)).toContain("ACME_AUTHORIZATION=Bearer first-key-1234");

    // editing the server and typing a new key: same treatment, and the old value is replaced
    const edited = await api("PUT", "/api/servers/acme", { ...remote, headers: { Authorization: "Bearer second-key-5678" }, env: { ACME_TOKEN: "tok_abcdefgh" } });
    expect(edited.json).toMatchObject({ id: "acme", headers: { Authorization: "${ACME_AUTHORIZATION}" }, env: { ACME_TOKEN: "${ACME_ACME_TOKEN}" } });
    const env = read(HUB_ENV_PATH);
    expect(env).toContain("ACME_AUTHORIZATION=Bearer second-key-5678");
    expect(env).not.toContain("first-key-1234");
    expect(env).toContain("ACME_ACME_TOKEN=tok_abcdefgh");
    const saved = read(HUB_CONFIG_PATH);
    for (const secret of ["first-key-1234", "second-key-5678", "tok_abcdefgh"]) expect(saved).not.toContain(secret);
    expect((await api("GET", "/api/secrets")).json.find((v: any) => v.name === "ACME_AUTHORIZATION")).toEqual({ name: "ACME_AUTHORIZATION", source: "env-file", usedBy: ["acme"] });
  });

  it("replaces a server on PUT, so cleared fields are removed", async () => {
    await api("PUT", "/api/servers/alpha", { name: "Alpha", command: "node", cwd: "/somewhere" });
    const r = await api("PUT", "/api/servers/alpha", { name: "Alpha 2", command: "node", id: "ignored" });
    expect(r.json).toEqual({ tags: [], disabled: false, targets: "*", transport: "stdio", name: "Alpha 2", command: "node", id: "alpha" });
    expect((await loadConfig()).servers.find((s) => s.id === "alpha")!.cwd).toBeUndefined();
    expect((await api("PUT", "/api/servers/alpha", { command: "x" })).status).toBe(400);
    expect((await api("PUT", "/api/servers/nope", { name: "n" })).status).toBe(404);
  });

  it("deletes and toggles", async () => {
    expect((await api("POST", "/api/servers/beta/toggle")).json.disabled).toBe(false);
    expect((await api("POST", "/api/servers/nope/toggle")).status).toBe(404);
    expect((await api("DELETE", "/api/servers/beta")).status).toBe(204);
    expect((await api("DELETE", "/api/servers/beta")).status).toBe(404);
    expect((await loadConfig()).servers.map((s) => s.id)).toEqual(["alpha"]);
  });

  it("checks health of one server and of all enabled ones", async () => {
    expect((await api("POST", "/api/servers/alpha/health")).json.status).toBe("healthy");
    expect((await api("POST", "/api/servers/nope/health")).status).toBe(404);
    const all = (await api("GET", "/api/health")).json;
    expect(all.map((r: any) => r.serverId)).toEqual(["alpha"]);
  });

  it("returns JSON 500 instead of crashing when mcp-hub.json is broken", async () => {
    write(HUB_CONFIG_PATH, "{ broken");
    const r = await api("GET", "/api/servers");
    expect(r.status).toBe(500);
    expect(r.json.error).toMatch(/JSON/);
    expect((await api("GET", "/api/skills")).status).toBe(200); // server still up
  });
});

describe("targets and sync API", () => {
  it("lists targets with ~ paths and whether they exist", async () => {
    write(getAdapter("cursor").configPath, { mcpServers: {} });
    const ts = (await api("GET", "/api/targets")).json;
    expect(ts).toHaveLength(8);
    expect(ts.find((t: any) => t.name === "cursor")).toMatchObject({ label: "Cursor", icon: "⌨️", path: "~/.cursor/mcp.json", exists: true });
    expect(ts.find((t: any) => t.name === "vscode").exists).toBe(false);
  });

  it("turns an editor off and on, and off editors are skipped by sync and diff", async () => {
    expect((await api("GET", "/api/targets")).json.every((t: any) => t.enabled)).toBe(true);
    expect((await api("PUT", "/api/targets/cursor", { enabled: false })).json).toEqual({ name: "cursor", enabled: false });
    expect((await loadConfig()).settings.disabledTargets).toEqual(["cursor"]);
    expect((await api("GET", "/api/targets")).json.find((t: any) => t.name === "cursor").enabled).toBe(false);
    expect((await api("POST", "/api/sync/all")).json.map((r: any) => r.target)).not.toContain("cursor");
    expect((await api("GET", "/api/sync/diff")).json.targets.map((t: any) => t.name)).not.toContain("cursor");
    expect((await api("POST", "/api/targets/cursor/sync")).json.error).toMatch(/turned off/);
    await api("PUT", "/api/targets/cursor", { enabled: true });
    expect((await loadConfig()).settings.disabledTargets).toEqual([]);
    expect((await api("PUT", "/api/targets/nope", { enabled: false })).status).toBe(400);
    expect((await api("PUT", "/api/targets/cursor", { enabled: "no" })).status).toBe(400);
  });

  it("syncs one target, keeping unmanaged servers", async () => {
    write(getAdapter("cursor").configPath, { mcpServers: { theirs: { command: "t" } } });
    const r = await api("POST", "/api/targets/cursor/sync");
    expect(r.json).toMatchObject({ target: "cursor", added: ["alpha"], unmanaged: ["theirs"] });
    expect(Object.keys(readJson(getAdapter("cursor").configPath).mcpServers).sort()).toEqual(["alpha", "theirs"]);
    expect((await api("POST", "/api/targets/nope/sync")).status).toBe(400);
  });

  it("syncs every target", async () => {
    const r = await api("POST", "/api/sync/all");
    expect(r.json).toHaveLength(8);
  });

  it("syncs a remote server's headers with the key filled in, names them in the diff, and holds back while the key is missing", async () => {
    const cursor = getAdapter("cursor");
    await saveConfig(config([server({
      id: "acme", transport: "streamable-http", command: undefined, args: undefined, url: "https://acme.example/mcp",
      headers: { Authorization: "Bearer ${ACME_KEY}", "X-New": "1" }, targets: ["cursor"],
    })]));
    const before = { mcpServers: { acme: { url: "https://acme.example/mcp", headers: { Authorization: "Bearer old-header-value-000", "X-Old": "1" } } } };
    write(cursor.configPath, before);

    // no value for ACME_KEY yet: nothing is written, and the placeholder never reaches the editor
    const held = await api("POST", "/api/targets/cursor/sync");
    expect(held.json.skipped).toEqual([{ id: "acme", missing: ["ACME_KEY"] }]);
    expect(readJson(cursor.configPath)).toEqual(before);

    write(HUB_ENV_PATH, "ACME_KEY=sentinel-header-value-789\n");
    const diff = await api("GET", "/api/sync/diff");
    expect(diff.text).not.toContain("sentinel-header-value-789");
    expect(diff.text).not.toContain("old-header-value-000");
    expect(diff.json.targets.find((t: any) => t.name === "cursor").servers).toEqual([
      { id: "acme", action: "update", fields: ["headers.Authorization", "headers.X-Old (removed)", "headers.X-New (new)"] },
    ]);

    expect((await api("POST", "/api/targets/cursor/sync")).json.updated).toEqual(["acme"]);
    expect(readJson(cursor.configPath).mcpServers.acme).toEqual({
      url: "https://acme.example/mcp", headers: { Authorization: "Bearer sentinel-header-value-789", "X-New": "1" },
    });
  });

  it("diffs every target with ids and field names, never values", async () => {
    write(HUB_ENV_PATH, "ALPHA_TOKEN=sentinel-token-value-123\n");
    await saveConfig(config([
      server({ id: "alpha", env: { T: "${ALPHA_TOKEN}" }, targets: ["cursor"] }),
      server({ id: "fresh", targets: ["cursor"] }),
    ]));
    write(getAdapter("cursor").configPath, { mcpServers: {
      alpha: { command: "node", args: ["server.js"], env: { T: "old-real-token-456" } },
      theirs: { command: "t" },
    } });
    const r = await api("GET", "/api/sync/diff");
    expect(r.text).not.toContain("sentinel-token-value-123");
    expect(r.text).not.toContain("old-real-token-456");
    const c = r.json.targets.find((t: any) => t.name === "cursor");
    expect(c).toEqual({
      name: "cursor", label: "Cursor", hasChanges: true,
      servers: [{ id: "alpha", action: "update", fields: ["env.T"] }, { id: "fresh", action: "add", fields: [] }],
    });
    expect(r.json.targets.find((t: any) => t.name === "vscode")).toMatchObject({ hasChanges: false, servers: [] });
  });

  it("reports an unreadable editor config in the diff instead of diffing against {}", async () => {
    write(getAdapter("cursor").configPath, "{ broken");
    const c = (await api("GET", "/api/sync/diff")).json.targets.find((t: any) => t.name === "cursor");
    expect(c).toMatchObject({ hasChanges: false });
    expect(c.error).toMatch(/isn't valid JSON/);
  });
});

describe("import API", () => {
  it("imports from an editor and returns the log", async () => {
    write(getAdapter("cursor").configPath, { mcpServers: { fresh: { command: "f" } } });
    const r = await api("POST", "/api/import/cursor");
    expect(r.json.logs.join("\n")).toMatch(/\+ fresh/);
    expect((await loadConfig()).servers.map((s) => s.id)).toContain("fresh");
  });

  it("rejects unknown editors with JSON 400", async () => {
    const r = await api("POST", "/api/import/nope");
    expect(r).toMatchObject({ status: 400, json: { error: "Unknown target: nope" } });
  });

  it("restores console.log and returns JSON 500 when the import fails", async () => {
    write(getAdapter("cursor").configPath, { mcpServers: { fresh: { command: "f" } } });
    write(HUB_CONFIG_PATH, "{ broken");
    const log = console.log;
    const r = await api("POST", "/api/import/cursor");
    expect(r.status).toBe(500);
    expect(console.log).toBe(log);
  });
});

describe("discover API", () => {
  it("serves npm search and running processes", async () => {
    expect(Array.isArray((await api("GET", "/api/discover/running")).json)).toBe(true);
    const orig = globalThis.fetch;
    const spy = vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init) => {
      if (String(url).startsWith("https://registry.npmjs.org")) {
        return new Response(JSON.stringify({ objects: [{ package: { name: String(url).includes("text=mcp-server") ? "default" : "q" } }] }));
      }
      return orig(url as string, init);
    });
    try {
      expect((await api("GET", "/api/discover/npm?q=x")).json.results[0].name).toBe("q");
      expect((await api("GET", "/api/discover/npm")).json).toMatchObject({ results: [{ name: "default" }], total: 1, pageSize: 250 });
    } finally {
      spy.mockRestore();
    }
  });

  /** Answer calls to one outside host from `reply`, pass the rest (the test's own calls to the hub) through. */
  const outside = (host: string, reply: (url: string) => Response) => {
    const orig = globalThis.fetch;
    const seen: string[] = [];
    const spy = vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init) => {
      if (!String(url).startsWith(host)) return orig(url as string, init);
      seen.push(String(url));
      return reply(String(url));
    });
    return { seen, restore: () => spy.mockRestore() };
  };

  it("pages the npm search, starting at page 1 for anything that isn't a page number", async () => {
    const npm = outside("https://registry.npmjs.org", () => new Response(JSON.stringify({ total: 90, objects: [] })));
    try {
      for (const page of ["3", "0", "abc", "1.5"]) await api("GET", `/api/discover/npm?q=x&page=${page}`);
      expect(npm.seen.map((u) => new URL(u).searchParams.get("from"))).toEqual(["500", "0", "0", "0"]);
    } finally {
      npm.restore();
    }
  });

  it("serves a page of the MCP Registry, and says when it can't be reached", async () => {
    let status = 200;
    const registry = outside("https://registry.modelcontextprotocol.io", () =>
      new Response(JSON.stringify({ servers: [{ server: { name: "a/b" } }], metadata: { nextCursor: "next" } }), { status }));
    try {
      const page = await api("GET", "/api/discover/official?q=%20git%20&cursor=a%2Fb%3A1");
      expect(page.json).toEqual({ results: [{ name: "a/b", source: "official" }], nextCursor: "next" });
      await api("GET", "/api/discover/official?q=%20%20");
      expect(registry.seen.map((u) => new URL(u).search)).toEqual([
        "?limit=100&version=latest&search=git&cursor=a%2Fb%3A1",
        "?limit=100&version=latest",
      ]);
      status = 503;
      const down = await api("GET", "/api/discover/official");
      expect([down.status, down.json.error]).toEqual([502, "The MCP Registry answered HTTP 503"]);
    } finally {
      registry.restore();
    }
  });
});

describe("skill repos API", () => {
  const skillsDir = join(home(), ".claude", "skills");
  let github: (url: string) => Response;
  let spy: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    skillRepoCache.clear();
    remove(skillsDir);
    github = (url) => url.startsWith("https://api.github.com/")
      ? new Response(JSON.stringify({ tree: [{ path: "skills/demo/SKILL.md", mode: "100644", type: "blob", size: 24 }] }))
      : new Response("---\nname: Demo\n---\nhello");
    const orig = globalThis.fetch;
    spy = vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init) =>
      /^https:\/\/(api\.github\.com|raw\.githubusercontent\.com)\//.test(String(url)) ? github(String(url)) : orig(url as string, init));
  });
  afterEach(() => spy.mockRestore());

  it("lists the repos and a repo's skills", async () => {
    const repos = await api("GET", "/api/skill-repos");
    expect(repos.json.map((r: { repo: string }) => r.repo)).toContain("anthropics/skills");
    const skills = await api("GET", "/api/skill-repos/skills?repo=anthropics%2Fskills");
    expect(skills.json).toEqual([{ id: "demo", repo: "anthropics/skills", dir: "skills/demo", name: "Demo", description: "", files: 1, bytes: 24, installed: false }]);
    const unknown = await api("GET", "/api/skill-repos/skills");
    expect([unknown.status, unknown.json.error]).toEqual([400, "Unknown skills repo: "]);
  });

  it("installs a skill once, into the skills folder", async () => {
    const bad = await api("POST", "/api/skill-repos/install", { repo: "anthropics/skills" });
    expect([bad.status, bad.json.error]).toEqual([400, "repo and id required"]);
    const done = await api("POST", "/api/skill-repos/install", { repo: "anthropics/skills", id: "demo" });
    expect([done.status, done.json]).toEqual([201, { id: "demo", path: "~/.claude/skills/demo", files: 1 }]);
    expect(read(join(skillsDir, "demo", "SKILL.md"))).toBe("---\nname: Demo\n---\nhello");
    expect((await api("GET", "/api/skills")).json.map((s: { id: string }) => s.id)).toEqual(["demo"]);
    const again = await api("POST", "/api/skill-repos/install", { repo: "anthropics/skills", id: "demo" });
    expect(again.status).toBe(409);
    const other = await api("POST", "/api/skill-repos/install", { repo: "evil/repo", id: "demo" });
    expect([other.status, other.json.error]).toEqual([400, "Unknown skills repo: evil/repo"]);
  });

  it("adds a repo from a URL and removes it again", async () => {
    remove(CUSTOM_REPOS_PATH);
    const inner = github;
    github = (url) => url === "https://api.github.com/repos/acme/tools"
      ? new Response(JSON.stringify({ full_name: "acme/tools", description: "Tools" })) : inner(url);
    const missing = await api("POST", "/api/skill-repos", {});
    expect([missing.status, missing.json.error]).toEqual([400, "url required"]);
    const elsewhere = await api("POST", "/api/skill-repos", { url: "https://gitlab.com/acme/tools" });
    expect(elsewhere.status).toBe(400);

    const added = await api("POST", "/api/skill-repos", { url: "https://github.com/acme/tools" });
    expect([added.status, added.json]).toEqual([201, { repo: "acme/tools", label: "tools", description: "Tools", custom: true }]);
    expect((await api("GET", "/api/skill-repos")).json.at(-1).repo).toBe("acme/tools");
    expect((await api("POST", "/api/skill-repos/install", { repo: "acme/tools", id: "demo" })).status).toBe(201);
    expect((await api("POST", "/api/skill-repos", { url: "acme/tools" })).status).toBe(409);

    expect((await api("DELETE", "/api/skill-repos?repo=anthropics%2Fskills")).status).toBe(400);
    expect((await api("DELETE", "/api/skill-repos?repo=acme%2Ftools")).json).toEqual({ ok: true });
    expect((await api("GET", "/api/skill-repos")).json.map((r: { repo: string }) => r.repo)).not.toContain("acme/tools");
  });

  it("imports the skill a GitHub link points at", async () => {
    const missing = await api("POST", "/api/skill-repos/import", {});
    expect([missing.status, missing.json.error]).toEqual([400, "url required"]);
    const elsewhere = await api("POST", "/api/skill-repos/import", { url: "https://example.com/demo.zip" });
    expect(elsewhere.status).toBe(400);
    const wrong = await api("POST", "/api/skill-repos/import", { url: "https://github.com/anthropics/skills/tree/main/skills/nope" });
    expect([wrong.status, wrong.json.error]).toEqual([404, "That link doesn't point at a skill's folder in anthropics/skills. anthropics/skills is on your list: pick the skill from its tab."]);
    const done = await api("POST", "/api/skill-repos/import", { url: "https://github.com/anthropics/skills/tree/main/skills/demo" });
    expect([done.status, done.json]).toEqual([201, { id: "demo", path: "~/.claude/skills/demo", files: 1, repo: "anthropics/skills", added: false }]);
    expect(read(join(skillsDir, "demo", "SKILL.md"))).toBe("---\nname: Demo\n---\nhello");
  });

  it("can't be asked to install by another website", async () => {
    const res = await fetch(base + "/api/skill-repos/install", {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: "https://evil.example" },
      body: JSON.stringify({ repo: "anthropics/skills", id: "demo" }),
    });
    expect(res.status).toBe(403);
    expect(existsSync(join(skillsDir, "demo"))).toBe(false);
  });

  it("passes on GitHub's refusals, and answers 500 for anything unexpected", async () => {
    github = () => new Response("", { status: 403, headers: { "x-ratelimit-remaining": "0", "x-ratelimit-reset": "1795816858" } });
    const limited = await api("GET", "/api/skill-repos/skills?repo=anthropics%2Fskills");
    expect(limited.status).toBe(429);
    expect(limited.json.error).toMatch(/hourly limit/);
    github = () => new Response("<html>not json</html>");
    expect((await api("GET", "/api/skill-repos/skills?repo=anthropics%2Fskills")).status).toBe(500);
  });
});

describe("skills and memories API", () => {
  const skill = () => join(home(), ".claude", "skills", "demo", "SKILL.md");
  const memory = () => join(home(), ".claude", "projects", "-proj", "memory", "note.md");
  beforeEach(() => {
    write(skill(), "---\nname: demo\ndescription: A demo\n---\n# Demo\n");
    write(memory(), "---\nname: note\n---\nremember\n");
  });

  it("lists, reads and writes files in place", async () => {
    expect((await api("GET", "/api/skills")).json.map((s: any) => s.id)).toEqual(["demo"]);
    expect((await api("GET", "/api/memories")).json.map((m: any) => m.file)).toEqual(["note.md"]);
    const f = (await api("GET", `/api/skills/file?path=${encodeURIComponent(skill())}`)).json;
    expect(f).toMatchObject({ frontmatter: { name: "demo" }, body: "# Demo\n" });
    expect((await api("PUT", "/api/memories/file", { path: memory(), content: "new" })).json).toEqual({ ok: true });
    expect(read(memory())).toBe("new");
  });

  it("refuses paths outside the folders, bad bodies and missing files", async () => {
    expect((await api("GET", "/api/skills/file?path=/etc/hosts")).status).toBe(400);
    expect((await api("GET", "/api/skills/file")).status).toBe(400);
    expect((await api("PUT", "/api/skills/file", { path: skill() })).status).toBe(400);
    expect((await fetch(base + "/api/skills/file", { method: "PUT" })).status).toBe(400); // no body
    expect((await api("PUT", "/api/skills/file", { path: "/tmp/x.md", content: "x" })).status).toBe(400);
  });
});

describe("localhost-only guard", () => {
  const raw = (path: string, method: string, headers: Record<string, string>) =>
    new Promise<number>((resolve, reject) => {
      // fetch won't let us set Host, so use http directly
      import("http").then(({ request }) => {
        const req = request(base + path, { method, headers }, (res) => { res.resume(); resolve(res.statusCode!); });
        req.on("error", reject);
        req.end();
      });
    });

  it("rejects requests for another host name (DNS rebinding)", async () => {
    expect(await raw("/api/servers", "GET", { Host: "evil.example" })).toBe(403);
    expect(await raw("/api/servers", "GET", { Host: "localhost:3847" })).toBe(200);
    expect(await raw("/api/servers", "GET", { Host: "[::1]:3847" })).toBe(200);
  });

  it("rejects writes from other sites, allows the dashboard, the dev proxy and the CLI", async () => {
    const before = (await loadConfig()).servers.map((s) => s.disabled);
    expect(await raw("/api/servers/alpha/toggle", "POST", { Host: "127.0.0.1", Origin: "https://evil.example" })).toBe(403);
    expect(await raw("/api/servers/alpha/toggle", "POST", { Host: "127.0.0.1", "Sec-Fetch-Site": "cross-site" })).toBe(403);
    expect(await raw("/api/servers/alpha/toggle", "POST", { Host: "127.0.0.1", Origin: "not a url" })).toBe(403);
    expect((await loadConfig()).servers.map((s) => s.disabled)).toEqual(before);
    expect(await raw("/api/servers/alpha/toggle", "POST", { Host: "localhost:3847", Origin: "http://localhost:3847", "Sec-Fetch-Site": "same-origin" })).toBe(200);
    expect(await raw("/api/servers/alpha/toggle", "POST", { Host: "localhost:3847", Origin: "http://localhost:5173" })).toBe(200);
    expect(await raw("/api/servers/alpha/toggle", "POST", { Host: "127.0.0.1" })).toBe(200);
    // Reading from another origin's page is still blocked by the browser (no CORS headers); GETs aren't Origin-checked
    expect(await raw("/api/servers", "GET", { Host: "127.0.0.1", Origin: "https://evil.example" })).toBe(200);
  });

  it("rejects a missing or malformed Host header", () => {
    const run = (headers: Record<string, string>) => {
      let status = 0;
      let error = "";
      const res = { status: (c: number) => ((status = c), res), json: (b: { error: string }) => ((error = b.error), res) };
      const next = vi.fn();
      localOnly()({ headers, method: "GET" } as any, res as any, next);
      return { status, error, next };
    };
    expect(run({})).toMatchObject({ status: 403, error: 'Host "" isn\'t allowed; open the dashboard via localhost' });
    expect(run({ host: "LOCALHOST:x:y" })).toMatchObject({ status: 403, error: expect.stringContaining('"localhost:x:y"') });
    expect(run({ host: "localhost" }).next).toHaveBeenCalled();
  });

  it("accepts an extra host chosen with --host", async () => {
    const s2 = createServer({ hosts: ["Mybox.lan"] }).listen(0);
    await new Promise((r) => s2.once("listening", r));
    const a = s2.address();
    const port = typeof a === "object" && a ? a.port : 0;
    const { request } = await import("http");
    const code = await new Promise<number>((resolve) => {
      request(`http://127.0.0.1:${port}/api/servers`, { headers: { Host: `mybox.lan:${port}` } }, (res) => { res.resume(); resolve(res.statusCode!); }).end();
    });
    expect(code).toBe(200);
    s2.close();
  });
});

describe("dashboard", () => {
  it("serves the built dashboard when it exists", async () => {
    const r = await api("GET", "/");
    expect(r.status).toBe(200);
    expect(r.type).toMatch(/html/);
  });

  it("explains how to build it when it doesn't", async () => {
    vi.resetModules();
    vi.doMock("fs", async (orig) => {
      const fs = await orig<typeof import("fs")>();
      return { ...fs, existsSync: (p: string) => (String(p).endsWith(join("web", "index.html")) ? false : fs.existsSync(p)) };
    });
    const { createServer: fresh } = await import("../src/server/index.js");
    const s2 = fresh().listen(0);
    await new Promise((r) => s2.once("listening", r));
    const a = s2.address();
    const res = await fetch(`http://127.0.0.1:${typeof a === "object" && a ? a.port : 0}/`);
    expect(await res.text()).toMatch(/npm run build/);
    s2.close();
    vi.doUnmock("fs");
  });
});

describe("secrets API (write-only .env)", () => {
  beforeEach(async () => {
    write(HUB_ENV_PATH, "# my tokens\nALPHA_TOKEN=sentinel-secret-789\nUNUSED=zzz-unused-value\n");
    await saveConfig(config([
      server({ id: "alpha", env: { T: "${ALPHA_TOKEN}" }, args: ["--key=${MISSING_KEY}"] }),
      server({ id: "beta", env: { T: "${ALPHA_TOKEN}", H: "${HOME}" } }),
    ]));
  });

  it("lists names, where each comes from and who uses it, never values", async () => {
    const r = await api("GET", "/api/secrets");
    expect(r.text).not.toContain("sentinel-secret-789");
    expect(r.text).not.toContain("zzz-unused-value");
    expect(r.json).toEqual([
      { name: "ALPHA_TOKEN", source: "env-file", usedBy: ["alpha", "beta"] },
      { name: "HOME", source: "environment", usedBy: ["beta"] },
      { name: "MISSING_KEY", source: "missing", usedBy: ["alpha"] },
      { name: "UNUSED", source: "env-file", usedBy: [] },
    ]);
  });

  it("sets and replaces values in .env, keeping comments; the response has no value", async () => {
    const r = await api("PUT", "/api/secrets/MISSING_KEY", { value: "  new-value  " });
    expect(r.json).toEqual({ name: "MISSING_KEY", source: "env-file" });
    await api("PUT", "/api/secrets/ALPHA_TOKEN", { value: "rotated" });
    expect(read(HUB_ENV_PATH)).toBe("# my tokens\nALPHA_TOKEN=rotated\nUNUSED=zzz-unused-value\nMISSING_KEY=new-value\n");
  });

  it("validates names and values", async () => {
    expect((await api("PUT", "/api/secrets/1BAD", { value: "x" })).json.error).toMatch(/letters, digits/);
    expect((await api("PUT", "/api/secrets/OK", { value: "  " })).json.error).toBe("Enter a value");
    expect((await api("PUT", "/api/secrets/OK", {})).status).toBe(400);
    expect((await api("PUT", "/api/secrets/OK", { value: "a\nB=injected" })).json.error).toMatch(/line breaks/);
    expect((await fetch(base + "/api/secrets/OK", { method: "PUT" })).status).toBe(400);
    expect(read(HUB_ENV_PATH)).not.toMatch(/injected|OK=/);
  });

  it("removes a key, or 404s if it isn't in .env", async () => {
    expect((await api("DELETE", "/api/secrets/UNUSED")).status).toBe(204);
    expect(read(HUB_ENV_PATH)).not.toMatch(/UNUSED/);
    expect((await api("DELETE", "/api/secrets/UNUSED")).status).toBe(404);
  });

  it("can't be changed from another site", async () => {
    const res = await fetch(base + "/api/secrets/ALPHA_TOKEN", {
      method: "PUT", headers: { "Content-Type": "application/json", Origin: "https://evil.example" }, body: JSON.stringify({ value: "pwned" }),
    });
    expect(res.status).toBe(403);
    expect(read(HUB_ENV_PATH)).toMatch(/ALPHA_TOKEN=sentinel-secret-789/);
  });
});
