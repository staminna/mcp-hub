import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import { createServer as createHttp, type Server } from "http";
import { execFileSync } from "child_process";
import { chmodSync, mkdirSync, statSync, utimesSync } from "fs";
import { join } from "path";
import { readUsage } from "../src/xray/usage.js";
import { measureCost } from "../src/xray/cost.js";
import { findRisks } from "../src/xray/risks.js";
import { buildXray, measureCosts, summarise } from "../src/xray/report.js";
import { xrayCommand, shareText } from "../src/cli/commands/xray.js";
import { createServer } from "../src/server/index.js";
import { hubHome, HUB_CONFIG_PATH, HUB_ENV_PATH } from "../src/config/defaults.js";
import { memoryRoot } from "../src/content/markdown.js";
import { saveConfig } from "../src/config/store.js";
import { getAdapter, getTargetNames } from "../src/targets/registry.js";
import { type McpServer, type XrayReport } from "../src/types.js";
import { server, config, write, read, readJson, remove, home, captureLog } from "./helpers.js";

const sessions = memoryRoot();
const claude = getAdapter("claude-code");
const cursor = getAdapter("cursor");
const vscode = getAdapter("vscode");
const windsurf = getAdapter("windsurf");
const node = process.execPath;
const DAY = 24 * 60 * 60 * 1000;
const today = () => new Date().toISOString().slice(0, 10);

/** A session line as Claude Code writes it: one assistant turn calling a tool. Every call has its own id. */
let calls = 0;
const call = (name: string, when: string | undefined = new Date().toISOString()) =>
  JSON.stringify({ type: "assistant", timestamp: when, message: { content: [{ type: "tool_use", id: `toolu_${++calls}`, name, input: {} }] } });

/** A pretend MCP server on stdio: `onLine` handles each JSON-RPC message `m`, and `say` replies. */
const fake = (onLine: string, over: Partial<McpServer> = {}) => server({
  command: node,
  args: ["-e", `const rl = require("readline").createInterface({ input: process.stdin });
    const say = (m) => console.log(JSON.stringify(m));
    rl.on("line", (l) => { const m = JSON.parse(l); ${onLine} });`],
  ...over,
});
const TOOLS = [{ name: "search", description: "x".repeat(100), inputSchema: { type: "object" } }, { name: "fetch" }];
const tokensOf = (tools: unknown[]) => Math.ceil(JSON.stringify(tools).length / 4);
/** Answers initialize (after a log line and a notification), then lists TOOLS over two pages. */
const GOOD = `if (m.id === 1) { console.log("booting up"); say({ jsonrpc: "2.0", method: "notifications/message" }); say({ jsonrpc: "2.0", id: 1, result: {} }); }
  else if (m.method === "tools/list") say({ jsonrpc: "2.0", id: m.id, result: m.params ? { tools: [${JSON.stringify(TOOLS[1])}] } : { tools: [${JSON.stringify(TOOLS[0])}], nextCursor: "p2" } });`;

beforeEach(async () => {
  for (const name of getTargetNames()) remove(getAdapter(name).configPath);
  for (const p of [sessions, HUB_ENV_PATH, join(home(), "work")]) remove(p);
  await saveConfig(config([]));
});

describe("hubHome", () => {
  it("is MCP_HUB_HOME when set, the project when run from a clone, and ~/.mcp-hub when installed", () => {
    expect(hubHome("/custom", "/anywhere")).toBe("/custom");
    expect(hubHome(undefined, process.cwd())).toBe(process.cwd()); // this repo has src/
    expect(hubHome("", join(home(), "node_modules", "pkg"), "/Users/someone")).toBe("/Users/someone/.mcp-hub");
  });
});

