import { describe, it, expect, vi, beforeEach, afterEach, beforeAll, afterAll } from "vitest";

const answers = vi.hoisted(() => [] as string[]);
vi.mock("readline/promises", () => ({ createInterface: () => ({ question: async () => answers.shift()!, close: () => {} }) }));
import { type Server } from "http";
import { existsSync, mkdirSync } from "fs";
import { join } from "path";
import { cachedCopies, checkUpdates, newer, npxCache, packageOf, processes, runningOf, system, uvCache, uvVersions } from "../src/update/check.js";
import { runUpdates } from "../src/update/run.js";
import { updateCommand } from "../src/cli/commands/update.js";
import { createServer } from "../src/server/index.js";
import { loadConfig, saveConfig } from "../src/config/store.js";
import { getAdapter, getTargetNames } from "../src/targets/registry.js";
import { type UpdateEvent, type UpdateItem } from "../src/types.js";
import { server as base, config, write, readJson, remove, captureLog } from "./helpers.js";
import { type McpServer } from "../src/types.js";

const server = (o: Partial<McpServer> & { id: string }) => base({ name: o.id, ...o });

const cursor = getAdapter("cursor");
const original = { ...system };

/** Latest versions the fake npm and PyPI answer with; anything else is a 404. */
let npm: Record<string, string>;
let pypi: Record<string, string>;
let ps: string;
const stopped: number[] = [];
const cleaned: string[] = [];

/** Put a package in npx's cache, as npx leaves it. */
const npxHas = (hash: string, name: string, version: string) =>
  write(join(npxCache(), hash, "node_modules", ...name.split("/"), "package.json"), { name, version });
/** Put a package in uvx's cache, as uv leaves it. */
const uvHas = (env: string, distName: string) => mkdirSync(join(uvCache(), env, "lib", "python3.12", "site-packages", `${distName}.dist-info`), { recursive: true });

const realFetch = globalThis.fetch;
beforeEach(async () => {
  for (const name of getTargetNames()) remove(getAdapter(name).configPath);
  remove(npxCache());
  remove(uvCache());
  await saveConfig(config([]));
  npm = {};
  pypi = {};
  ps = "";
  stopped.length = 0;
  cleaned.length = 0;
  system.ps = async () => ps;
  system.stop = (pid) => { if (pid === 999) throw new Error("ESRCH"); stopped.push(pid); };
  system.uvCacheClean = async (pkg) => { if (pkg === "broken") throw new Error("uv cache clean broken failed: boom"); cleaned.push(pkg); };
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input);
    let m = url.match(/^https:\/\/registry\.npmjs\.org\/(.+)\/latest$/);
    if (m) {
      const name = decodeURIComponent(m[1]);
      if (name === "flaky") return new Response("", { status: 503 });
      return name in npm ? new Response(JSON.stringify({ version: npm[name] })) : new Response("", { status: 404 });
    }
    m = url.match(/^https:\/\/pypi\.org\/pypi\/(.+)\/json$/);
    if (m) {
      if (m[1] === "flaky") return new Response("", { status: 500 });
      return m[1] in pypi ? new Response(JSON.stringify({ info: { version: pypi[m[1]] } })) : new Response("", { status: 404 });
    }
    return realFetch(input as string, init); // the test's own calls to the hub
  });
});
afterEach(() => { Object.assign(system, original); vi.restoreAllMocks(); });

