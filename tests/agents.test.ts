import { describe, it, expect, beforeEach, vi } from "vitest";
import { existsSync, readdirSync, statSync, writeFileSync } from "fs";
import { join } from "path";
import { HUB_ENV_PATH, HUB_HOME } from "../src/config/defaults.js";
import { saveConfig } from "../src/config/store.js";
import {
  AGENTS_PATH, createAgent, deleteAgent, getAgent, loadAgents, mentions, recordUsage, slug, spentToday, today, updateAgent, workspaceDir,
} from "../src/agents/store.js";
import { CHAT_PATH, chatEvents, forgetChat, post, readChat, update, type ChatMessage } from "../src/agents/chat.js";
import { agentServers } from "../src/agents/servers.js";
import { ask, decide, isWaiting, preview } from "../src/agents/approvals.js";
import { LIMITS, budgetFor, isRunning, runTask, stopAgent, stopTask } from "../src/agents/runner.js";
import { WORKTREES_DIR, agentBranch, workplace } from "../src/agents/worktree.js";
import { readLedger } from "../src/agents/ledger.js";
import { sys } from "../src/github/client.js";
import { execFileSync } from "child_process";
import { mkdirSync, realpathSync } from "fs";
import { home } from "./helpers.js";
import { server, config, write, read, remove } from "./helpers.js";

type Opts = any;
const sdk = vi.hoisted(() => ({
  script: (async function* (_args: any): AsyncGenerator<any> {}) as (args: any) => AsyncGenerator<any>,
  calls: [] as any[],
}));
vi.mock("@anthropic-ai/claude-agent-sdk", () => ({
  query: (args: any) => { sdk.calls.push(args); return sdk.script(args); },
  tool: (name: string, description: string, shape: unknown, handler: unknown) => ({ name, description, shape, handler }),
  createSdkMcpServer: (o: any) => ({ type: "sdk", name: o.name, instance: o }),
}));

const init = (session = "sess-1") => ({ type: "system", subtype: "init", session_id: session });
const say = (text: string, parent: string | null = null) => ({ type: "assistant", parent_tool_use_id: parent, message: { content: [{ type: "text", text }, { type: "tool_use", name: "x" }] } });
const done = (result: string) => ({ type: "result", subtype: "success", result });
const teamTool = (opts: Opts, name: string) => opts.mcpServers.team.instance.tools.find((t: any) => t.name === name).handler;
const texts = (r: { content: { text: string }[] }) => r.content[0].text;
const chat = async () => (await readChat()).map((m) => `${m.kind}${m.status ? ":" + m.status : ""} ${m.from} ${m.text}`);

/** Answer every approval card the same way, as the person in the chat would. */
function autoDecide(decision: "allow" | "deny" | "always") {
  const on = (m: ChatMessage) => { if (m.kind === "approval" && m.status === "pending") setTimeout(() => void decide(m.id, decision), 0); };
  chatEvents.on("message", on);
  return () => chatEvents.off("message", on);
}

const node = process.execPath;
beforeEach(async () => {
  remove(AGENTS_PATH);
  remove(CHAT_PATH);
  remove(join(HUB_HOME, "workspaces"));
  forgetChat();
  sdk.calls = [];
  sdk.script = async function* () { yield init(); yield done("ok"); };
  write(HUB_ENV_PATH, "TOKEN=secret-value\n");
  await saveConfig(config([
    server({ id: "local", command: node, args: ["s.js"], env: { KEY: "${TOKEN}" } }),
    server({ id: "web", transport: "streamable-http", command: undefined, args: undefined, url: "https://x.test/mcp", headers: { Authorization: "Bearer ${TOKEN}" } }),
    server({ id: "events", transport: "sse", command: undefined, args: undefined, url: "https://x.test/sse" }),
    server({ id: "needs", command: node, env: { K: "${NOT_SET_ANYWHERE}" } }),
    server({ id: "off", command: node, disabled: true }),
    server({ id: "nocmd", command: undefined }),
    server({ id: "nourl", transport: "sse", command: undefined, url: undefined }),
  ]));
});