describe("readUsage", () => {
  it("is empty when Claude Code has never run here", async () => {
    expect(await readUsage(30)).toEqual({ sessions: 0, use: new Map() });
  });

  it("counts MCP tool calls per server and project, from sessions and sub-agent sessions", async () => {
    const first = call("mcp__fetch__get");
    write(join(sessions, "-app", "a.jsonl"), [
      first,
      JSON.stringify({ type: "user", message: "mcp__fetch__get is only mentioned here" }),
      JSON.stringify({ type: "attachment", tool: { type: "tool_reference", name: "mcp__fetch__get" } }), // listed, not called
      // several calls in one turn, with no timestamp: the file's own date is used
      JSON.stringify({ type: "assistant", message: { content: [
        { type: "tool_use", id: "t2", name: "mcp__AbletonMCP__fire_clip", input: {} },
        { type: "tool_use", id: "t3", name: "mcp__fetch__get", input: {} },
        { type: "tool_use", id: "t4", name: "Bash", input: {} },
      ] } }),
    ].join("\n"));
    write(join(sessions, "-app", "s1", "subagents", "agent.jsonl"), call("mcp__claude_ai_Context7__query-docs"));
    // a session reopened today that still holds a call from long ago
    write(join(sessions, "-site", "b.jsonl"), call("mcp__fetch__get", "2020-01-01T00:00:00.000Z") + "\n" + call("mcp__fetch__get", "not a date"));
    write(join(sessions, "-site", "memory", "MEMORY.md"), call("mcp__fetch__get"));
    write(join(sessions, "stray.jsonl"), call("mcp__fetch__get")); // a file where a project folder should be
    // a resumed session carries a copy of the earlier lines: the same call isn't counted twice
    write(join(sessions, "-zz-resumed", "c.jsonl"), first);

    const { sessions: read_, use } = await readUsage(30);
    expect(read_).toBe(4);
    expect(Object.fromEntries([...use].map(([id, u]) => [id, [u.calls, u.projects.size, u.lastUsed]]))).toEqual({
      fetch: [3, 2, today()],
      abletonmcp: [1, 1, today()],
      "claude-ai-context7": [1, 1, today()],
    });
  });

  it("skips sessions untouched for longer than the window, and keeps the latest day of use", async () => {
    const now = Date.parse("2026-06-30T12:00:00.000Z");
    const at = (daysAgo: number) => new Date(now - daysAgo * DAY).toISOString();
    const old = join(sessions, "-app", "old.jsonl");
    write(old, call("mcp__fetch__get", at(40)));
    utimesSync(old, new Date(now - 40 * DAY), new Date(now - 40 * DAY));
    const recent = join(sessions, "-app", "recent.jsonl");
    write(recent, [call("mcp__fetch__get", at(5)), call("mcp__fetch__get", at(2)), call("mcp__fetch__get", at(4))].join("\n"));
    utimesSync(recent, new Date(now - DAY), new Date(now - DAY));

    const { sessions: read_, use } = await readUsage(30, now);
    expect(read_).toBe(1);
    expect(use.get("fetch")).toMatchObject({ calls: 3, lastUsed: "2026-06-28" });
    expect((await readUsage(3, now)).use.get("fetch")!.calls).toBe(1); // a shorter window
  });
});

describe("measureCost over stdio", () => {
  it("asks for the tool list, page by page, and sizes it", async () => {
    expect(await measureCost(fake(GOOD))).toEqual({ tools: 2, tokens: tokensOf(TOOLS) });
  });

  it("counts a server with no tools as nothing, and stops asking a server that never ends its list", async () => {
    const empty = fake(`say({ jsonrpc: "2.0", id: m.id, result: {} });`);
    expect(await measureCost(empty)).toEqual({ tools: 0, tokens: 1 });
    const endless = fake(`if (m.id) say({ jsonrpc: "2.0", id: m.id, result: { tools: [{ name: "t" + m.id }], nextCursor: "more" } });`);
    expect(await measureCost(endless)).toMatchObject({ tools: 20 });
  });

  it("says why a server couldn't be measured", async () => {
    const refuses = (error: object) => fake(`say({ jsonrpc: "2.0", id: m.id, error: ${JSON.stringify(error)} });`);
    expect(await measureCost(refuses({ code: -1, message: "Bad key" }))).toEqual({ error: "Bad key" });
    expect(await measureCost(refuses({ code: -1 }))).toEqual({ error: "The server refused the request" });
    const quits = server({ command: node, args: ["-e", "process.exit(3)"] });
    expect(await measureCost(quits)).toEqual({ error: "It stopped before listing its tools (exit code 3)" });
    expect(await measureCost(fake(""), 300)).toEqual({ error: "Timeout" });
    expect(await measureCost(server({ command: undefined }))).toEqual({ error: "No command specified" });
    expect(await measureCost(server({ command: "/definitely/not/here", args: undefined }))).toMatchObject({ error: expect.stringContaining("ENOENT") });
  });
});