describe("reading a server's package", () => {
  it("finds the package and pinned version for npx, npm exec, uvx and uv tool run", () => {
    expect(packageOf("npx", ["-y", "@scope/srv@1.2.3", "--port", "1"])).toEqual({ tool: "npm", spec: "@scope/srv@1.2.3", name: "@scope/srv", version: "1.2.3" });
    expect(packageOf("/opt/homebrew/bin/npx", ["--yes", "plain"])).toEqual({ tool: "npm", spec: "plain", name: "plain" });
    expect(packageOf("npx", ["-p", "pkg@2.0.0", "bin-name"])).toMatchObject({ name: "pkg", version: "2.0.0" });
    expect(packageOf("npx", ["-y", "--", "after-dashes"])).toMatchObject({ name: "after-dashes" });
    expect(packageOf("npm", ["exec", "ssh-mcp@latest"])).toMatchObject({ name: "ssh-mcp", version: "latest" });
    expect(packageOf("uvx", ["mcp-server-fetch"])).toEqual({ tool: "uvx", spec: "mcp-server-fetch", name: "mcp-server-fetch" });
    expect(packageOf("uvx", ["-p", "3.12", "--from", "blender-mcp==1.4.0", "blender"])).toMatchObject({ name: "blender-mcp", version: "1.4.0" });
    expect(packageOf("uvx", ["--with", "extra", "tool[cli]@0.5.0"])).toMatchObject({ name: "tool", version: "0.5.0" });
    expect(packageOf("uvx", ["tool[cli]"])).toMatchObject({ name: "tool" });
    expect(packageOf("uv", ["tool", "run", "a2a-mcp-server"])).toMatchObject({ tool: "uvx", name: "a2a-mcp-server" });
  });

  it("says no package for anything else", () => {
    for (const [command, args] of [["node", ["/srv/index.js"]], ["uv", ["run", "--with", "mcp"]], ["npm", ["start"]], ["npx", ["-y"]], [undefined, []]] as const) {
      expect(packageOf(command, [...args])).toBeNull();
    }
    expect(packageOf("npx")).toBeNull();
  });

  it("compares versions by their numbers", () => {
    expect(newer("1.10.0", "1.9.3")).toBe(true);
    expect(newer("2.0.0", "2.0.0-beta.1")).toBe(false);
    expect(newer("1.2", "1.2.0")).toBe(false);
    expect(newer("1.2.1", "1.2")).toBe(true);
    expect(newer("2026.11.27", "2026.11.18")).toBe(true);
    expect(newer("x", "1")).toBe(false);
  });
});

describe("caches and processes", () => {
  it("finds a package's copies in npx's cache and versions in uvx's", async () => {
    npxHas("aaa", "@scope/srv", "1.0.0");
    npxHas("bbb", "@scope/srv", "1.1.0");
    npxHas("ccc", "other", "9.9.9");
    write(join(npxCache(), "ddd", "node_modules", "@scope", "srv", "package.json"), "{ half-written");
    expect((await cachedCopies("@scope/srv")).map((c) => c.version).sort()).toEqual(["1.0.0", "1.1.0"]);
    expect(await cachedCopies("missing")).toEqual([]);

    uvHas("e1", "mcp_server_fetch-2026.11.18");
    uvHas("e2", "Mcp.Server-Fetch-2026.11.27");
    uvHas("e2", "unrelated-1.0");
    uvHas("e2", "not-a-dist-folder");
    expect((await uvVersions("mcp-server-fetch")).sort()).toEqual(["2026.11.18", "2026.11.27"]);
  });

  it("lists processes, never itself, and matches a package's by name or cache folder", async () => {
    ps = [`  10 npm exec ssh-mcp@2.29.0 --host=h`, `11 node ${npxCache()}/abc/node_modules/.bin/ssh-mcp`, `12 /usr/bin/vim ssh-mcp.txt`,
      `13 uvx mcp-server-fetch`, `${process.pid} node mcp-hub update`, "garbage", ""].join("\n");
    const procs = await processes();
    expect(procs.map((p) => p.pid)).toEqual([10, 11, 12, 13]);
    expect(runningOf(procs, "ssh-mcp@2.29.0", "ssh-mcp", [join(npxCache(), "abc")]).map((p) => p.pid)).toEqual([10, 11]);
    expect(runningOf(procs, "mcp-server-fetch", "mcp-server-fetch", []).map((p) => p.pid)).toEqual([13]);
    system.ps = async () => { throw new Error("no ps"); };
    expect(await processes()).toEqual([]);
  });
});