describe("agent store", () => {
  it("creates agents with an @id from the name and safe defaults", async () => {
    const a = await createAgent({ name: "  Code Reviewer! ", instructions: " Review ", servers: ["local", 3 as any], canDelegate: true });
    expect(a).toEqual({ id: "code-reviewer", name: "Code Reviewer!", instructions: "Review", servers: ["local"], cwd: workspaceDir("code-reviewer"), allowedTools: [], canDelegate: true, ownBranch: true });
    expect(await loadAgents()).toEqual([a]);
    expect(await getAgent("CODE-REVIEWER")).toEqual(a);
    expect((await createAgent({ name: "B", cwd: "/tmp/x", allowedTools: ["Bash"] })).cwd).toBe("/tmp/x");
  });

  it("refuses empty, reserved and duplicate names", async () => {
    await expect(createAgent({ name: "!!!" })).rejects.toThrow(/needs a name/);
    await expect(createAgent({ name: undefined as any })).rejects.toThrow(/needs a name/);
    await expect(createAgent({ name: "You" })).rejects.toThrow(/reserved/);
    await createAgent({ name: "Ana" });
    await expect(createAgent({ name: "ana" })).rejects.toThrow(/already an agent called @ana/);
    expect(slug("Ção Ñu")).toBe("cao-nu");
  });

  it("updates fields, forgets the session, and deletes", async () => {
    await createAgent({ name: "Ana" });
    let a = await updateAgent("ana", { name: "  ", instructions: " New ", servers: ["web"], cwd: "", allowedTools: ["Bash"], canDelegate: true, sessionId: "s1" });
    expect(a).toMatchObject({ name: "Ana", instructions: "New", servers: ["web"], cwd: workspaceDir("ana"), allowedTools: ["Bash"], canDelegate: true, sessionId: "s1" });
    a = await updateAgent("ana", { name: "Ana B", cwd: "/w", sessionId: "" });
    expect(a.sessionId).toBeUndefined();
    await updateAgent("ana", { sessionId: "s2" });
    expect((await updateAgent("ana", { resetMemory: true })).sessionId).toBeUndefined();
    await expect(updateAgent("nobody", {})).rejects.toThrow(/No agent @nobody/);
    expect(await deleteAgent("ana")).toBe(true);
    expect(await deleteAgent("ana")).toBe(false);
  });

  it("reads a missing or odd agents file as empty", async () => {
    expect(await loadAgents()).toEqual([]);
    writeFileSync(AGENTS_PATH, "{}");
    expect(await loadAgents()).toEqual([]);
  });

  it("changes to different agents take turns, so none is lost", async () => {
    await createAgent({ name: "Ana" });
    await createAgent({ name: "Bo" });
    const task = { inputTokens: 100, outputTokens: 10, costUsd: 0.25, context: 50 };
    // Tasks ending in the same instant: each saves its session and what it cost
    await Promise.all([
      updateAgent("ana", { sessionId: "s-ana" }), recordUsage("ana", task),
      updateAgent("bo", { sessionId: "s-bo" }), recordUsage("bo", task), recordUsage("bo", task),
    ]);
    expect((await loadAgents()).map((a) => [a.sessionId, a.usage?.tasks, a.usage?.dayCostUsd]))
      .toEqual([["s-ana", 1, 0.25], ["s-bo", 2, 0.5]]);
  });

  it("writes agents.json in one move: private, with no temporary file left", async () => {
    await createAgent({ name: "Ana" });
    expect(statSync(AGENTS_PATH).mode & 0o777).toBe(0o600);
    expect(readdirSync(HUB_HOME).filter((f) => f.startsWith("agents.json"))).toEqual(["agents.json"]);
  });

  it("finds each mentioned agent once, in order", async () => {
    const a = await createAgent({ name: "Ana" });
    const b = await createAgent({ name: "Bo" });
    expect(mentions("@Bo and @ana, then @bo again and @nobody, email x@y", [a, b]).map((x) => x.id)).toEqual(["bo", "ana"]);
  });
});