describe("measureCost over HTTP", () => {
  let srv: Server;
  let base = "";
  beforeAll(async () => {
    srv = createHttp((req, res) => {
      let body = "";
      req.on("data", (c) => (body += c));
      req.on("end", () => {
        const m = JSON.parse(body);
        const result = m.id === 1 ? {} : { tools: TOOLS };
        const reply = JSON.stringify({ jsonrpc: "2.0", id: m.id, result });
        if (req.url === "/fail") return res.writeHead(500).end();
        if (req.url === "/slow") return; // never answers
        if (m.id === undefined) return res.writeHead(202).end(); // a notification
        if (req.url === "/bare") return res.writeHead(200).end(reply); // JSON, without saying so
        if (req.url === "/json") {
          // Gives a session on initialize and insists on it, and on the caller's key, afterwards
          const ok = m.id === 1 || (req.headers["mcp-session-id"] === "s1" && req.headers.authorization === "Bearer k-123");
          if (!ok) return res.writeHead(401).end();
          return res.writeHead(200, { "Content-Type": "application/json", "Mcp-Session-Id": "s1" }).end(reply);
        }
        res.writeHead(200, { "Content-Type": "text/event-stream" });
        if (req.url === "/sse-closed") return res.end(": bye\n\n");
        // A keep-alive, another message, then the answer split across two writes; the stream stays open
        res.write(`: keep-alive\n\nevent: message\r\ndata: {"jsonrpc":"2.0","method":"notifications/progress"}\r\n\r\n`);
        res.write(`event: message\ndata: ${reply.slice(0, 20)}`);
        setTimeout(() => res.write(`${reply.slice(20)}\n\n`), 20);
      });
    });
    await new Promise<void>((r) => srv.listen(0, "127.0.0.1", r));
    const a = srv.address();
    base = `http://127.0.0.1:${typeof a === "object" && a ? a.port : 0}`;
  });
  afterAll(() => { srv.closeAllConnections(); srv.close(); });

  const remote = (path: string, over: Partial<McpServer> = {}) =>
    server({ transport: "streamable-http", command: undefined, args: undefined, url: base + path, ...over });

  it("reads a JSON answer, keeping the session and sending the server's own headers", async () => {
    expect(await measureCost(remote("/json", { headers: { Authorization: "Bearer k-123" } }))).toEqual({ tools: 2, tokens: tokensOf(TOOLS) });
    expect(await measureCost(remote("/json"))).toEqual({ error: "HTTP 401" });
    expect(await measureCost(remote("/bare"))).toEqual({ tools: 2, tokens: tokensOf(TOOLS) });
  });

  it("reads an answer sent as an event stream, among keep-alives and other messages", async () => {
    expect(await measureCost(remote("/sse"))).toEqual({ tools: 2, tokens: tokensOf(TOOLS) });
    expect(await measureCost(remote("/sse-closed"))).toEqual({ error: "The server closed the stream without answering" });
  });

  it("says why a remote server couldn't be measured", async () => {
    expect(await measureCost(remote("/fail"))).toEqual({ error: "HTTP 500" });
    expect(await measureCost(remote("/slow"), 300)).toEqual({ error: "Timeout" });
    expect(await measureCost(remote("/json", { url: undefined }))).toEqual({ error: "No URL specified" });
    expect(await measureCost(remote("/json", { transport: "sse" }))).toEqual({ error: "Servers on the older SSE transport can't be measured yet" });
  });
});