describe("checkUpdates", () => {
  it("says what each server could update, from the hub and from editors' files", async () => {
    await saveConfig(config([
      server({ id: "pinned", command: "npx", args: ["-y", "ssh-mcp@2.18.0"] }),
      server({ id: "current", command: "npx", args: ["-y", "fresh@1.0.0"] }),
      server({ id: "cached", command: "npx", args: ["-y", "@acme/cached"] }),
      server({ id: "cached-new", command: "npx", args: ["-y", "cached-new@latest"] }),
      server({ id: "never-run", command: "npx", args: ["never-run"] }),
      server({ id: "py", command: "uvx", args: ["py-tool"] }),
      server({ id: "py-current", command: "uvx", args: ["py-current"] }),
      server({ id: "py-never", command: "uvx", args: ["py-never"] }),
      server({ id: "py-pinned", command: "uvx", args: ["py-pinned==0.1.0"] }),
      server({ id: "local", command: "node", args: ["/srv/index.js"] }),
      server({ id: "remote", transport: "streamable-http", command: undefined, args: undefined, url: "https://r" }),
      server({ id: "gone", command: "npx", args: ["not-on-npm"] }),
      server({ id: "flaky", command: "npx", args: ["flaky"] }),
    ]));
    write(cursor.configPath, { mcpServers: {
      pinned: { command: "x" }, // the hub's version wins
      "Editor Only": { command: "npx", args: ["-y", "editor-only@1.0.0"] },
      broken: "not an entry",
    } });
    npm = { "ssh-mcp": "2.29.0", fresh: "1.0.0", "@acme/cached": "3.0.0", "cached-new": "1.0.0", "never-run": "1.0.0", "editor-only": "1.1.0" };
    pypi = { "py-tool": "0.9.0", "py-current": "1.0.0", "py-never": "1.0.0", "py-pinned": "0.2.0" };
    npxHas("h1", "@acme/cached", "2.0.0");
    npxHas("h2", "@acme/cached", "2.5.0");
    npxHas("h3", "cached-new", "1.0.0");
    uvHas("u1", "py_tool-0.8.0");
    uvHas("u2", "py_current-1.0.0");
    ps = `21 npm exec ssh-mcp@2.18.0\n22 node ${npxCache()}/h1/node_modules/.bin/cached`;

    const items = Object.fromEntries((await checkUpdates()).map((i) => [i.id, i]));
    expect(items.pinned).toMatchObject({ kind: "npm-pinned", package: "ssh-mcp", current: "2.18.0", latest: "2.29.0", action: "repin", running: 1, inHub: true });
    expect(items.current).toMatchObject({ kind: "npm-pinned", current: "1.0.0", latest: "1.0.0" });
    expect(items.current.action).toBeUndefined();
    expect(items.cached).toMatchObject({ kind: "npm", current: "2.5.0", latest: "3.0.0", action: "clear-npx-cache", running: 1 });
    expect(items["cached-new"]).toMatchObject({ kind: "npm", current: "1.0.0", latest: "1.0.0" });
    expect(items["cached-new"].action).toBeUndefined();
    expect(items["never-run"].note).toMatch(/Not downloaded yet: npx/);
    expect(items.py).toMatchObject({ kind: "uvx", current: "0.8.0", latest: "0.9.0", action: "clear-uv-cache" });
    expect(items["py-current"].action).toBeUndefined();
    expect(items["py-never"].note).toMatch(/Not downloaded yet: uvx/);
    expect(items["py-pinned"]).toMatchObject({ current: "0.1.0", latest: "0.2.0", action: "repin" });
    expect(items.local).toMatchObject({ kind: "other", note: "Not started from a package: nothing to update" });
    expect(items.remote.note).toBe("Remote: updated by whoever runs it");
    expect(items.gone.note).toBe("Couldn't check: not on npm");
    expect(items.flaky.note).toBe("Couldn't check: npm answered HTTP 503");
    expect(items["editor-only"]).toMatchObject({ name: "Editor Only", inHub: false, current: "1.0.0", latest: "1.1.0" });
    expect(items["editor-only"].action).toBeUndefined();
    expect(items["editor-only"].note).toMatch(/Pinned in an editor's file the hub doesn't manage/);
    // the ones with something to do come first
    expect((await checkUpdates()).slice(0, 4).map((i) => i.id)).toEqual(["cached", "pinned", "py", "py-pinned"]);
    // only the ones asked for
    expect((await checkUpdates(["Pinned"])).map((i) => i.id)).toEqual(["pinned"]);
  });

  it("says when PyPI can't be reached or doesn't have the package", async () => {
    await saveConfig(config([server({ id: "a", command: "uvx", args: ["flaky"] }), server({ id: "b", command: "uvx", args: ["nope"] })]));
    const items = await checkUpdates();
    expect(items.map((i) => i.note)).toEqual(["Couldn't check: PyPI answered HTTP 500", "Couldn't check: not on PyPI"]);
  });
});