describe("chat", () => {
  it("posts, updates and keeps messages on disk", async () => {
    const seen: ChatMessage[] = [];
    chatEvents.on("message", (m) => seen.push(m));
    const m = await post({ kind: "text", from: "you", text: "hi" });
    expect(await update(m.id, { text: "hello" })).toMatchObject({ text: "hello" });
    expect(await update("nope", { text: "x" })).toBeUndefined();
    expect(seen.map((x) => x.text)).toEqual(["hi", "hello"]);
    forgetChat();
    expect((await readChat()).map((x) => x.text)).toEqual(["hello"]);
    expect(read(CHAT_PATH).trim().split("\n")).toHaveLength(1);
    chatEvents.removeAllListeners("message");
  });

  it("after a restart, nothing is running or waiting, and broken lines are skipped", async () => {
    write(CHAT_PATH, [
      JSON.stringify({ id: "1", at: "t", from: "a", kind: "task", text: "t", status: "running" }),
      "{broken",
      "",
      JSON.stringify({ id: "2", at: "t", from: "a", kind: "approval", text: "p", status: "pending" }),
    ].join("\n"));
    expect((await readChat()).map((m) => m.status)).toEqual(["stopped", "denied"]);
  });

  it("keeps the latest 1000 and honours the limit", async () => {
    write(CHAT_PATH, Array.from({ length: 1000 }, (_, i) => JSON.stringify({ id: String(i), at: "t", from: "you", kind: "text", text: String(i) })).join("\n"));
    await post({ kind: "text", from: "you", text: "new" });
    const all = await readChat(5000);
    expect(all).toHaveLength(1000);
    expect(all[0].text).toBe("1");
    expect((await readChat(2)).map((m) => m.text)).toEqual(["999", "new"]);
  });
});

describe("agent servers", () => {
  it("fills secrets from .env and skips what can't be used", async () => {
    const { servers, skipped } = await agentServers(["local", "web", "events", "needs", "off", "nocmd", "nourl", "gone"]);
    expect(servers).toEqual({
      local: { type: "stdio", command: node, args: ["s.js"], env: { KEY: "secret-value" } },
      web: { type: "http", url: "https://x.test/mcp", headers: { Authorization: "Bearer secret-value" } },
      events: { type: "sse", url: "https://x.test/sse", headers: {} },
    });
    expect(skipped).toEqual([
      { id: "needs", reason: "needs NOT_SET_ANYWHERE in .env" },
      { id: "off", reason: "is switched off in the hub" },
      { id: "nocmd", reason: "has no command" },
      { id: "nourl", reason: "has no URL" },
      { id: "gone", reason: "isn't in the hub any more" },
    ]);
  });

  it("gives a stdio server without args or env empty ones", async () => {
    await saveConfig(config([server({ id: "bare", command: node, args: undefined, env: undefined })]));
    expect((await agentServers(["bare"])).servers.bare).toEqual({ type: "stdio", command: node, args: [], env: {} });
  });
});

describe("approvals", () => {
  it("lets read-only and always-allowed tools through, but never create_agent", async () => {
    const a = await createAgent({ name: "Ana", allowedTools: ["Bash", "mcp__team__create_agent"] });
    expect(await ask(a, "t", "Read", {})).toBe("allow");
    expect(await ask(a, "t", "Bash", {})).toBe("allow");
    const stop = autoDecide("deny");
    expect(await ask(a, "t", "mcp__team__create_agent", { name: "x" })).toBe("deny");
    stop();
    expect((await readChat()).at(-1)).toMatchObject({ kind: "approval", tool: "mcp__team__create_agent", status: "denied", from: "ana" });
  });

  it("waits for the answer and denies when the task stops", async () => {
    const a = await createAgent({ name: "Ana" });
    const ctrl = new AbortController();
    const answer = ask(a, "t", "Write", { file_path: "x" }, ctrl.signal);
    await vi.waitFor(async () => expect((await readChat()).at(-1)?.status).toBe("pending"));
    const card = (await readChat()).at(-1)!;
    expect(isWaiting(card.id)).toBe(true);
    ctrl.abort();
    expect(await answer).toBe("deny");
    expect(await decide(card.id, "allow")).toBe(false);
    const aborted = new AbortController();
    aborted.abort();
    expect(await ask(a, "t", "Write", {}, aborted.signal)).toBe("deny");
  });

  it("shortens long previews and keeps strings as they are", () => {
    expect(preview("ls")).toBe("ls");
    expect(preview({ a: 1 })).toBe('{\n  "a": 1\n}');
    expect(preview("x".repeat(2500))).toHaveLength(2002);
  });
});

