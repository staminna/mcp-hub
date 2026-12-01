import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";
import { type Server } from "http";
import { createServer } from "../src/server/index.js";
import { saveConfig } from "../src/config/store.js";
import { AGENTS_PATH } from "../src/agents/store.js";
import { CHAT_PATH, forgetChat, readChat } from "../src/agents/chat.js";
import { isRunning } from "../src/agents/runner.js";
import { config, server, remove } from "./helpers.js";
import { existsSync, readdirSync } from "fs";
import { dirname } from "path";

const sdk = vi.hoisted(() => ({ script: (async function* (_a: any): AsyncGenerator<any> {}) as (a: any) => AsyncGenerator<any> }));
vi.mock("@anthropic-ai/claude-agent-sdk", () => ({
  query: (args: any) => sdk.script(args),
  tool: (name: string, d: string, s: unknown, handler: unknown) => ({ name, handler }),
  createSdkMcpServer: (o: any) => ({ type: "sdk", name: o.name, instance: o }),
}));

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

beforeEach(async () => {
  remove(AGENTS_PATH);
  remove(CHAT_PATH);
  forgetChat();
  sdk.script = async function* () { yield { type: "result", subtype: "success", result: "ok" }; };
  await saveConfig(config([server({ id: "local", env: { KEY: "${SECRET_IN_ENV}" } })]));
});

describe("agents API", () => {
  it("creates, lists, updates and removes agents", async () => {
    expect((await api("POST", "/api/agents", { name: "Ana", servers: ["local"] })).status).toBe(201);
    expect((await api("POST", "/api/agents", { name: "Ana" })).json.error).toMatch(/already/);
    expect((await api("POST", "/api/agents")).status).toBe(400);
    const list = await api("GET", "/api/agents");
    expect(list.json).toEqual([expect.objectContaining({ id: "ana", servers: ["local"], running: false })]);
    expect(JSON.stringify(list.json)).not.toContain("SECRET_IN_ENV"); // ids only
    expect((await api("PUT", "/api/agents/ana", { canDelegate: true })).json.canDelegate).toBe(true);
    expect((await api("PUT", "/api/agents/ghost", {})).status).toBe(404);
    expect((await api("PUT", "/api/agents/ana")).status).toBe(200);
    expect((await api("DELETE", "/api/agents/ana")).status).toBe(204);
    expect((await api("DELETE", "/api/agents/ana")).status).toBe(404);
  });
});

describe("caps over the API", () => {
  it("sends the caps in force and today's spend, the defaults, and ignores session fields from the page", async () => {
    await api("POST", "/api/agents", { name: "Ana", budget: { dayUsd: 3 } });
    expect((await api("GET", "/api/agents")).json[0]).toMatchObject({ caps: { taskUsd: 2, dayUsd: 3 }, spentToday: 0, ownBranch: true });
    expect((await api("GET", "/api/agents/limits")).json).toMatchObject({ taskUsd: 2, dayUsd: 10, maxTurns: 30 });
    const r = await api("PUT", "/api/agents/ana", { sessionDir: "/evil", sessionCostUsd: 99, usage: { costUsd: 0 }, budget: { taskUsd: 1 } });
    expect(r.json).not.toHaveProperty("sessionDir");
    expect(r.json).not.toHaveProperty("sessionCostUsd");
    expect(r.json.budget).toEqual({ taskUsd: 1 });
  });
});

describe("forget and new chat", () => {
  it("forgets one agent: its messages and your messages for it alone go, the rest stays", async () => {
    await api("POST", "/api/agents", { name: "Ana" });
    await api("POST", "/api/agents", { name: "Bo" });
    await api("PUT", "/api/agents/ana", { sessionId: "s-1" });
    await api("POST", "/api/chat", { text: "@ana one" });
    await api("POST", "/api/chat", { text: "@ana and @bo both" });
    await api("POST", "/api/chat", { text: "no mention" });
    await vi.waitFor(async () => {
      expect((await readChat()).some((m) => m.from === "bo")).toBe(true);
      expect(isRunning("ana") || isRunning("bo")).toBe(false);
    });
    const r = await api("POST", "/api/agents/ana/forget");
    expect(r.json.removed).toBeGreaterThan(0);
    const left = await readChat();
    expect(left.some((m) => m.from === "ana")).toBe(false);
    expect(left.map((m) => m.text)).toEqual(expect.arrayContaining(["@ana and @bo both", "no mention"]));
    expect(left.some((m) => m.text === "@ana one")).toBe(false);
    expect(left.some((m) => m.from === "bo")).toBe(true);
    forgetChat();
    expect((await readChat()).some((m) => m.from === "ana")).toBe(false); // gone from disk too
    expect((await api("GET", "/api/agents")).json.find((a: any) => a.id === "ana").sessionId).toBeUndefined();
    expect((await api("POST", "/api/agents/ghost/forget")).status).toBe(404);
  });

  it("stops a working agent before forgetting it, so its session isn't saved back", async () => {
    await api("POST", "/api/agents", { name: "Ana" });
    sdk.script = async function* (args) {
      yield { type: "system", subtype: "init", session_id: "s-late" };
      await new Promise<void>((r) => args.options.abortController.signal.addEventListener("abort", () => r()));
      throw new Error("aborted");
    };
    await api("POST", "/api/chat", { text: "@ana long" });
    await vi.waitFor(() => expect(isRunning("ana")).toBe(true));
    await api("POST", "/api/agents/ana/forget");
    expect(isRunning("ana")).toBe(false);
    expect((await api("GET", "/api/agents")).json[0].sessionId).toBeUndefined();
    expect((await readChat()).some((m) => m.from === "ana")).toBe(false);
  });

  it("clearing #team empties it, keeps the old one on disk, wipes memories and tells the stream", async () => {
    await api("POST", "/api/agents", { name: "Ana" });
    await api("PUT", "/api/agents/ana", { sessionId: "s-1" });
    await api("POST", "/api/chat", { text: "before" });
    const ctrl = new AbortController();
    const res = await fetch(base + "/api/chat/stream", { signal: ctrl.signal });
    const reader = res.body!.getReader();
    const decoder = new TextDecoder();
    expect((await api("POST", "/api/chat/clear")).json).toEqual({ ok: true });
    let text = "";
    while (!text.includes("event: reset")) text += decoder.decode((await reader.read()).value);
    ctrl.abort();
    expect(await readChat()).toEqual([]);
    expect(existsSync(CHAT_PATH)).toBe(false);
    expect(readdirSync(dirname(CHAT_PATH)).some((f) => /^team-.*\.jsonl$/.test(f))).toBe(true);
    expect((await api("GET", "/api/agents")).json[0].sessionId).toBeUndefined();
    await api("POST", "/api/chat", { text: "after" });
    forgetChat();
    expect((await readChat()).map((m) => m.text)).toEqual(["after"]);
    // a second new chat with nothing on disk is fine
    remove(CHAT_PATH);
    forgetChat();
    expect((await api("POST", "/api/chat/clear")).status).toBe(200);
  });
});