describe("runUpdates", () => {
  const events = async (items: UpdateItem[]) => {
    const seen: UpdateEvent[] = [];
    await runUpdates(items, (e) => seen.push(e));
    return seen;
  };

  it("stops running copies, then repins, clears caches, and syncs the new pins once", async () => {
    await saveConfig(config([
      server({ id: "pinned", command: "npx", args: ["-y", "ssh-mcp@2.18.0", "--host=h"], targets: ["cursor"] }),
      server({ id: "py-pinned", command: "uvx", args: ["--from", "py-pinned==0.1.0", "py"], targets: ["cursor"] }),
      server({ id: "cached", command: "npx", args: ["-y", "@acme/cached"] }),
      server({ id: "py", command: "uvx", args: ["py-tool"] }),
    ]));
    npxHas("old", "@acme/cached", "2.0.0");
    npxHas("new", "@acme/cached", "3.0.0");
    ps = `21 npm exec ssh-mcp@2.18.0\n22 node ${npxCache()}/old/node_modules/.bin/cached\n23 node ${npxCache()}/new/node_modules/.bin/cached\n24 uvx py-tool\n999 uvx py-tool`;
    const items: UpdateItem[] = [
      { id: "pinned", name: "pinned", kind: "npm-pinned", package: "ssh-mcp", current: "2.18.0", latest: "2.29.0", action: "repin", inHub: true, running: 1 },
      { id: "py-pinned", name: "py-pinned", kind: "uvx", package: "py-pinned", current: "0.1.0", latest: "0.2.0", action: "repin", inHub: true, running: 0 },
      { id: "cached", name: "cached", kind: "npm", package: "@acme/cached", current: "3.0.0", latest: "3.0.0", action: "clear-npx-cache", inHub: true, running: 2 },
      { id: "py", name: "py", kind: "uvx", package: "py-tool", current: "0.8.0", latest: "0.9.0", action: "clear-uv-cache", inHub: true, running: 2 },
      { id: "fine", name: "fine", kind: "npm", inHub: true, running: 0 },
    ];
    const seen = await events(items);
    expect(seen[0]).toEqual({ type: "start", total: 4 });
    expect(seen.slice(1, 5)).toEqual([
      { type: "step", index: 1, id: "pinned", ok: true, message: "2.18.0 → 2.29.0, 1 stopped" },
      { type: "step", index: 2, id: "py-pinned", ok: true, message: "0.1.0 → 0.2.0" },
      { type: "step", index: 3, id: "cached", ok: true, message: "cache cleared, next start gets 3.0.0, 1 stopped" },
      { type: "step", index: 4, id: "py", ok: true, message: "cache cleared, next start gets 0.9.0, 1 stopped" },
    ]);
    expect(seen[5]).toEqual({ type: "done", updated: 4, failed: 0, stopped: 3, synced: true });
    // pid 999 had already gone, so it isn't counted; nothing else is touched
    expect(stopped).toEqual([21, 22, 24]);
    expect(existsSync(join(npxCache(), "old"))).toBe(false); // only the outdated copy
    expect(existsSync(join(npxCache(), "new"))).toBe(true);
    expect(cleaned).toEqual(["py-tool"]);
    const hub = await loadConfig();
    expect(hub.servers.find((s) => s.id === "pinned")!.args).toEqual(["-y", "ssh-mcp@2.29.0", "--host=h"]);
    expect(hub.servers.find((s) => s.id === "py-pinned")!.args).toEqual(["--from", "py-pinned==0.2.0", "py"]);
    expect(readJson(cursor.configPath).mcpServers.pinned.args).toEqual(["-y", "ssh-mcp@2.29.0", "--host=h"]);
  });

  it("reports a server it couldn't update and carries on, without syncing when nothing was repinned", async () => {
    const seen = await events([
      { id: "gone", name: "gone", kind: "npm-pinned", package: "x", current: "1.0.0", latest: "2.0.0", action: "repin", inHub: true, running: 0 },
      { id: "broken", name: "broken", kind: "uvx", package: "broken", current: "1", latest: "2", action: "clear-uv-cache", inHub: false, running: 0 },
    ]);
    expect(seen.slice(1)).toEqual([
      { type: "step", index: 1, id: "gone", ok: false, message: "Not in the hub any more" },
      { type: "step", index: 2, id: "broken", ok: false, message: "uv cache clean broken failed: boom" },
      { type: "done", updated: 0, failed: 2, stopped: 0, synced: false },
    ]);
  });
});