describe("runTask", () => {
  it("runs a task with the agent's servers, streams its words and remembers the session", async () => {
    await createAgent({ name: "Ana", instructions: "Be kind", servers: ["local", "needs"] });
    sdk.script = async function* () {
      yield init("sess-9");
      yield say("Working on it");
      yield say("inner thought", "tool-1");
      yield { type: "assistant", parent_tool_use_id: null, session_id: "sess-9", message: { content: [{ type: "text", text: "   " }] } };
      yield done("All done");
    };
    expect(await runTask("ana", "do it")).toBe("All done");
    const opts = sdk.calls[0].options;
    expect(sdk.calls[0].prompt).toBe("do it");
    expect(Object.keys(opts.mcpServers)).toEqual(["local", "team"]);
    expect(opts).toMatchObject({ cwd: workspaceDir("ana"), settingSources: [], maxTurns: LIMITS.maxTurns });
    // isolated: no other MCP config, no claude.ai connectors, no skills, no auto-memory
    expect(opts).toMatchObject({ strictMcpConfig: true, skills: [], settings: { disableClaudeAiConnectors: true, autoMemoryEnabled: false } });
    expect(opts.resume).toBeUndefined();
    expect(opts.systemPrompt.append).toContain("Be kind");
    expect(existsSync(workspaceDir("ana"))).toBe(true);
    expect(await chat()).toEqual([
      "task:done ana do it",
      "error ana Not using needs: it needs NOT_SET_ANYWHERE in .env.",
      "text ana Working on it",
    ]);
    expect((await getAgent("ana"))!.sessionId).toBe("sess-9");
    expect(isRunning("ana")).toBe(false);

    await runTask("ana", "again");
    expect(sdk.calls[1].options.resume).toBe("sess-9");
  });

  it("adds up tokens and cost per agent and keeps how full its memory is", async () => {
    await createAgent({ name: "Ana" });
    const turn = (input: number, read: number) => ({ type: "assistant", parent_tool_use_id: null, message: { usage: { input_tokens: input, cache_read_input_tokens: read }, content: [] } });
    sdk.script = async function* () {
      yield init();
      yield turn(100, 1000);
      yield { type: "assistant", parent_tool_use_id: null, message: { usage: { output_tokens: 5 }, content: [] } };
      yield turn(200, 3000);
      yield { ...done("ok"), usage: { input_tokens: 300, cache_read_input_tokens: 4000, cache_creation_input_tokens: 50, output_tokens: 80 }, total_cost_usd: 0.0123 };
    };
    await runTask("ana", "one");
    expect((await getAgent("ana"))!.usage).toEqual({ tasks: 1, inputTokens: 4350, outputTokens: 80, costUsd: 0.0123, context: 3200, day: today(), dayCostUsd: 0.0123 });
    // and one line in the cost ledger, filed under the agent's project folder
    expect((await readLedger()).at(-1)).toMatchObject({ agent: "ana", project: workspaceDir("ana"), inputTokens: 4350, outputTokens: 80, costUsd: 0.0123 });
    const lines = (await readLedger()).length;
    sdk.script = async function* () { yield init(); yield { ...done("ok"), usage: {}, total_cost_usd: undefined }; };
    await runTask("ana", "nothing counted");
    expect((await getAgent("ana"))!.usage!.tasks).toBe(1);
    expect(await readLedger()).toHaveLength(lines); // nothing spent, nothing written
    await recordUsage("ana", { inputTokens: 10, outputTokens: 1, costUsd: 0.1, context: 0 });
    expect((await getAgent("ana"))!.usage).toEqual({ tasks: 2, inputTokens: 4360, outputTokens: 81, costUsd: 0.1123, context: 3200, day: today(), dayCostUsd: 0.1123 });
    expect((await updateAgent("ana", { resetMemory: true })).usage!.context).toBe(0);
    await recordUsage("ghost", { inputTokens: 1, outputTokens: 1, costUsd: 0, context: 1 });
    expect(await getAgent("ghost")).toBeUndefined();
  });

  it("asks before tools: deny tells the agent no, always remembers the tool", async () => {
    await createAgent({ name: "Ana" });
    const results: any[] = [];
    sdk.script = async function* (args) {
      const signal = new AbortController().signal;
      results.push(await args.options.canUseTool("Bash", { command: "ls" }, { signal }));
      results.push(await args.options.canUseTool("Bash", { command: "pwd" }, { signal }));
      yield done("fine");
    };
    let stop = autoDecide("deny");
    await runTask("ana", "x");
    stop();
    expect(results[0]).toMatchObject({ behavior: "deny" });

    results.length = 0;
    stop = autoDecide("always");
    await runTask("ana", "y");
    stop();
    expect(results).toEqual([{ behavior: "allow", updatedInput: { command: "ls" } }, { behavior: "allow", updatedInput: { command: "pwd" } }]);
    expect((await getAgent("ana"))!.allowedTools).toEqual(["Bash"]);
    // x asked twice; y asked once, then the remembered tool went through
    expect((await readChat()).filter((m) => m.kind === "approval" && m.tool === "Bash").length).toBe(3);
  });

  it("doesn't add a tool twice when always is clicked again", async () => {
    await createAgent({ name: "Ana" });
    sdk.script = async function* (args) {
      const signal = new AbortController().signal;
      await updateAgent("ana", { allowedTools: ["Bash"] }); // saved by another task meanwhile
      await args.options.canUseTool("Bash", {}, { signal });
      yield done("ok");
    };
    const stop = autoDecide("always");
    await runTask("ana", "x");
    stop();
    expect((await getAgent("ana"))!.allowedTools).toEqual(["Bash"]);
  });

  it("refuses unknown agents and a second task while busy", async () => {
    expect(await runTask("ghost", "x")).toBe("There's no agent @ghost.");
    await createAgent({ name: "Ana" });
    let release!: () => void;
    sdk.script = async function* () { await new Promise<void>((r) => (release = r)); yield done("first"); };
    const first = runTask("ana", "one");
    // wait for Claude itself to start: setting up its folder comes first
    await vi.waitFor(() => expect(release).toBeTypeOf("function"));
    expect(isRunning("ana")).toBe(true);
    expect(await runTask("ana", "two")).toBe("@ana is busy with another task.");
    release();
    expect(await first).toBe("first");
    expect((await chat()).at(-1)).toBe("error ana @ana is busy with another task. Try again when it's done.");
  });

  it("stops a task by id or by agent", async () => {
    await createAgent({ name: "Ana" });
    sdk.script = async function* (args) {
      await new Promise<void>((resolve) => args.options.abortController.signal.addEventListener("abort", () => resolve()));
      yield { type: "result", subtype: "error_during_execution", session_id: "s" };
    };
    const t = runTask("ana", "long");
    await vi.waitFor(async () => expect(isRunning("ana")).toBe(true));
    const task = (await readChat()).find((m) => m.kind === "task")!;
    expect(stopTask("nope")).toBe(false);
    expect(stopTask(task.id)).toBe(true);
    await t;
    expect((await readChat()).find((m) => m.id === task.id)!.status).toBe("stopped");

    sdk.script = async function* (args) {
      await new Promise<void>((resolve) => args.options.abortController.signal.addEventListener("abort", () => resolve()));
      throw new Error("aborted");
    };
    const t2 = runTask("ana", "long again");
    await vi.waitFor(() => expect(isRunning("ana")).toBe(true));
    expect(stopAgent("ana")).toBe(true);
    expect(await t2).toBe("Stopped by the person in the chat.");
    expect(stopAgent("ana")).toBe(false);
  });

  it("reports failures and early stops", async () => {
    await createAgent({ name: "Ana" });
    sdk.script = async function* () { throw new Error("no login"); };
    expect(await runTask("ana", "x")).toBe("Failed: no login");
    sdk.script = async function* () { yield { type: "result", subtype: "error_max_turns", session_id: "s" }; };
    expect(await runTask("ana", "y")).toBe("Stopped early (error max turns).");
    sdk.script = async function* () { yield init(); };
    expect(await runTask("ana", "z")).toBe("(no answer)");
    expect((await chat()).filter((l) => l.startsWith("task:")).map((l) => l.split(" ")[0])).toEqual(["task:failed", "task:done", "task:done"]);
  });

  it("still finishes when saving the session fails", async () => {
    await createAgent({ name: "Ana" });
    sdk.script = async function* () { await deleteAgent("ana"); yield init("s-new"); yield done("ok"); };
    expect(await runTask("ana", "x")).toBe("ok");
  });
});

