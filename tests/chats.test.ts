import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";
import { type Server } from "http";
import { existsSync, readdirSync } from "fs";
import { dirname, join } from "path";
import { createServer } from "../src/server/index.js";
import { saveConfig } from "../src/config/store.js";
import { AGENTS_PATH, createAgent, getAgent, sessionOf, updateAgent } from "../src/agents/store.js";
import { CHATS_PATH, CHAT_PATH, chatPath, forgetChat, listChats, readChat } from "../src/agents/chat.js";
import { CHAT_FILES_DIR, KNOWLEDGE_DIR, MAX_FILE_BYTES } from "../src/agents/files.js";
import { isRunning, knowledgeOf, stopAndWait } from "../src/agents/runner.js";
import { DRAFT_LIMITS } from "../src/agents/draft.js";
import { PDF, config, docx, remove, write } from "./helpers.js";

const sdk = vi.hoisted(() => ({
  script: (async function* (_a: any): AsyncGenerator<any> {}) as (a: any) => AsyncGenerator<any>,
  calls: [] as any[],
}));
vi.mock("@anthropic-ai/claude-agent-sdk", () => ({
  query: (args: any) => { sdk.calls.push(args); return sdk.script(args); },
  tool: (name: string, d: string, s: unknown, handler: unknown) => ({ name, handler }),
  createSdkMcpServer: (o: any) => ({ type: "sdk", name: o.name, instance: o }),
}));

let srv: Server;
let base = "";
const answer = async (res: Response) => {
  const text = await res.text();
  let json: any;
  try { json = JSON.parse(text); } catch { /* empty */ }
  return { status: res.status, json, headers: res.headers, text };
};
const api = async (method: string, path: string, body?: unknown) => answer(await fetch(base + path, {
  method,
  headers: body === undefined ? undefined : { "Content-Type": "application/json" },
  body: body === undefined ? undefined : JSON.stringify(body),
}));
/** Send a file the way the dashboard does: the bytes as the body, the name in the address. */
const upload = async (path: string, name: string, bytes: Buffer, headers: Record<string, string> = {}) => answer(await fetch(
  `${base}${path}?name=${encodeURIComponent(name)}`, { method: "POST", headers: { "Content-Type": "application/octet-stream", ...headers }, body: bytes },
));
/** Read the live stream until it has shown `until`. */
async function stream(act: () => Promise<unknown>, until: string): Promise<string> {
  const ctrl = new AbortController();
  const reader = (await fetch(base + "/api/chat/stream", { signal: ctrl.signal })).body!.getReader();
  const decoder = new TextDecoder();
  await act();
  let text = "";
  while (!text.includes(until)) text += decoder.decode((await reader.read()).value);
  ctrl.abort();
  return text;
}
const idle = (...agents: string[]) => vi.waitFor(() => expect(agents.some(isRunning)).toBe(false));
const tasksDone = (chat: string, n: number) =>
  vi.waitFor(async () => expect((await readChat(200, chat)).filter((m) => m.kind === "task" && m.status === "done")).toHaveLength(n));
/** A task that runs until it is stopped. */
const untilStopped = async function* (args: any) {
  await new Promise<void>((r) => args.options.abortController.signal.addEventListener("abort", () => r()));
  throw new Error("aborted");
};

beforeAll(async () => {
  srv = createServer().listen(0);
  await new Promise((r) => srv.once("listening", r));
  const a = srv.address();
  base = `http://127.0.0.1:${typeof a === "object" && a ? a.port : 0}`;
});
afterAll(() => srv.close());

beforeEach(async () => {
  await stopAndWait();
  remove(AGENTS_PATH);
  remove(dirname(CHAT_PATH));
  remove(KNOWLEDGE_DIR);
  forgetChat();
  sdk.calls = [];
  sdk.script = async function* () { yield { type: "result", subtype: "success", result: "ok" }; };
  await saveConfig(config([]));
});