describe("the real system calls", () => {
  it("lists processes with ps, and fails clearly when uv can't clean", async () => {
    Object.assign(system, original);
    expect(await original.ps()).toMatch(/^\s*\d+ /m);
    const path = process.env.PATH;
    process.env.PATH = "/nowhere";
    try {
      await expect(original.uvCacheClean("x")).rejects.toThrow("uv cache clean x failed");
      await expect(original.ps()).rejects.toThrow();
    } finally {
      process.env.PATH = path;
    }
    // stopping a process that doesn't exist throws, which runUpdates treats as already gone
    expect(() => original.stop(2 ** 30)).toThrow();
  });
});

describe("update command", () => {
  const run = (names: string[], options: Parameters<typeof updateCommand>[1]) => captureLog(() => updateCommand(names, options));
  beforeEach(async () => {
    await saveConfig(config([
      server({ id: "pinned", command: "npx", args: ["-y", "ssh-mcp@2.18.0"], targets: ["cursor"] }),
      server({ id: "cached", command: "npx", args: ["-y", "cached"] }),
      server({ id: "py", command: "uvx", args: ["py-tool"] }),
      server({ id: "fine", command: "npx", args: ["-y", "fine@1.0.0"] }),
      server({ id: "local", command: "node", args: ["/srv/index.js"] }),
    ]));
    npm = { "ssh-mcp": "2.29.0", cached: "2.0.0", fine: "1.0.0" };
    pypi = { "py-tool": "0.9.0" };
    npxHas("h1", "cached", "1.0.0");
    uvHas("u1", "py_tool-0.8.0");
    ps = "31 npm exec ssh-mcp@2.18.0";
  });

  it("only shows what has an update with --check", async () => {
    const out = await run([], { check: true });
    expect(out).toMatch(/↑ cached\s+1\.0\.0 → 2\.0\.0 \(npx cache\)/);
    expect(out).toMatch(/↑ pinned\s+2\.18\.0 → 2\.29\.0 \(pinned in the hub\)\s+1 running/);
    expect(out).toMatch(/↑ py\s+0\.8\.0 → 0\.9\.0 \(uvx cache\)/);
    expect(out).toMatch(/✓ fine\s+1\.0\.0 is the latest/);
    expect(out).toMatch(/local\s+Not started from a package/);
    expect(out).toMatch(/3 can be updated\. Run without --check/);
    expect(stopped).toEqual([]);
  });

  it("asks first, and without a terminal to answer in it changes nothing", async () => {
    const out = await run([], {});
    expect(out).toMatch(/Updating 3 server\(s\) stops 1 running process\(es\)/);
    expect(out).toMatch(/Nothing changed\. Add --yes/);
    expect((await loadConfig()).servers[0].args).toEqual(["-y", "ssh-mcp@2.18.0"]);
  });

  it("updates with --yes, showing each step", async () => {
    write(cursor.configPath, { mcpServers: {} });
    const out = await run(["pinned", "py"], { yes: true });
    expect(out).toMatch(/\[1\/2\] ✓ pinned\s+2\.18\.0 → 2\.29\.0, 1 stopped/);
    expect(out).toMatch(/\[2\/2\] ✓ py\s+cache cleared, next start gets 0\.9\.0/);
    expect(out).toMatch(/2 updated, 0 failed, 1 process\(es\) stopped, editors synced/);
    expect(out).toMatch(/reconnect it there \(Claude Code: \/mcp\)/);
    expect(out).not.toMatch(/cached/);
  });

  it("shows a failed step, and says when everything is up to date", async () => {
    pypi = { "py-tool": "0.9.0" };
    system.uvCacheClean = async () => { throw new Error("uv not found"); };
    const out = await run(["py"], { yes: true });
    expect(out).toMatch(/\[1\/1\] ✗ py\s+uv not found/);
    expect(out).toMatch(/0 updated, 1 failed, 0 process\(es\) stopped\./);
    expect(out).not.toMatch(/reconnect/);
    expect(await run(["fine"], {})).toMatch(/Everything is up to date\./);
  });

  it("asks in a terminal, and goes ahead on yes", async () => {
    const stdin = process.stdin as { isTTY?: boolean };
    const tty = stdin.isTTY;
    stdin.isTTY = true;
    answers.push("no", "y");
    try {
      expect(await run(["py"], {})).toMatch(/Nothing changed/);
      expect(await run(["py"], {})).toMatch(/\[1\/1\] ✓ py/);
    } finally {
      stdin.isTTY = tty;
    }
  });
});