describe("own branch (git worktree)", () => {
  const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, stdio: "pipe" }).toString().trim();
  /** A repo with one commit and a sub folder. */
  function repo(name: string, commit = true): string {
    const dir = join(home(), "code", name);
    mkdirSync(join(dir, "pkg"), { recursive: true });
    git(dir, "init", "-q", "-b", "main");
    if (commit) git(dir, "-c", "user.name=T", "-c", "user.email=t@example.com", "commit", "-q", "--allow-empty", "-m", "first");
    return realpathSync(dir);
  }
  beforeEach(() => remove(WORKTREES_DIR));

  it("gives an agent its own worktree on meshora/<id>, reused task after task, sub folder kept", async () => {
    const dir = repo("app");
    const ana = await createAgent({ name: "Ana", cwd: join(dir, "pkg") });
    const place = await workplace(ana);
    expect(place.branch).toBe(agentBranch("ana"));
    expect(place.dir.startsWith(WORKTREES_DIR)).toBe(true);
    expect(place.dir.endsWith("pkg")).toBe(true);
    expect(git(place.dir, "rev-parse", "--abbrev-ref", "HEAD")).toBe("meshora/ana");
    expect(git(dir, "rev-parse", "--abbrev-ref", "HEAD")).toBe("main"); // your checkout untouched
    expect(await workplace(ana)).toEqual(place);
    // the folder was deleted: the branch is reused in a new worktree
    remove(WORKTREES_DIR);
    expect((await workplace(ana)).dir).toBe(place.dir);
  });

  it("works in the folder itself when it's off, not a repo, or a repo without commits", async () => {
    const plain = await createAgent({ name: "Plain", cwd: join(home(), "notes") });
    expect(await workplace(plain)).toEqual({ dir: join(home(), "notes") });
    const empty = await createAgent({ name: "Empty", cwd: repo("empty", false) });
    expect(await workplace(empty)).toEqual({ dir: empty.cwd });
    const off = await createAgent({ name: "Off", cwd: repo("off"), ownBranch: false });
    expect(await workplace(off)).toEqual({ dir: off.cwd });
  });

  it("runs the task in the worktree, says so, and keeps its memory only in that folder", async () => {
    const dir = repo("web");
    await createAgent({ name: "Ana", cwd: dir });
    await updateAgent("ana", { sessionId: "old", sessionDir: dir }); // a session from before it had a branch
    sdk.script = async function* () { yield init("s-wt"); yield done("ok"); };
    await runTask("ana", "one");
    const opts = sdk.calls[0].options;
    expect(opts.cwd.startsWith(WORKTREES_DIR)).toBe(true);
    expect(opts.systemPrompt.append).toContain("branch meshora/ana");
    expect(opts.resume).toBeUndefined(); // that session lives in another folder
    const a = (await getAgent("ana"))!;
    expect(a).toMatchObject({ sessionId: "s-wt", sessionDir: opts.cwd });
    await runTask("ana", "two");
    expect(sdk.calls[1].options).toMatchObject({ cwd: opts.cwd, resume: "s-wt" });
  });

  it("doesn't start Claude when the task is stopped while its worktree is set up", async () => {
    await createAgent({ name: "Ana", cwd: repo("slow") });
    const real = sys.run;
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    sys.run = async (cmd, args, cwd) => { if (args[0] === "worktree" && args[1] === "add") await gate; return real(cmd, args, cwd); };
    try {
      const t = runTask("ana", "go");
      await vi.waitFor(() => expect(isRunning("ana")).toBe(true));
      stopAgent("ana");
      release();
      expect(await t).toBe("Stopped by the person in the chat.");
      expect(sdk.calls).toHaveLength(0);
    } finally {
      sys.run = real;
    }
  });

  it("fails the task when git can't make the worktree", async () => {
    const dir = repo("busy");
    await createAgent({ name: "Ana", cwd: dir });
    git(dir, "branch", "meshora/ana");
    const real = sys.run;
    sys.run = async (cmd, args, cwd) => (args[0] === "worktree" && args[1] === "add" ? Promise.reject(new Error("already checked out")) : real(cmd, args, cwd));
    try {
      expect(await runTask("ana", "go")).toBe("Failed: already checked out");
    } finally {
      sys.run = real;
    }
  });
});

