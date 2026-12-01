import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach, vi } from "vitest";
import { type Server } from "http";
import { execFileSync } from "child_process";
import { join } from "path";
import { mkdirSync, writeFileSync } from "fs";
import { createServer } from "../src/server/index.js";
import { HUB_ENV_PATH, HUB_HOME } from "../src/config/defaults.js";
import { AGENTS_PATH } from "../src/agents/store.js";
import { GitHubError, github, githubToken, repoFromRemote, sys, NOT_CONNECTED } from "../src/github/client.js";
import { gitInfo, listProjects } from "../src/github/git.js";
import { tilde } from "../src/fs/paths.js";
import { WORKTREES_DIR, workplace } from "../src/agents/worktree.js";
import { home, remove, write } from "./helpers.js";

/** Scripted GitHub: each call is recorded; `answer` decides the response. */
let calls: { method: string; url: string; body?: any; auth?: string }[] = [];
let answer: (method: string, path: string, body?: any) => { status?: number; json?: unknown } = () => ({ json: {} });
const realFetch = sys.fetch;
const realRun = sys.run;

beforeEach(() => {
  calls = [];
  remove(HUB_ENV_PATH);
  delete process.env.GITHUB_TOKEN;
  delete process.env.GH_TOKEN;
  sys.fetch = async (url, init) => {
    const path = url.replace("https://api.github.com", "");
    const body = init.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ method: String(init.method), url: path, body, auth: (init.headers as Record<string, string>).Authorization });
    const { status = 200, json } = answer(String(init.method), path, body);
    return new Response(status === 204 ? null : JSON.stringify(json ?? {}), { status });
  };
  // gh isn't signed in unless a test says so; git runs for real
  sys.run = async (cmd, args, cwd) => {
    if (cmd === "gh") throw new Error("gh: not logged in");
    return realRun(cmd, args, cwd);
  };
});
afterEach(() => {
  sys.fetch = realFetch;
  sys.run = realRun;
});

describe("GitHub token", () => {
  it("comes from .env first, then the environment, then gh, else none", async () => {
    expect(await githubToken()).toBeNull();
    sys.run = async () => "gho_from_cli\n";
    expect(await githubToken()).toEqual({ token: "gho_from_cli", source: "gh" });
    sys.run = async () => "  ";
    expect(await githubToken()).toBeNull();
    process.env.GH_TOKEN = "from-env";
    expect(await githubToken()).toEqual({ token: "from-env", source: "environment" });
    write(HUB_ENV_PATH, "GITHUB_TOKEN=from-file\n");
    expect(await githubToken()).toEqual({ token: "from-file", source: ".env" });
  });

  it("the real runner runs commands and reports failures", async () => {
    expect((await realRun("node", ["-e", "process.stdout.write('hi')"])).trim()).toBe("hi");
    await expect(realRun("node", ["-e", "process.exit(3)"])).rejects.toThrow();
    // the real fetch is only a thin pass-through to the global one
    const spy = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("{}"));
    await realFetch("https://api.github.com/x", { method: "GET" });
    expect(spy).toHaveBeenCalledWith("https://api.github.com/x", { method: "GET" });
    spy.mockRestore();
  });
});