describe("update API", () => {
  let srv: Server;
  let base = "";
  beforeAll(async () => {
    srv = createServer().listen(0);
    await new Promise((r) => srv.once("listening", r));
    const a = srv.address();
    base = `http://127.0.0.1:${typeof a === "object" && a ? a.port : 0}`;
  });
  afterAll(() => srv.close());

  it("checks, then streams the update one event per server", async () => {
    await saveConfig(config([server({ id: "py", command: "uvx", args: ["py-tool"] }), server({ id: "py2", command: "uvx", args: ["py-two"] })]));
    pypi = { "py-tool": "0.9.0", "py-two": "2.0.0" };
    uvHas("u1", "py_tool-0.8.0");
    uvHas("u2", "py_two-1.0.0");
    const check = await (await fetch(`${base}/api/update`)).json();
    expect(check.map((i: UpdateItem) => [i.id, i.action])).toEqual([["py", "clear-uv-cache"], ["py2", "clear-uv-cache"]]);

    const res = await fetch(`${base}/api/update`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ids: ["py", 7] }) });
    expect(res.headers.get("content-type")).toBe("text/event-stream");
    const events = (await res.text()).trim().split("\n\n").map((e) => JSON.parse(e.replace(/^data: /, "")));
    expect(events).toEqual([
      { type: "start", total: 1 },
      { type: "step", index: 1, id: "py", ok: true, message: "cache cleared, next start gets 0.9.0" },
      { type: "done", updated: 1, failed: 0, stopped: 0, synced: false },
    ]);
    // no ids: everything with an update
    const all = await (await fetch(`${base}/api/update`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" })).text();
    expect(all).toContain('"total":2');
  });
});