describe("spending caps", () => {
  it("passes the per-task cap to Claude and explains when a task hits it", async () => {
    await createAgent({ name: "Ana" });
    await createAgent({ name: "Bo", budget: { taskUsd: 0.5, dayUsd: 3 } });
    expect(budgetFor((await getAgent("ana"))!)).toEqual({ taskUsd: LIMITS.taskUsd, dayUsd: LIMITS.dayUsd });
    sdk.script = async function* () { yield init(); yield { type: "result", subtype: "error_max_budget_usd", total_cost_usd: 0.51 }; };
    expect(await runTask("bo", "big")).toBe("Stopped: this task reached its $0.50 cap. Raise it on @bo's card if it needs more.");
    expect(sdk.calls[0].options.maxBudgetUsd).toBe(0.5);
    expect((await chat()).at(-1)).toContain("reached its $0.50 cap");
    expect((await getAgent("bo"))!.usage).toMatchObject({ costUsd: 0.51, dayCostUsd: 0.51 });
  });

  it("starts no task once today's spend reaches the daily cap", async () => {
    await createAgent({ name: "Bo", budget: { dayUsd: 1 } });
    await recordUsage("bo", { inputTokens: 1, outputTokens: 1, costUsd: 1.2, context: 0 });
    const why = await runTask("bo", "more");
    expect(why).toMatch(/spent \$1\.20 today; its daily cap is \$1\.00/);
    expect(sdk.calls).toHaveLength(0);
    expect((await chat()).some((l) => l.startsWith("task"))).toBe(false);
    // a new day starts from zero
    const a = (await getAgent("bo"))!;
    expect(spentToday(a, "2000-01-01")).toBe(0);
    expect(spentToday({ ...a, usage: undefined })).toBe(0);
  });

  it("counts only this task's cost when a session is resumed", async () => {
    await createAgent({ name: "Ana" });
    sdk.script = async function* () { yield init("s1"); yield { ...done("ok"), total_cost_usd: 0.3, usage: { output_tokens: 1 } }; };
    await runTask("ana", "one");
    sdk.script = async function* () { yield init("s1"); yield { ...done("ok"), total_cost_usd: 0.45, usage: { output_tokens: 1 } }; };
    await runTask("ana", "two");
    expect(sdk.calls[1].options.resume).toBe("s1");
    const a = (await getAgent("ana"))!;
    expect(a.usage).toMatchObject({ tasks: 2, costUsd: 0.45, dayCostUsd: 0.45 });
    expect(a.sessionCostUsd).toBe(0.45);
    // after Forget, the next session is new and its whole cost counts
    await updateAgent("ana", { resetMemory: true });
    expect((await getAgent("ana"))!).not.toHaveProperty("sessionCostUsd");
    sdk.script = async function* () { yield init("s2"); yield { ...done("ok"), total_cost_usd: 0.1, usage: { output_tokens: 1 } }; };
    await runTask("ana", "three");
    expect((await getAgent("ana"))!.usage!.costUsd).toBe(0.55);
  });

  it("keeps only sensible caps and the own-branch switch", async () => {
    await createAgent({ name: "Ana", budget: { taskUsd: -1, dayUsd: "x" as any } });
    expect((await getAgent("ana"))!.budget).toBeUndefined();
    expect((await updateAgent("ana", { budget: { taskUsd: 1.234 } })).budget).toEqual({ taskUsd: 1.23, dayUsd: undefined });
    expect((await updateAgent("ana", { budget: null as any })).budget).toBeUndefined();
    expect((await updateAgent("ana", { ownBranch: false })).ownBranch).toBe(false);
    expect((await updateAgent("ana", { ownBranch: true, sessionDir: "", sessionCostUsd: "x" as any })).ownBranch).toBe(true);
    expect(today(new Date(2026, 0, 5))).toBe("2026-01-05");
  });
});