describe("chat API", () => {
  it("posts a message and starts a task for each @mention", async () => {
    await api("POST", "/api/agents", { name: "Ana" });
    expect((await api("POST", "/api/chat", { text: "   " })).status).toBe(400);
    expect((await api("POST", "/api/chat")).status).toBe(400);
    const r = await api("POST", "/api/chat", { text: "@ana hello, @ghost too" });
    expect(r.status).toBe(201);
    expect(r.json.started).toEqual(["ana"]);
    await vi.waitFor(async () => expect((await readChat()).find((m) => m.kind === "task")?.status).toBe("done"));
    const chat = await api("GET", "/api/chat?limit=1");
    expect(chat.json).toHaveLength(1);
    expect((await api("GET", "/api/chat?limit=abc")).json.length).toBeGreaterThan(1);
  });

  it("streams new and changed messages", async () => {
    const ctrl = new AbortController();
    const res = await fetch(base + "/api/chat/stream", { signal: ctrl.signal });
    expect(res.headers.get("content-type")).toContain("text/event-stream");
    const reader = res.body!.getReader();
    const decoder = new TextDecoder();
    await api("POST", "/api/chat", { text: "hello stream" });
    let text = "";
    while (!text.includes("hello stream")) text += decoder.decode((await reader.read()).value);
    expect(text).toContain(": connected");
    ctrl.abort();
  });

  it("answers approval cards and stops tasks", async () => {
    await api("POST", "/api/agents", { name: "Ana" });
    sdk.script = async function* (args) {
      const d = await args.options.canUseTool("Bash", { command: "ls" }, { signal: new AbortController().signal });
      yield { type: "result", subtype: "success", result: d.behavior };
    };
    await api("POST", "/api/chat", { text: "@ana go" });
    let card: any;
    await vi.waitFor(async () => {
      card = (await readChat()).find((m) => m.kind === "approval");
      expect(card).toBeTruthy();
    });
    expect((await api("POST", `/api/chat/approvals/${card.id}`, { decision: "maybe" })).status).toBe(400);
    expect((await api("POST", `/api/chat/approvals/${card.id}`, { decision: "allow" })).json).toEqual({ ok: true });
    expect((await api("POST", `/api/chat/approvals/${card.id}`, { decision: "allow" })).status).toBe(409);
    await vi.waitFor(async () => expect((await readChat()).find((m) => m.kind === "task")?.status).toBe("done"));

    sdk.script = async function* (args) {
      await new Promise<void>((r) => args.options.abortController.signal.addEventListener("abort", () => r()));
      yield { type: "result", subtype: "error_during_execution" };
    };
    await api("POST", "/api/chat", { text: "@ana long one" });
    await vi.waitFor(() => expect(isRunning("ana")).toBe(true));
    expect((await api("GET", "/api/agents")).json[0].running).toBe(true);
    const task = (await readChat()).filter((m) => m.kind === "task").at(-1)!;
    expect((await api("POST", `/api/chat/tasks/${task.id}/stop`)).json).toEqual({ ok: true });
    expect((await api("POST", "/api/chat/tasks/nope/stop")).status).toBe(409);
    await vi.waitFor(() => expect(isRunning("ana")).toBe(false));
    // removing a working agent stops it first
    await api("POST", "/api/chat", { text: "@ana again" });
    await vi.waitFor(() => expect(isRunning("ana")).toBe(true));
    expect((await api("DELETE", "/api/agents/ana")).status).toBe(204);
    await vi.waitFor(() => expect(isRunning("ana")).toBe(false));
  });
});