describe("findRisks", () => {
  const withKey = { command: "npx", env: { GITHUB_TOKEN: "ghp_abcdefgh" } };

  it("finds nothing on a tidy machine", async () => {
    write(claude.configPath, { mcpServers: { plain: { command: "npx" } } });
    expect(await findRisks(config([server({ env: { TOKEN: "${TOKEN}" } })]))).toEqual([]);
  });

  it("flags an editor file with keys that other users can read, and not one only its owner can", async () => {
    write(claude.configPath, { mcpServers: { github: withKey, remote: { url: "https://r", headers: { Authorization: "Bearer abcdefgh" } }, odd: "not an entry" } });
    chmodSync(claude.configPath, 0o644);
    write(cursor.configPath, { mcpServers: { github: withKey } });
    chmodSync(cursor.configPath, 0o600);
    write(vscode.configPath, { servers: { plain: { type: "stdio", command: "npx", env: ["not", "a", "map"] } } }); // open, but holds no keys
    chmodSync(vscode.configPath, 0o644);
    write(windsurf.configPath, "{ broken"); // open, but can't be read as a config
    chmodSync(windsurf.configPath, 0o644);

    expect(await findRisks(config([]))).toEqual([
      { kind: "open-file", path: "~/.claude.json", editor: "claude-code", keys: ["github: env.GITHUB_TOKEN", "remote: headers.Authorization"] },
    ]);
  });

  it("flags keys written straight into mcp-hub.json", async () => {
    const risks = await findRisks(config([server({ id: "gh", env: { GITHUB_TOKEN: "ghp_abcdefgh", MODE: "fast" } })]));
    expect(risks).toEqual([{ kind: "hub-file", path: HUB_CONFIG_PATH.replace(home(), "~"), keys: ["gh: env.GITHUB_TOKEN"] }]);
  });

  it("flags keys in the project files of projects Claude Code knows, and says when git tracks them", async () => {
    const work = join(home(), "work");
    const [tracked, loose, messy, gone] = ["tracked", "loose", "messy", "gone"].map((n) => join(work, n));
    write(join(tracked, ".mcp.json"), { mcpServers: { github: withKey } });
    execFileSync("git", ["init", "-q"], { cwd: tracked });
    execFileSync("git", ["add", ".mcp.json"], { cwd: tracked });
    write(join(loose, ".cursor", "mcp.json"), { mcpServers: { acme: { url: "https://a", headers: { "x-api-key": "k_12345678" } } } });
    write(join(loose, ".vscode", "mcp.json"), { servers: { plain: { type: "stdio", command: "npx" } } });
    write(join(messy, ".mcp.json"), "{ broken");
    write(join(messy, ".cursor", "mcp.json"), ["not", "an", "object"]);
    write(join(messy, ".vscode", "mcp.json"), { servers: "none" });
    write(claude.configPath, { projects: { [tracked]: {}, [loose]: {}, [messy]: {}, [gone]: {} } });
    chmodSync(claude.configPath, 0o600);

    expect(await findRisks(config([]))).toEqual([
      { kind: "project-file", path: "~/work/tracked/.mcp.json", keys: ["github: env.GITHUB_TOKEN"], tracked: true },
      { kind: "project-file", path: "~/work/loose/.cursor/mcp.json", keys: ["acme: headers.x-api-key"], tracked: false },
    ]);
  });

  it("copes with a ~/.claude.json that lists no projects or isn't a config at all", async () => {
    write(claude.configPath, { projects: ["not", "a", "map"] });
    expect(await findRisks(config([]))).toEqual([]);
    write(claude.configPath, "[]");
    expect(await findRisks(config([]))).toEqual([]);
  });
});