describe("team tools", () => {
  const optsFor = async (agent: string) => {
    let captured: Opts;
    sdk.script = async function* (args) { captured = args.options; yield done("ok"); };
    await runTask(agent, "go");
    sdk.script = async function* () { yield done("ok"); };
    return captured!;
  };

  it("lists the team", async () => {
    await createAgent({ name: "Ana", instructions: "x".repeat(400), canDelegate: true });
    const list = JSON.parse(texts(await teamTool(await optsFor("ana"), "list_agents")({})));
    expect(list).toEqual([{ id: "ana", name: "Ana", instructions: "x".repeat(300), canDelegate: true }]);
  });

  it("delegates only when allowed, to someone else, within the depth limit", async () => {
    await createAgent({ name: "Lead", canDelegate: true });
    await createAgent({ name: "Solo" });
    await createAgent({ name: "Writer" });
    const delegate = teamTool(await optsFor("lead"), "delegate_task");
    sdk.script = async function* (args) { yield done(`wrote: ${args.prompt}`); };
    expect(texts(await delegate({ agent: "@writer", task: "a poem" }))).toBe("wrote: a poem");
    expect((await readChat()).find((m) => m.kind === "task" && m.from === "writer")).toMatchObject({ by: "lead", status: "done" });
    expect(texts(await delegate({ agent: "nobody", task: "x" }))).toMatch(/no agent "nobody"/);
    expect(texts(await delegate({ agent: "lead", task: "x" }))).toBe("You can't delegate to yourself.");
    expect(texts(await teamTool(await optsFor("solo"), "delegate_task")({ agent: "writer", task: "x" }))).toMatch(/isn't allowed to delegate/);

    // a chain at the limit can't go deeper
    let deep: Opts;
    sdk.script = async function* (args) { deep = args.options; yield done("ok"); };
    await runTask("lead", "go", { depth: LIMITS.maxDepth });
    expect(texts(await teamTool(deep!, "delegate_task")({ agent: "writer", task: "x" }))).toMatch(/limited to 3 levels/);
  });

  it("creates an agent, or says why it couldn't", async () => {
    await createAgent({ name: "Lead" });
    const create = teamTool(await optsFor("lead"), "create_agent");
    expect(texts(await create({ name: "Researcher", instructions: "Find things" }))).toBe("Created @researcher. You can delegate to it now.");
    expect((await getAgent("researcher"))!.servers).toEqual([]);
    expect(texts(await create({ name: "Researcher", instructions: "again", servers: ["web"] }))).toMatch(/already an agent/);
    expect((await chat()).at(-1)).toBe("text lead Created @researcher.");
  });
});