describe("chats", () => {
  it("has #team to begin with, and adds chats next to it", async () => {
    expect((await api("GET", "/api/chat/list")).json).toEqual([{ id: "team", name: "team", running: 0, waiting: 0 }]);
    const made = await api("POST", "/api/chat/list", { name: " Design Review! " });
    expect([made.status, made.json]).toEqual([201, { id: "design-review", name: "Design Review!", at: expect.any(String), running: 0, waiting: 0 }]);
    expect((await api("POST", "/api/chat/list", { name: "design review" })).status).toBe(409);
    const team = await api("POST", "/api/chat/list", { name: "Team" });
    expect([team.status, team.json.error]).toEqual([409, "There's already a chat called #team"]);
    expect((await api("POST", "/api/chat/list", { name: "files" })).status).toBe(409);
    const odd = await api("POST", "/api/chat/list", { name: "!!!" });
    expect([odd.status, odd.json.error]).toEqual([400, "A chat's name needs letters or numbers"]);
    // A long name is cut to 40, never ending in a dash
    expect((await api("POST", "/api/chat/list", { name: "x".repeat(39) + " yz" })).json.id).toBe("x".repeat(39));

    // Without a name it's numbered, skipping a number something on disk already uses
    expect((await api("POST", "/api/chat/list", {})).json).toMatchObject({ id: "chat-4", name: "chat-4" });
    write(chatPath("chat-5"), "");
    expect((await api("POST", "/api/chat/list", { name: 7 })).json.id).toBe("chat-6");
    expect((await api("POST", "/api/chat/list")).json.id).toBe("chat-7");
    expect((await listChats()).map((c) => c.id)).toEqual(["team", "design-review", "x".repeat(39), "chat-4", "chat-6", "chat-7"]);
  });

  it("keeps each chat's messages apart, and says when a chat doesn't exist", async () => {
    await api("POST", "/api/chat/list", { name: "research" });
    await api("POST", "/api/chat", { text: "in team" });
    const sent = await api("POST", "/api/chat", { text: "in research", chat: "research" });
    expect(sent.json.message).toMatchObject({ chat: "research", text: "in research", from: "you" });
    expect((await api("GET", "/api/chat")).json.map((m: any) => m.text)).toEqual(["in team"]);
    expect((await api("GET", "/api/chat?chat=research&limit=5")).json.map((m: any) => [m.chat, m.text])).toEqual([["research", "in research"]]);
    // from disk again: each chat in its own file
    forgetChat();
    expect((await readChat(200, "research")).map((m) => m.text)).toEqual(["in research"]);
    expect(existsSync(chatPath("research")) && existsSync(CHAT_PATH)).toBe(true);

    const none = await api("GET", "/api/chat?chat=ghost");
    expect([none.status, none.json.error]).toEqual([404, "There's no chat #ghost"]);
    expect((await api("POST", "/api/chat", { text: "hi", chat: "ghost" })).status).toBe(404);
    expect((await api("POST", "/api/chat", { text: "hi", chat: 3 })).status).toBe(201); // not a name: #team
  });

  it("an agent remembers each chat on its own", async () => {
    await api("POST", "/api/agents", { name: "Ana" });
    await api("POST", "/api/chat/list", { name: "research" });
    let n = 0;
    sdk.script = async function* (args) {
      const session = args.options.resume ?? `s-${++n}`;
      yield { type: "system", subtype: "init", session_id: session };
      yield { type: "assistant", parent_tool_use_id: null, message: { content: [{ type: "text", text: `in ${session}` }] } };
      yield { type: "result", subtype: "success", result: "ok", total_cost_usd: 0.5 };
    };
    const say = async (text: string, chat: string, done: number) => { await api("POST", "/api/chat", { text, chat }); await tasksDone(chat, done); await idle("ana"); };

    await say("@ana one", "team", 1);
    await say("@ana two", "research", 1);
    expect(sdk.calls.map((c) => c.options.resume)).toEqual([undefined, undefined]);
    expect(sdk.calls[1].options.systemPrompt.append).toContain("a team chat (#research)");
    let ana = (await getAgent("ana"))!;
    expect(ana).toMatchObject({ sessionId: "s-1", sessions: { research: { id: "s-2", dir: ana.cwd, costUsd: 0.5 } } });
    expect(sessionOf(ana, "team")).toEqual({ id: "s-1", dir: ana.cwd, costUsd: 0.5 });
    expect(sessionOf(ana, "research").id).toBe("s-2");
    expect(sessionOf(ana, "elsewhere")).toEqual({});
    // its words went to the chat it was asked in
    expect((await readChat(200, "research")).filter((m) => m.from === "ana" && m.kind === "text").map((m) => m.text)).toEqual(["in s-2"]);

    await say("@ana three", "research", 2);
    await say("@ana four", "team", 2);
    expect(sdk.calls.slice(2).map((c) => c.options.resume)).toEqual(["s-2", "s-1"]);

    // The page can't set sessions; forgetting one chat leaves the other
    await api("PUT", "/api/agents/ana", { sessions: { research: { id: "forged" } }, session: { chat: "research", id: "forged" } });
    expect((await getAgent("ana"))!.sessions!.research.id).toBe("s-2");
    await updateAgent("ana", { resetMemory: "research" });
    ana = (await getAgent("ana"))!;
    expect([ana.sessionId, ana.sessions]).toEqual(["s-1", {}]);
    await updateAgent("ana", { session: { chat: "research", id: "s-9", dir: "/d" } });
    await updateAgent("ana", { session: { chat: "research", costUsd: 2 } });
    expect((await getAgent("ana"))!.sessions!.research).toEqual({ id: "s-9", dir: "/d", costUsd: 2 });
    await updateAgent("ana", { session: { chat: "other", id: "s-o" } });
    expect((await getAgent("ana"))!.sessions!.other).toEqual({ id: "s-o" });
    await updateAgent("ana", { resetMemory: "team" });
    ana = (await getAgent("ana"))!;
    expect([ana.sessionId, Object.keys(ana.sessions!)]).toEqual([undefined, ["research", "other"]]);
    expect((await updateAgent("ana", { resetMemory: true })).sessions).toBeUndefined();
    expect((await updateAgent("ana", { resetMemory: "research" })).sessions).toBeUndefined(); // nothing to forget
  });

  it("clears one chat: its messages and what agents remember of it, nothing else", async () => {
    await api("POST", "/api/agents", { name: "Ana" });
    await api("POST", "/api/chat/list", { name: "research" });
    await updateAgent("ana", { sessionId: "s-team", session: { chat: "research", id: "s-r" } });
    await api("POST", "/api/chat", { text: "team stays" });
    await api("POST", "/api/chat", { text: "research goes", chat: "research" });

    const seen = await stream(async () => expect((await api("POST", "/api/chat/clear", { chat: "research" })).json).toEqual({ ok: true }), '"chat":"research"');
    expect(seen).toContain('event: reset\ndata: {"chat":"research"}');
    expect(await readChat(200, "research")).toEqual([]);
    expect(readdirSync(dirname(CHAT_PATH)).some((f) => /^research-.*\.jsonl$/.test(f))).toBe(true);
    expect((await readChat()).map((m) => m.text)).toEqual(["team stays"]);
    const ana = (await getAgent("ana"))!;
    expect([ana.sessionId, ana.sessions]).toEqual(["s-team", {}]);
    expect((await listChats()).map((c) => c.id)).toEqual(["team", "research"]); // still there, empty

    expect((await api("POST", "/api/chat/clear")).status).toBe(200); // no chat named: #team
    expect(await readChat()).toEqual([]);
    expect((await getAgent("ana"))!.sessionId).toBeUndefined();
    expect((await api("POST", "/api/chat/clear", { chat: "ghost" })).status).toBe(404);
  });

  it("deletes a chat you made, never #team", async () => {
    await api("POST", "/api/agents", { name: "Ana" });
    await api("POST", "/api/chat/list", { name: "research" });
    await updateAgent("ana", { session: { chat: "research", id: "s-r" } });
    await api("POST", "/api/chat", { text: "soon gone", chat: "research" });

    const seen = await stream(async () => expect((await api("DELETE", "/api/chat/list/research")).status).toBe(204), "event: chats");
    expect(seen).toContain("event: chats");
    expect((await api("GET", "/api/chat/list")).json.map((c: any) => c.id)).toEqual(["team"]);
    expect((await api("GET", "/api/chat?chat=research")).status).toBe(404);
    expect(existsSync(chatPath("research"))).toBe(false);
    expect(readdirSync(dirname(CHAT_PATH)).some((f) => /^research-.*\.jsonl$/.test(f))).toBe(true);
    expect((await getAgent("ana"))!.sessions).toEqual({});

    const team = await api("DELETE", "/api/chat/list/team");
    expect([team.status, team.json.error]).toEqual([400, "#team is always there. Clear it instead."]);
    expect((await api("DELETE", "/api/chat/list/ghost")).status).toBe(404);
    // a chat that never got a message deletes too
    await api("POST", "/api/chat/list", { name: "empty" });
    expect((await api("DELETE", "/api/chat/list/empty")).status).toBe(204);
  });

  it("stops only the tasks of the chat being cleared", async () => {
    await api("POST", "/api/agents", { name: "Ana" });
    await api("POST", "/api/agents", { name: "Bo" });
    await api("POST", "/api/chat/list", { name: "research" });
    sdk.script = untilStopped;
    await api("POST", "/api/chat", { text: "@ana long", chat: "research" });
    await api("POST", "/api/chat", { text: "@bo long" });
    await vi.waitFor(() => expect(isRunning("ana") && isRunning("bo")).toBe(true));
    expect((await api("GET", "/api/chat/list")).json.map((c: any) => [c.id, c.running])).toEqual([["team", 1], ["research", 1]]);

    await api("POST", "/api/chat/clear", { chat: "research" });
    expect([isRunning("ana"), isRunning("bo")]).toEqual([false, true]);
    // busy in one chat is busy everywhere: the refusal lands in the chat that asked
    await api("POST", "/api/chat", { text: "@bo also this", chat: "research" });
    await vi.waitFor(async () => expect((await readChat(200, "research")).at(-1)).toMatchObject({ kind: "error", from: "bo", text: expect.stringContaining("busy") }));
    await stopAndWait({ agent: "bo" });
    expect(isRunning("bo")).toBe(false);
  });

  it("shows what waits for an answer in another chat, and answers it there", async () => {
    await api("POST", "/api/agents", { name: "Ana" });
    await api("POST", "/api/chat/list", { name: "research" });
    sdk.script = async function* (args) {
      const d = await args.options.canUseTool("Bash", { command: "ls" }, { signal: new AbortController().signal });
      yield { type: "result", subtype: "success", result: d.behavior };
    };
    await api("POST", "/api/chat", { text: "@ana go", chat: "research" });
    let card: any;
    await vi.waitFor(async () => {
      card = (await readChat(200, "research")).find((m) => m.kind === "approval");
      expect(card).toBeTruthy();
    });
    expect((await readChat()).some((m) => m.kind === "approval")).toBe(false);
    expect((await api("GET", "/api/chat/list")).json[1]).toMatchObject({ id: "research", running: 1, waiting: 1 });
    expect((await api("POST", `/api/chat/approvals/${card.id}`, { decision: "allow" })).json).toEqual({ ok: true });
    await tasksDone("research", 1);
    expect((await readChat(200, "research")).find((m) => m.id === card.id)).toMatchObject({ status: "allowed", chat: "research" });
    expect((await api("GET", "/api/chat/list")).json[1]).toMatchObject({ running: 0, waiting: 0 });
  });

  it("forgetting an agent takes its part out of every chat", async () => {
    await api("POST", "/api/agents", { name: "Ana" });
    await api("POST", "/api/chat/list", { name: "research" });
    await api("POST", "/api/chat", { text: "@ana in team" });
    await tasksDone("team", 1);
    await idle("ana"); // one task at a time
    await api("POST", "/api/chat", { text: "@ana in research", chat: "research" });
    await api("POST", "/api/chat", { text: "for nobody", chat: "research" });
    await tasksDone("research", 1);
    await idle("ana");
    expect((await api("POST", "/api/agents/ana/forget")).json.removed).toBeGreaterThanOrEqual(4);
    expect(await readChat()).toEqual([]);
    expect((await readChat(200, "research")).map((m) => m.text)).toEqual(["for nobody"]);
  });

  it("reads a broken or hand-edited list of chats as far as it makes sense", async () => {
    write(CHATS_PATH, "not json");
    expect(await listChats()).toEqual([{ id: "team", name: "team" }]);
    write(CHATS_PATH, "{}");
    expect(await listChats()).toHaveLength(1);
    write(CHATS_PATH, JSON.stringify([{ id: "ok", name: "  " }, { id: "Bad Id" }, { id: "team" }, null, 4, { id: "named", name: " Named ", at: "2026-12-01T10:00:00.000Z" }]));
    expect((await listChats()).slice(1)).toEqual([{ id: "ok", name: "ok" }, { id: "named", name: "Named", at: "2026-12-01T10:00:00.000Z" }]);
  });
});