describe("buildXray", () => {
  it("joins what each editor has with what was used and what a sync would change", async () => {
    await saveConfig(config([
      server({ id: "fetch", targets: ["cursor", "claude-code"] }),
      server({ id: "memory", targets: "*" }),
      server({ id: "locked", targets: ["cursor"], env: { K: "${NOT_SET}" } }),
    ], { disabledTargets: ["windsurf"] }));
    write(claude.configPath, { mcpServers: { fetch: { command: "node", args: ["server.js"] }, GitHub: { command: "npx" } } });
    write(cursor.configPath, { mcpServers: { Fetch: { command: "old" } } });
    write(windsurf.configPath, { mcpServers: { zeta: { command: "z" }, alpha: { command: "a" } } });
    write(vscode.configPath, "{ broken");
    for (const p of [claude, cursor, windsurf, vscode]) chmodSync(p.configPath, 0o600);
    write(join(sessions, "-app", "a.jsonl"), [call("mcp__fetch__get"), call("mcp__GitHub__list"), call("mcp__GitHub__list")].join("\n"));
    write(join(sessions, "-site", "b.jsonl"), call("mcp__GitHub__list"));

    const report = await buildXray(7);
    expect(report).toMatchObject({ days: 7, sessions: 2, risks: [] });
    // most used first, then the unused ones by name
    expect(report.servers).toEqual([
      { id: "github", name: "GitHub", editors: ["claude-code"], inHub: false, calls: 3, projects: 2, lastUsed: today() },
      { id: "fetch", name: "fetch", editors: ["claude-code", "cursor"], inHub: true, calls: 1, projects: 1, lastUsed: today() },
      { id: "alpha", name: "alpha", editors: ["windsurf"], inHub: false, calls: 0, projects: 0 },
      { id: "zeta", name: "zeta", editors: ["windsurf"], inHub: false, calls: 0, projects: 0 },
    ]);
    const editor = (name: string) => report.editors.find((e) => e.name === name);
    // Claude Code: memory still to add; GitHub isn't the hub's
    expect(editor("claude-code")).toEqual({ name: "claude-code", label: "Claude Code", path: "~/.claude.json", servers: 2, pending: 1, unmanaged: 1 });
    // Cursor: Fetch differs, memory to add; "locked" is held back, so it isn't counted
    expect(editor("cursor")).toMatchObject({ servers: 1, pending: 2, unmanaged: 0 });
    // switched off: nothing would be synced there
    expect(editor("windsurf")).toMatchObject({ servers: 2, pending: 0, unmanaged: 2 });
    expect(editor("vscode")).toMatchObject({ servers: 0, error: expect.stringContaining("isn't valid JSON") });
    expect(report.editors.map((e) => e.name)).not.toContain("gemini"); // no file, so not on this machine
  });
});

describe("measureCosts and summarise", () => {
  it("measures every server the editors have, from the hub's definition when it has one", async () => {
    const good = fake(GOOD, { id: "good", targets: ["cursor"] });
    await saveConfig(config([good, server({ id: "needs-key", targets: ["cursor"], env: { K: "${NOPE}" } })]));
    const entry = { command: good.command, args: good.args };
    write(cursor.configPath, { mcpServers: {
      good: { command: "something-older" }, // the hub's version is the one measured
      "needs-key": { command: "x" },
      Theirs: entry, another: entry, third: entry, // not in the hub: started as the editor has them
      quits: { command: node, args: ["-e", "process.exit(2)"] },
    } });
    chmodSync(cursor.configPath, 0o600);
    write(join(sessions, "-app", "a.jsonl"), call("mcp__good__search"));

    const costs = await measureCosts(5000);
    const measured = { tools: 2, tokens: tokensOf(TOOLS) };
    expect(costs).toEqual({
      good: measured, theirs: measured, another: measured, third: measured,
      "needs-key": { error: "Missing in .env: NOPE" },
      quits: { error: "It stopped before listing its tools (exit code 2)" },
    });

    const report = await buildXray();
    expect(summarise(report)).toEqual({ servers: 6, editors: 1, used: 1, unused: 5, keysAtRisk: 0, outOfSync: 1 });
    expect(summarise(report, costs)).toMatchObject({ tokens: 4 * measured.tokens, unusedTokens: 3 * measured.tokens });
  });
});