describe("github()", () => {
  it("sends the token and returns JSON, nothing for 204, and GitHub's message on errors", async () => {
    await expect(github("GET", "/user")).rejects.toThrow(NOT_CONNECTED);
    process.env.GITHUB_TOKEN = "t1";
    answer = (m, p) => (p === "/gone" ? { status: 204 } : p === "/bad" ? { status: 422, json: { message: "Validation Failed", errors: [{ message: "title is missing" }] } }
      : p === "/plain" ? { status: 500, json: {} } : p === "/forbidden" ? { status: 403, json: { message: "Nope" } } : { json: { ok: m } });
    expect(await github("GET", "/user")).toEqual({ ok: "GET" });
    expect(calls[0].auth).toBe("Bearer t1");
    expect(await github("DELETE", "/gone")).toBeUndefined();
    await expect(github("POST", "/bad", { a: 1 })).rejects.toThrow("GitHub: Validation Failed (title is missing)");
    await expect(github("GET", "/plain")).rejects.toThrow("GitHub answered 500");
    const err = await github("GET", "/forbidden").catch((e) => e);
    expect(err).toBeInstanceOf(GitHubError);
    expect(err.status).toBe(403);
    expect(err.message).toBe("GitHub: Nope");
    sys.fetch = async () => new Response("not json", { status: 502 });
    await expect(github("GET", "/x")).rejects.toThrow("GitHub answered 502");
  });

  it("treats GraphQL errors as failures", async () => {
    process.env.GITHUB_TOKEN = "t";
    answer = () => ({ json: { errors: [{ message: "Must have admin rights" }] } });
    await expect(github("POST", "/graphql", { query: "x" })).rejects.toThrow("GitHub: Must have admin rights");
  });

  it("reads owner/name from https and ssh remotes", () => {
    expect(repoFromRemote("https://github.com/acme/app.git")).toBe("acme/app");
    expect(repoFromRemote("git@github.com:acme/my.app.git\n")).toBe("acme/my.app");
    expect(repoFromRemote("https://github.com/acme/app/")).toBe("acme/app");
    expect(repoFromRemote("https://gitlab.com/acme/app.git")).toBeNull();
    expect(repoFromRemote("")).toBeNull();
  });
});

describe("git info", () => {
  const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, stdio: "pipe" });

  it("reads branch, changes, branches, last commit and the GitHub repo", async () => {
    const dir = join(home(), "code", "app");
    mkdirSync(dir, { recursive: true });
    git(dir, "init", "-q", "-b", "main");
    expect((await gitInfo(dir))!).toMatchObject({ branch: "main", changes: 0, branches: [], ahead: 0, behind: 0 });
    git(dir, "-c", "user.name=T", "-c", "user.email=t@example.com", "commit", "-q", "--allow-empty", "-m", "first");
    git(dir, "checkout", "-q", "-b", "feat/x");
    writeFileSync(join(dir, "new.txt"), "hi");
    git(dir, "remote", "add", "origin", "git@github.com:acme/app.git");
    const info = (await gitInfo(dir))!;
    expect(info).toMatchObject({ branch: "feat/x", changes: 1, repo: "acme/app" });
    expect(info.branches.sort()).toEqual(["feat/x", "main"]);
    expect(info.lastCommit).toMatchObject({ subject: "first" });
    expect(new Date(info.lastCommit!.when).getTime()).toBeGreaterThan(0);
  });

  it("parses upstream, ahead and behind", async () => {
    sys.run = async (cmd, args) => {
      if (args[0] === "status") return "## main...origin/main [ahead 2, behind 1]\n M a.ts\n";
      throw new Error("no");
    };
    mkdirSync(join(home(), "fake"), { recursive: true });
    expect(await gitInfo(join(home(), "fake"))).toEqual({ branch: "main", branches: [], changes: 1, upstream: "origin/main", ahead: 2, behind: 1 });
    sys.run = async () => "garbage";
    expect((await gitInfo(join(home(), "fake")))!.branch).toBe("HEAD");
  });

  it("is null for a missing folder or one that isn't a repo", async () => {
    expect(await gitInfo(join(home(), "nowhere"))).toBeNull();
    sys.run = async () => { throw new Error("not a git repository"); };
    expect(await gitInfo(home())).toBeNull();
  });

  it("lists the hub folder and each agent folder once, with ~ for home", async () => {
    const projects = await listProjects("/hub", [{ id: "a", cwd: join(home(), "w") }, { id: "b", cwd: join(home(), "w") }, { id: "c", cwd: "/hub" }]);
    expect(projects.map((p) => [p.shortPath, p.agents, p.hub])).toEqual([["/hub", ["c"], true], ["~/w", ["a", "b"], false]]);
    expect(tilde("/u/me", "/u/me")).toBe("~");
    expect(tilde("/u/me2/x", "/u/me")).toBe("/u/me2/x");
    expect(tilde("/", "/u/me")).toBe("/");
    expect((await listProjects("/", []))[0].name).toBe("/");
  });
});