describe("attachments in a chat", () => {
  it("takes files with a message and tells the agent where to read them", async () => {
    await api("POST", "/api/agents", { name: "Ana" });
    const pdf = await upload("/api/chat/files", "../Plan.PDF", PDF);
    expect([pdf.status, pdf.json]).toEqual([201, { id: expect.any(String), name: "Plan.pdf", size: PDF.length }]);
    const word = (await upload("/api/chat/files", "Brief.docx", docx("Launch in May"))).json;
    const picture = (await upload("/api/chat/files", "shot.png", Buffer.from([0x89, 0x50, 0x4e, 0x47, 0]))).json;

    const sent = await api("POST", "/api/chat", { text: "@ana read these", files: [pdf.json.id, word.id, picture.id] });
    expect(sent.status).toBe(201);
    expect(sent.json.message.attachments).toEqual([pdf.json, word, picture]);
    await tasksDone("team", 1);
    const prompt: string = sdk.calls[0].prompt;
    expect(prompt.startsWith("@ana read these\n\nFiles attached to this message.")).toBe(true);
    expect(prompt).toContain(`- Plan.pdf: ${join(CHAT_FILES_DIR, pdf.json.id, "Plan.pdf")}`);
    expect(prompt).toContain(`- Brief.docx: ${join(CHAT_FILES_DIR, word.id, "Brief.docx.txt")}`); // the text copy
    expect(prompt).toContain(`- shot.png: ${join(CHAT_FILES_DIR, picture.id, "shot.png")}`);
    // the task card shows what you wrote, not the paths
    expect((await readChat()).find((m) => m.kind === "task")!.text).toBe("@ana read these");

    // files alone are a message too; a message without either isn't
    const alone = await api("POST", "/api/chat", { files: [picture.id] });
    expect([alone.status, alone.json.message.text, alone.json.started]).toEqual([201, "", []]);
    expect((await api("POST", "/api/chat", { text: " ", files: [] })).status).toBe(400);
    const gone = await api("POST", "/api/chat", { text: "x", files: [pdf.json.id, "00000000-0000-0000-0000-000000000000", 5] });
    expect([gone.status, gone.json.error]).toEqual([400, "An attachment isn't there any more. Attach it again."]);
  });

  it("gives a file back as a download, never as a page", async () => {
    const { id } = (await upload("/api/chat/files", "notes.md", Buffer.from("<script>alert(1)</script>"))).json;
    const res = await fetch(`${base}/api/chat/files/${id}`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-disposition")).toBe('attachment; filename="notes.md"');
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(await res.text()).toBe("<script>alert(1)</script>");
    expect((await api("GET", "/api/chat/files/nope")).status).toBe(404);
    expect((await api("GET", "/api/chat/files/..%2F..%2Fagents.json")).status).toBe(404);
  });

  it("refuses what isn't a file it takes, too many, and too much", async () => {
    const kind = await upload("/api/chat/files", "tool.exe", Buffer.from("MZ"));
    expect([kind.status, kind.json.error]).toEqual([415, ".exe files can't be added here. These can: pdf, docx, md, txt, csv, json, png, jpg, jpeg, gif, webp."]);
    const json = await api("POST", "/api/chat/files?name=a.txt", { not: "a file" });
    expect([json.status, json.json.error]).toEqual([400, "Send the file as the request's body, with its name in ?name="]);
    expect((await upload("/api/chat/files", "", Buffer.from("x"))).status).toBe(400);
    const big = await upload("/api/chat/files", "big.txt", Buffer.alloc(MAX_FILE_BYTES + 1, 65));
    expect([big.status, big.json.error]).toEqual([413, "That file is bigger than 25 MB"]);
    // any other trouble reading the body is an ordinary error
    expect((await upload("/api/chat/files", "a.txt", Buffer.from("x"), { "Content-Encoding": "bogus" })).status).toBe(500);

    const ids: string[] = [];
    for (let i = 0; i < 11; i++) ids.push((await upload("/api/chat/files", `n${i}.txt`, Buffer.from(String(i)))).json.id);
    const many = await api("POST", "/api/chat", { text: "all of these", files: ids });
    expect([many.status, many.json.error]).toEqual([400, "A message can carry 10 files at most"]);
    expect((await api("POST", "/api/chat", { text: "ten is fine", files: ids.slice(0, 10) })).status).toBe(201);
  });
});

describe("knowledge base", () => {
  it("keeps documents, says which agents may read them, and unticks a removed one", async () => {
    expect((await api("GET", "/api/knowledge")).json).toEqual([]);
    const pdf = await upload("/api/knowledge", "Handbook.pdf", PDF);
    expect([pdf.status, pdf.json]).toEqual([201, { id: expect.any(String), name: "Handbook.pdf", size: PDF.length, at: expect.any(String), usedBy: [] }]);
    const word = (await upload("/api/knowledge", "Tone of voice.docx", docx("Be brief"))).json;
    expect(word.text).toBe(true);

    const ana = await api("POST", "/api/agents", { name: "Ana", knowledge: [pdf.json.id, word.id, 3] });
    expect(ana.json.knowledge).toEqual([pdf.json.id, word.id]);
    await api("POST", "/api/agents", { name: "Bo", knowledge: [] });
    expect((await getAgent("bo"))!.knowledge).toBeUndefined();
    expect((await api("PUT", "/api/agents/bo", { knowledge: [word.id] })).json.knowledge).toEqual([word.id]);
    expect((await api("GET", "/api/knowledge")).json.map((d: any) => [d.name, d.usedBy])).toEqual([["Handbook.pdf", ["ana"]], ["Tone of voice.docx", ["ana", "bo"]]]);

    const file = await fetch(`${base}/api/knowledge/${pdf.json.id}/file`);
    expect([file.status, file.headers.get("content-disposition"), file.headers.get("x-content-type-options")]).toEqual([200, 'attachment; filename="Handbook.pdf"', "nosniff"]);
    expect(Buffer.from(await file.arrayBuffer())).toEqual(PDF);
    expect((await api("GET", "/api/knowledge/nope/file")).status).toBe(404);

    expect((await api("DELETE", `/api/knowledge/${word.id}`)).status).toBe(204);
    expect((await api("DELETE", `/api/knowledge/${word.id}`)).status).toBe(404);
    expect((await getAgent("ana"))!.knowledge).toEqual([pdf.json.id]);
    expect((await getAgent("bo"))!.knowledge).toBeUndefined(); // its only document went
    expect((await api("PUT", "/api/agents/ana", { knowledge: "none" })).json.knowledge).toBeUndefined();
  });

  it("takes documents only, sent as a file", async () => {
    const picture = await upload("/api/knowledge", "shot.png", Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    expect([picture.status, picture.json.error]).toEqual([415, ".png files can't be added here. These can: pdf, docx, md, txt."]);
    expect((await upload("/api/knowledge", "fake.pdf", Buffer.from("nope"))).status).toBe(400);
    expect((await api("POST", "/api/knowledge?name=a.txt", { not: "a file" })).status).toBe(400);
    expect(existsSync(KNOWLEDGE_DIR)).toBe(false);
  });

  it("tells an agent which of its documents to read, leaving out removed ones", async () => {
    const pdf = (await upload("/api/knowledge", "Handbook.pdf", PDF)).json;
    const word = (await upload("/api/knowledge", "Tone.docx", docx("Be brief"))).json;
    await createAgent({ name: "Ana", instructions: "Answer questions.", knowledge: [pdf.id, word.id, "00000000-0000-0000-0000-000000000000"] });
    expect((await knowledgeOf((await getAgent("ana"))!)).map((d) => d.name)).toEqual(["Handbook.pdf", "Tone.docx"]);
    await api("POST", "/api/chat", { text: "@ana what's our tone?" });
    await tasksDone("team", 1);
    const said: string = sdk.calls[0].options.systemPrompt.append;
    expect(said).toContain("Answer questions.\n\nYour knowledge base: documents the person gave you.");
    expect(said).toContain(`- Handbook.pdf: ${join(KNOWLEDGE_DIR, pdf.id, "Handbook.pdf")}`);
    expect(said).toContain(`- Tone.docx: ${join(KNOWLEDGE_DIR, word.id, "Tone.docx.txt")}`);
    expect(sdk.calls[0].prompt).toBe("@ana what's our tone?");

    // an agent without documents hears nothing about a knowledge base
    await createAgent({ name: "Bo" });
    await api("POST", "/api/chat", { text: "@bo hi" });
    await tasksDone("team", 2);
    expect(sdk.calls[1].options.systemPrompt.append).not.toContain("knowledge base");
  });
});

describe("drafting What it does from documents", () => {
  const draft = (body: unknown) => api("POST", "/api/agents/draft", body);

  it("has Claude read only the ticked documents and returns its text and cost, saving nothing", async () => {
    const pdf = (await upload("/api/knowledge", "Handbook.pdf", PDF)).json;
    const word = (await upload("/api/knowledge", "Tone.docx", docx("Be brief"))).json;
    const other = (await upload("/api/knowledge", "Secret.txt", Buffer.from("not ticked"))).json;
    const paths = { pdf: join(KNOWLEDGE_DIR, pdf.id, "Handbook.pdf"), word: join(KNOWLEDGE_DIR, word.id, "Tone.docx.txt"), other: join(KNOWLEDGE_DIR, other.id, "Secret.txt") };
    const allowed: Record<string, string> = {};
    sdk.script = async function* (args) {
      const can = async (tool: string, input: object) => (await args.options.canUseTool(tool, input)).behavior;
      allowed.pdf = await can("Read", { file_path: paths.pdf });
      allowed.word = await can("Read", { file_path: paths.word });
      allowed.other = await can("Read", { file_path: paths.other });
      allowed.bash = await can("Bash", { command: "cat /etc/passwd" });
      yield { type: "assistant", parent_tool_use_id: null, message: { content: [{ type: "text", text: "reading" }] } };
      yield { type: "result", subtype: "success", result: "  You answer in our tone.\n", total_cost_usd: 0.04 };
    };
    const r = await draft({ name: "Support", instructions: "Answers customers", knowledge: [pdf.id, word.id, "gone", 4] });
    expect([r.status, r.json]).toEqual([200, { instructions: "You answer in our tone.", costUsd: 0.04 }]);
    expect(allowed).toEqual({ pdf: "allow", word: "allow", other: "deny", bash: "deny" });

    const { prompt, options } = sdk.calls[0];
    expect(prompt).toContain('an AI agent called "Support"');
    expect(prompt).toContain(`- Handbook.pdf: ${paths.pdf}\n- Tone.docx: ${paths.word}`);
    expect(prompt).toContain("The person's own notes on what it should do:\nAnswers customers");
    expect(options).toMatchObject({ cwd: KNOWLEDGE_DIR, settingSources: [], strictMcpConfig: true, skills: [], mcpServers: {}, maxBudgetUsd: DRAFT_LIMITS.usd, maxTurns: DRAFT_LIMITS.maxTurns });
    expect(await api("GET", "/api/agents")).toMatchObject({ json: [] });

    // no name and no notes: still a prompt, and a result without a price costs nothing
    sdk.script = async function* () { yield { type: "result", subtype: "success", result: "You help." }; };
    expect((await draft({ knowledge: [pdf.id] })).json).toEqual({ instructions: "You help.", costUsd: 0 });
    expect(sdk.calls[1].prompt).toContain('called "Agent"');
    expect(sdk.calls[1].prompt).not.toContain("own notes");
  });

  it("says why there's no draft", async () => {
    const none = await draft({ name: "Support", knowledge: [] });
    expect([none.status, none.json.error]).toEqual([400, "Tick at least one document to write from"]);
    expect((await draft(undefined)).status).toBe(400);
    expect(sdk.calls).toHaveLength(0);

    const { id } = (await upload("/api/knowledge", "Handbook.pdf", PDF)).json;
    sdk.script = async function* () { yield { type: "result", subtype: "error_max_turns", total_cost_usd: 0.2 }; };
    expect((await draft({ name: "S", knowledge: [id] })).json.error).toBe("Claude didn't write a description: error max turns. Try with fewer or shorter documents.");
    sdk.script = async function* () { yield { type: "result", subtype: "error_max_budget_usd" }; };
    expect((await draft({ name: "S", knowledge: [id] })).json.error).toContain("it reached its $0.50 cap");
    sdk.script = async function* () { yield { type: "result", subtype: "success", result: "   " }; };
    const empty = await draft({ name: "S", knowledge: [id] });
    expect([empty.status, empty.json.error]).toEqual([400, "Claude didn't write a description. Try with fewer or shorter documents."]);
    // Claude itself failing (not signed in, no network) isn't the person's mistake
    sdk.script = async function* () { throw new Error("Claude Code process exited with code 1"); };
    const down = await draft({ name: "S", knowledge: [id] });
    expect([down.status, down.json.error]).toEqual([502, "Claude Code process exited with code 1"]);
  });
});