describe("xray command", () => {
  const run = (options: Parameters<typeof xrayCommand>[0] = {}) => captureLog(() => xrayCommand(options));

  it("says so when no editor here has any server", async () => {
    const out = await run();
    expect(out).toMatch(/MCP X-ray: last 30 days, 0 Claude Code sessions\n\s+No MCP servers found in any editor's config/);
  });

  it("prints what's used, what isn't, the keys at risk and each editor", async () => {
    const work = join(home(), "work");
    await saveConfig(config([server({ id: "fetch", targets: ["cursor"] }), server({ id: "leaky", targets: ["cursor"], env: { API_TOKEN: "tok_abcdefgh" } })]));
    write(join(work, "repo", ".mcp.json"), { mcpServers: { a: { command: "x", env: { A_TOKEN: "tok_abcdefgh" } } } });
    execFileSync("git", ["init", "-q"], { cwd: join(work, "repo") });
    execFileSync("git", ["add", ".mcp.json"], { cwd: join(work, "repo") });
    write(join(work, "plain", ".mcp.json"), { mcpServers: { b: { command: "x", env: { B_TOKEN: "tok_abcdefgh" } } } });
    write(claude.configPath, { projects: { [join(work, "repo")]: {}, [join(work, "plain")]: {} }, mcpServers: { GitHub: { command: "npx", env: { GITHUB_TOKEN: "ghp_abcdefgh" } } } });
    chmodSync(claude.configPath, 0o644);
    write(cursor.configPath, { mcpServers: { fetch: { command: "old" } } });
    chmodSync(cursor.configPath, 0o600);
    write(vscode.configPath, "{ broken");
    write(join(sessions, "-app", "a.jsonl"), call("mcp__fetch__get"));

    const out = await run({ days: "7" });
    expect(out).toMatch(/MCP X-ray: last 7 days, 1 Claude Code session\n/);
    expect(out).toMatch(/2 servers in 3 editors: 1 used, 1 not used\n\s+4 keys at risk, 1 editor out of sync/);
    expect(out).toMatch(/USED\n\s+fetch\s+1 call\s+1 project\s+last \d{4}-\d\d-\d\d\s+Cursor\n/);
    expect(out).toMatch(/NOT USED\n\s+GitHub\s+Claude Code\n/);
    expect(out).toMatch(/mcp-hub\.json holds keys that belong in \.env: leaky: env\.API_TOKEN/);
    expect(out).toMatch(/~\/\.claude\.json can be read by other users of this Mac: GitHub: env\.GITHUB_TOKEN/);
    expect(out).toMatch(/~\/work\/repo\/\.mcp\.json is tracked by git, so its keys travel with the repo: a: env\.A_TOKEN/);
    expect(out).toMatch(/~\/work\/plain\/\.mcp\.json is a project file with keys in it: b: env\.B_TOKEN/);
    expect(out).toMatch(/Cursor\s+~\/\.cursor\/mcp\.json\s+1 server, 2 changes pending, 0 not managed by the hub/);
    expect(out).toMatch(/VS Code\s+~\/\.vscode\/mcp\.json\s+.*isn't valid JSON/);
    expect(out).toMatch(/My MCP setup: 2 servers in 3 editors, 1 used in the last 7 days\. Measured with MCP Hub\./);
    expect(out).toMatch(/Add --cost to measure/);
    expect(out).not.toContain("tok_abcdefgh");
    expect(out).not.toContain("ghp_abcdefgh");
  });

  it("measures cost when asked, and falls back to 30 days for a number it can't use", async () => {
    const good = fake(GOOD);
    write(cursor.configPath, { mcpServers: { good: { command: good.command, args: good.args }, quits: { command: node, args: ["-e", "process.exit(2)"] } } });
    write(join(sessions, "-app", "a.jsonl"), [call("mcp__good__search"), call("mcp__quits__x")].join("\n"));
    const out = await run({ cost: true, days: "soon" });
    const tokens = tokensOf(TOOLS);
    expect(out).toMatch(/Starting each server to read its tool list/);
    expect(out).toMatch(/last 30 days/);
    expect(out).toMatch(new RegExp(`~${tokens} tokens of tool definitions in every conversation \\(estimate\\), ~0 for servers not used`));
    expect(out).toMatch(new RegExp(`good\\s+1 call .*~${tokens} tokens, 2 tools`));
    expect(out).toMatch(/quits\s+1 call .*not measured: It stopped before listing its tools/);
    expect(out).not.toMatch(/NOT USED/); // both were used
    expect(out).not.toMatch(/KEYS AT RISK/);
    expect(out).not.toMatch(/Add --cost/);
  });

  it("prints the whole report as JSON, with costs only when measured", async () => {
    write(cursor.configPath, { mcpServers: { quits: { command: node, args: ["-e", "process.exit(2)"] } } });
    const plain = JSON.parse(await run({ json: true }));
    expect(plain.summary).toEqual({ servers: 1, editors: 1, used: 0, unused: 1, keysAtRisk: 0, outOfSync: 0 });
    expect(plain.costs).toBeUndefined();
    const out = await run({ json: true, cost: true });
    expect(out).not.toMatch(/Starting each server/); // nothing but JSON
    expect(JSON.parse(out)).toMatchObject({ days: 30, costs: { quits: { error: expect.any(String) } }, summary: { tokens: 0, unusedTokens: 0 } });
  });

  it("writes the share line with numbers only", () => {
    const base = { servers: 12, editors: 3, used: 5, unused: 7, keysAtRisk: 2, outOfSync: 1 };
    expect(shareText(base, 30)).toBe("My MCP setup: 12 servers in 3 editors, 5 used in the last 30 days. Measured with MCP Hub.");
    expect(shareText({ ...base, servers: 1, editors: 1, used: 1 }, 1)).toBe("My MCP setup: 1 server in 1 editor, 1 used in the last 1 day. Measured with MCP Hub.");
    expect(shareText({ ...base, tokens: 38900, unusedTokens: 27100 }, 30)).toBe(
      "My MCP setup: 12 servers in 3 editors, 5 used in the last 30 days. Their tool definitions take ~38,900 tokens of every conversation, ~27,100 of that for servers I didn't use. Measured with MCP Hub.");
  });
});

describe("xray API", () => {
  let srv: Server;
  let base = "";
  const api = async (method: string, path: string, body?: unknown) => {
    const res = await fetch(base + path, {
      method,
      headers: body === undefined ? undefined : { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, json: (await res.json()) as any };
  };
  beforeAll(async () => {
    srv = createServer().listen(0);
    await new Promise((r) => srv.once("listening", r));
    const a = srv.address();
    base = `http://127.0.0.1:${typeof a === "object" && a ? a.port : 0}`;
  });
  afterAll(() => srv.close());

  it("serves the report, reading 30 days unless told a sensible number", async () => {
    write(cursor.configPath, { mcpServers: { fetch: { command: "uvx" } } });
    const report: XrayReport = (await api("GET", "/api/xray")).json;
    expect(report).toMatchObject({ days: 30, servers: [{ id: "fetch", calls: 0 }], editors: [{ name: "cursor" }] });
    expect((await api("GET", "/api/xray?days=7")).json.days).toBe(7);
    for (const days of ["abc", "0", "9999", "1.5"]) expect((await api("GET", `/api/xray?days=${days}`)).json.days).toBe(30);
  });

  it("measures cost on request", async () => {
    const good = fake(GOOD);
    write(cursor.configPath, { mcpServers: { good: { command: good.command, args: good.args } } });
    expect((await api("POST", "/api/xray/cost")).json).toEqual({ good: { tools: 2, tokens: tokensOf(TOOLS) } });
  });

  it("closes an editor's file to other users, and only for an editor that has one", async () => {
    write(cursor.configPath, { mcpServers: { github: { command: "npx", env: { GITHUB_TOKEN: "ghp_abcdefgh" } } } });
    chmodSync(cursor.configPath, 0o644);
    expect((await api("GET", "/api/xray")).json.risks).toHaveLength(1);
    expect((await api("POST", "/api/xray/secure-file", { editor: "cursor" })).json).toEqual({ ok: true });
    expect(statSync(cursor.configPath).mode & 0o777).toBe(0o600);
    expect(readJson(cursor.configPath).mcpServers.github.env.GITHUB_TOKEN).toBe("ghp_abcdefgh"); // contents untouched
    expect((await api("GET", "/api/xray")).json.risks).toEqual([]);
    for (const editor of ["vscode", "notepad", undefined]) {
      expect((await api("POST", "/api/xray/secure-file", { editor })).status).toBe(400);
    }
  });

  it("moves keys found in mcp-hub.json to .env", async () => {
    await saveConfig(config([server({ id: "gh", env: { GITHUB_TOKEN: "ghp_abcdefgh" } })]));
    expect((await api("POST", "/api/xray/move-keys")).json).toEqual({ moved: ["GH_GITHUB_TOKEN"] });
    expect(read(HUB_CONFIG_PATH)).not.toContain("ghp_abcdefgh");
    expect(read(HUB_ENV_PATH)).toContain("GH_GITHUB_TOKEN=ghp_abcdefgh");
    expect((await api("POST", "/api/xray/move-keys")).json).toEqual({ moved: [] }); // nothing left to move
    mkdirSync(join(home(), "work"), { recursive: true });
  });
});