describe("GitHub API", () => {
  let srv: Server;
  let base = "";
  const api = async (method: string, path: string, body?: unknown) => {
    const res = await fetch(base + path, {
      method,
      headers: body === undefined ? undefined : { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    let json: any;
    try { json = JSON.parse(text); } catch { /* empty */ }
    return { status: res.status, json };
  };
  beforeAll(async () => {
    srv = createServer().listen(0);
    await new Promise((r) => srv.once("listening", r));
    const a = srv.address();
    base = `http://127.0.0.1:${typeof a === "object" && a ? a.port : 0}`;
  });
  afterAll(() => srv.close());
  beforeEach(() => { process.env.GITHUB_TOKEN = "tok"; });

  const rawIssue = (n: number, extra: object = {}) => ({
    number: n, title: `Issue ${n}`, body: null, state: "open", html_url: `https://github.com/a/b/issues/${n}`, node_id: `I_${n}`,
    user: { login: "ana" }, labels: [{ name: "bug" }, "ui", {}], comments: 2, created_at: "2026-11-01T00:00:00Z", updated_at: "2026-11-02T00:00:00Z", ...extra,
  });
  const rawPull = (n: number, extra: object = {}) => ({ ...rawIssue(n), head: { ref: "feat" }, base: { ref: "main" }, merged_at: null, draft: true, ...extra });

  it("says who it's signed in as, never the token, and when it can't reach GitHub", async () => {
    answer = () => ({ json: { login: "octo" } });
    const s = await api("GET", "/api/github/status");
    expect(s.json).toEqual({ connected: true, login: "octo", source: "environment" });
    expect(JSON.stringify(s.json)).not.toContain("tok");
    answer = () => ({ status: 401, json: { message: "Bad credentials" } });
    expect((await api("GET", "/api/github/status")).json).toEqual({ connected: false, source: "environment", error: "GitHub: Bad credentials" });
    delete process.env.GITHUB_TOKEN;
    expect((await api("GET", "/api/github/status")).json).toEqual({ connected: false });
    expect((await api("GET", "/api/github/repos/a/b/issues")).status).toBe(401);
  });

  it("refuses odd repo names and numbers before calling GitHub", async () => {
    expect((await api("GET", "/api/github/repos/a%2F..%2Fx/b/issues")).status).toBe(400);
    expect((await api("PATCH", "/api/github/repos/a/b/issues/0", {})).status).toBe(400);
    expect((await api("GET", "/api/github/repos/a/b/pulls/x")).status).toBe(400);
    expect(calls).toHaveLength(0);
  });

  it("reads a repo and its branches", async () => {
    answer = (_m, p) => (p.endsWith("/branches?per_page=100") ? { json: [{ name: "main" }, { name: "dev" }] }
      : { json: { full_name: "a/b", description: null, default_branch: "main", private: false, html_url: "u", open_issues_count: 3 } });
    expect((await api("GET", "/api/github/repos/a/b")).json).toEqual({ fullName: "a/b", description: "", defaultBranch: "main", private: false, url: "u", openIssues: 3 });
    expect((await api("GET", "/api/github/repos/a/b/branches")).json).toEqual(["main", "dev"]);
  });

  it("lists every repo the account can reach, page by page and never more than ten pages", async () => {
    const page = (n: number, from: number) => Array.from({ length: n }, (_, i) => ({ full_name: `octo/r${from + i}`, private: i === 0 }));
    answer = (_m, p) => ({ json: p.endsWith("&page=1") ? page(100, 0) : page(3, 100) });
    const r = await api("GET", "/api/github/repos");
    expect(r.json).toHaveLength(103);
    expect(r.json[0]).toEqual({ fullName: "octo/r0", private: true });
    expect(r.json[102]).toEqual({ fullName: "octo/r102", private: false });
    expect(calls.map((c) => c.url)).toEqual(["/user/repos?per_page=100&sort=pushed&page=1", "/user/repos?per_page=100&sort=pushed&page=2"]);

    calls = [];
    answer = () => ({ json: page(100, 0) });
    expect((await api("GET", "/api/github/repos")).json).toHaveLength(1000);
    expect(calls).toHaveLength(10);

    answer = () => ({ status: 403, json: { message: "API rate limit exceeded" } });
    expect(await api("GET", "/api/github/repos")).toEqual({ status: 403, json: { error: "GitHub: API rate limit exceeded" } });
  });

  it("lists, creates, edits, closes, comments on and deletes issues", async () => {
    answer = (m, p, body) => {
      if (p.startsWith("/repos/a/b/issues?")) return { json: [rawIssue(1), rawIssue(2, { pull_request: {} })] };
      if (m === "POST" && p === "/repos/a/b/issues") return { status: 201, json: rawIssue(3, { title: body.title, user: null }) };
      if (m === "PATCH") return { json: rawIssue(1, { ...body }) };
      if (p.endsWith("/comments?per_page=100")) return { json: [{ id: 9, user: null, body: "hi", created_at: "x" }] };
      if (m === "POST" && p.endsWith("/comments")) return { status: 201, json: { id: 10, user: { login: "me" }, body: body.body, created_at: "y" } };
      if (m === "GET" && p === "/repos/a/b/issues/1") return { json: rawIssue(1) };
      if (p === "/graphql") return { json: { data: {} } };
      return { status: 404, json: { message: "Not Found" } };
    };
    const list = await api("GET", "/api/github/repos/a/b/issues?state=closed");
    expect(list.json).toEqual([{ number: 1, title: "Issue 1", body: "", state: "open", author: "ana", labels: ["bug", "ui"], comments: 2,
      createdAt: "2026-11-01T00:00:00Z", updatedAt: "2026-11-02T00:00:00Z", url: "https://github.com/a/b/issues/1" }]);
    expect(calls[0].url).toBe("/repos/a/b/issues?state=closed&per_page=50");
    await api("GET", "/api/github/repos/a/b/issues?state=weird");
    expect(calls.at(-1)!.url).toContain("state=open");

    expect((await api("POST", "/api/github/repos/a/b/issues", { title: "  " })).status).toBe(400);
    const created = await api("POST", "/api/github/repos/a/b/issues", { title: "New", body: "B", extra: "dropped", labels: ["x"] });
    expect(created.status).toBe(201);
    expect(created.json.author).toBe("ghost");
    expect(calls.at(-1)!.body).toEqual({ title: "New", body: "B" });

    expect((await api("PATCH", "/api/github/repos/a/b/issues/1", { state: "closed", number: 5 })).json.state).toBe("closed");
    expect(calls.at(-1)!.body).toEqual({ state: "closed" });

    expect((await api("GET", "/api/github/repos/a/b/issues/1/comments")).json).toEqual([{ id: 9, author: "ghost", body: "hi", createdAt: "x" }]);
    expect((await api("POST", "/api/github/repos/a/b/issues/1/comments", { body: " " })).status).toBe(400);
    expect((await api("POST", "/api/github/repos/a/b/issues/1/comments", { body: "Thanks" })).json).toEqual({ id: 10, author: "me", body: "Thanks", createdAt: "y" });

    expect((await api("DELETE", "/api/github/repos/a/b/issues/1")).status).toBe(204);
    expect(calls.at(-1)!.body.variables).toEqual({ id: "I_1" });
    expect((await api("DELETE", "/api/github/repos/a/b/issues/7")).json.error).toBe("GitHub: Not Found");
  });

  it("lists, reads, opens, edits and merges pull requests", async () => {
    answer = (m, p, body) => {
      if (p.startsWith("/repos/a/b/pulls?")) return { json: [rawPull(4)] };
      if (m === "GET" && p === "/repos/a/b/pulls/4") return { json: rawPull(4, { merged: false, mergeable: true, mergeable_state: "clean", additions: 3, deletions: 1, changed_files: 2, merged_at: "z" }) };
      if (m === "POST") return { status: 201, json: rawPull(5, { title: body.title, draft: undefined }) };
      if (m === "PATCH") return { json: rawPull(4, body) };
      if (m === "PUT") return { json: { merged: true, message: "Pull Request successfully merged", sha: "abc" } };
      return { status: 418, json: {} };
    };
    expect((await api("GET", "/api/github/repos/a/b/pulls")).json[0]).toMatchObject({ number: 4, draft: true, merged: false, head: "feat", base: "main" });
    expect((await api("GET", "/api/github/repos/a/b/pulls/4")).json).toMatchObject({ mergeable: true, mergeableState: "clean", additions: 3, deletions: 1, changedFiles: 2, merged: false });
    expect((await api("POST", "/api/github/repos/a/b/pulls", { title: "T", head: "feat" })).status).toBe(400);
    const made = await api("POST", "/api/github/repos/a/b/pulls", { title: "T", head: "feat", base: "main", draft: true, body: "B" });
    expect(made.json).toMatchObject({ number: 5, draft: false });
    expect(calls.at(-1)!.body).toEqual({ title: "T", body: "B", head: "feat", base: "main", draft: true });
    expect((await api("PATCH", "/api/github/repos/a/b/pulls/4", { state: "closed" })).json.state).toBe("closed");
    expect((await api("PUT", "/api/github/repos/a/b/pulls/4/merge", { method: "squash" })).json).toEqual({ merged: true, message: "Pull Request successfully merged", sha: "abc" });
    expect(calls.at(-1)!.body).toEqual({ merge_method: "squash" });
    await api("PUT", "/api/github/repos/a/b/pulls/4/merge", { method: "force" });
    expect(calls.at(-1)!.body).toEqual({ merge_method: "merge" });
    expect((await api("GET", "/api/github/repos/a/b/pulls/9")).status).toBe(418);
  });

  it("passes other errors on as 500s, and odd GitHub statuses as 502", async () => {
    sys.fetch = async () => { throw new Error("network down"); };
    expect((await api("GET", "/api/github/repos/a/b/issues")).json.error).toBe("network down");
    sys.fetch = async () => new Response("{}", { status: 302 });
    expect((await api("GET", "/api/github/repos/a/b/issues")).status).toBe(502);
  });

  it("lists projects: the hub folder and each agent's folder, with agents' own branches", async () => {
    const proj = join(home(), "proj");
    mkdirSync(proj, { recursive: true });
    const g = (...args: string[]) => execFileSync("git", args, { cwd: proj, stdio: "pipe" });
    g("init", "-q", "-b", "main");
    g("-c", "user.name=T", "-c", "user.email=t@example.com", "commit", "-q", "--allow-empty", "-m", "first");
    const agents = [
      { id: "ana", name: "Ana", instructions: "", servers: [], cwd: proj, allowedTools: [], canDelegate: false },
      { id: "bo", name: "Bo", instructions: "", servers: [], cwd: proj, allowedTools: [], canDelegate: false, ownBranch: false },
      { id: "cy", name: "Cy", instructions: "", servers: [], cwd: join(home(), "gone"), allowedTools: [], canDelegate: false },
      { id: "di", name: "Di", instructions: "", servers: [], cwd: home(), allowedTools: [], canDelegate: false },
    ];
    write(AGENTS_PATH, agents);
    let r = await api("GET", "/api/projects");
    expect(r.json.map((p: any) => [p.path, p.hub, p.agents])).toEqual([[HUB_HOME, true, []], [proj, false, ["ana", "bo"]], [join(home(), "gone"), false, ["cy"]], [home(), false, ["di"]]]);
    expect(r.json[1].agentBranches).toEqual([]); // no worktree made yet
    // once ana has worked: her branch, a commit ahead, a file not committed
    const place = await workplace(agents[0] as any);
    execFileSync("git", ["-c", "user.name=T", "-c", "user.email=t@example.com", "commit", "-q", "--allow-empty", "-m", "work"], { cwd: place.dir });
    writeFileSync(join(place.dir, "draft.md"), "x");
    r = await api("GET", "/api/projects");
    expect(r.json[1].agentBranches).toEqual([{ agent: "ana", branch: "meshora/ana", changes: 1, ahead: 1 }]);
    remove(AGENTS_PATH);
    remove(WORKTREES_DIR);
  });
});
