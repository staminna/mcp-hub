import { Router, type Request, type Response } from "express";
import { route } from "../route.js";
import { fileBody, uploaded, NOT_AN_UPLOAD } from "../upload.js";
import { createAgent, deleteAgent, loadAgents, mentions, spentToday, updateAgent } from "../../agents/store.js";
import { ChatError, DEFAULT_CHAT, chatActivity, chatEvents, clearChat, createChat, deleteChat, post, readChat, removeMessages, type ChatMessage } from "../../agents/chat.js";
import { decide, type Decision } from "../../agents/approvals.js";
import { LIMITS, budgetFor, isRunning, runTask, stopAgent, stopAndWait, stopTask } from "../../agents/runner.js";
import { ATTACHMENTS, CHAT_FILES_DIR, KNOWLEDGE_DIR, UploadError, filePath, getFile, saveFile, type StoredFile } from "../../agents/files.js";
import { DraftError, draftRole } from "../../agents/draft.js";

/** A refusal the person can act on (no such chat, a file that can't be taken) keeps its own status code. */
const answer = (fn: (req: Request, res: Response) => Promise<unknown>) => route(async (req, res) => {
  try {
    await fn(req, res);
  } catch (err) {
    if (!(err instanceof ChatError) && !(err instanceof UploadError)) throw err;
    res.status(err.status).json({ error: err.message });
  }
});

const strings = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
/** The stored files behind a list of ids, leaving out any that are gone. */
const filesOf = async (dir: string, ids: unknown) =>
  (await Promise.all(strings(ids).map((id) => getFile(dir, id)))).filter((f): f is StoredFile => Boolean(f));

/** Agents go out as stored: server ids only, never .env values or resolved secrets. */
export const agentsRouter = Router();

agentsRouter.get("/", route(async (_req, res) => {
  const agents = await loadAgents();
  // caps: the ones in force (its own or the defaults); spentToday: for the daily cap
  res.json(agents.map((a) => ({ ...a, running: isRunning(a.id), caps: budgetFor(a), spentToday: spentToday(a) })));
}));

// The default caps and limits, for the New agent form
agentsRouter.get("/limits", (_req, res) => {
  res.json(LIMITS);
});

// POST /api/agents/draft { name, instructions, knowledge } — Claude writes "What it does" from
// the ticked knowledge base documents. Nothing is saved; the page shows it for editing.
agentsRouter.post("/draft", route(async (req, res) => {
  const { name, instructions, knowledge } = req.body ?? {};
  try {
    res.json(await draftRole(String(name ?? ""), String(instructions ?? ""), await filesOf(KNOWLEDGE_DIR, knowledge)));
  } catch (err) {
    res.status(err instanceof DraftError ? 400 : 502).json({ error: (err as Error).message });
  }
}));

agentsRouter.post("/", route(async (req, res) => {
  try {
    res.status(201).json(await createAgent(req.body ?? {}));
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
}));

agentsRouter.put("/:id", route(async (req, res) => {
  try {
    // Session bookkeeping and usage belong to the runner, not to the page
    const { sessionDir: _d, sessionCostUsd: _c, sessions: _s, session: _one, usage: _u, ...patch } = req.body ?? {};
    res.json(await updateAgent(req.params.id, patch));
  } catch (err) {
    res.status(404).json({ error: (err as Error).message });
  }
}));

agentsRouter.delete("/:id", route(async (req, res) => {
  stopAgent(req.params.id);
  if (!(await deleteAgent(req.params.id))) return res.status(404).json({ error: `No agent @${req.params.id}` });
  res.status(204).end();
}));

// POST /api/agents/:id/forget — stop it, wipe its memory and delete its part of every chat:
// everything it posted, and your messages that mention only it.
agentsRouter.post("/:id/forget", route(async (req, res) => {
  const agents = await loadAgents();
  const agent = agents.find((a) => a.id === req.params.id);
  if (!agent) return res.status(404).json({ error: `No agent @${req.params.id}` });
  await stopAndWait({ agent: agent.id });
  await updateAgent(agent.id, { resetMemory: true });
  const removed = await removeMessages((m) => {
    if (m.from === agent.id) return true;
    if (m.from !== "you") return false;
    const named = mentions(m.text, agents);
    return named.length === 1 && named[0].id === agent.id;
  });
  res.json({ removed });
}));

export const chatRouter = Router();

// GET /api/chat/list — #team and the chats you made, with what's running and waiting in each
chatRouter.get("/list", route(async (_req, res) => {
  res.json(await chatActivity());
}));

// POST /api/chat/list { name } — another chat next to #team
chatRouter.post("/list", answer(async (req, res) => {
  res.status(201).json({ ...await createChat(typeof req.body?.name === "string" ? req.body.name : ""), running: 0, waiting: 0 });
}));

/** Stop what's running in a chat, then make every agent forget it. */
async function forgetEverywhere(chat: string, remove: (chat: string) => Promise<void>): Promise<void> {
  await stopAndWait({ chat });
  await remove(chat);
  for (const a of await loadAgents()) await updateAgent(a.id, { resetMemory: chat });
}

// DELETE /api/chat/list/:id — take a chat you made off the list; agents forget it
chatRouter.delete("/list/:id", answer(async (req, res) => {
  await forgetEverywhere(req.params.id, deleteChat);
  res.status(204).end();
}));

// POST /api/chat/clear { chat } — stop its tasks, empty it and wipe what agents remember of it
chatRouter.post("/clear", answer(async (req, res) => {
  await forgetEverywhere(typeof req.body?.chat === "string" ? req.body.chat : DEFAULT_CHAT, clearChat);
  res.json({ ok: true });
}));

// POST /api/chat/files?name=notes.pdf — a file to attach to your next message (the body is the file)
chatRouter.post("/files", ...fileBody, answer(async (req, res) => {
  const file = uploaded(req);
  if (!file) return res.status(400).json({ error: NOT_AN_UPLOAD });
  const { id, name, size } = await saveFile(CHAT_FILES_DIR, file.name, file.bytes, ATTACHMENTS);
  res.status(201).json({ id, name, size });
}));

// GET /api/chat/files/:id — an attachment as it was sent, always as a download
chatRouter.get("/files/:id", route(async (req, res) => {
  const file = await getFile(CHAT_FILES_DIR, req.params.id);
  if (!file) return res.status(404).json({ error: "That attachment isn't there any more" });
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.download(filePath(CHAT_FILES_DIR, file), file.name);
}));

/** A message may carry this many files. */
const MAX_ATTACHMENTS = 10;

// GET /api/chat?chat=team&limit=200 — the latest messages in a chat
chatRouter.get("/", answer(async (req, res) => {
  const limit = Number(req.query.limit);
  const chat = typeof req.query.chat === "string" ? req.query.chat : DEFAULT_CHAT;
  res.json(await readChat(Number.isInteger(limit) && limit > 0 && limit <= 1000 ? limit : 200, chat));
}));

// POST /api/chat { text, chat, files } — your message; every @agent in it starts a task there.
// `files` are ids from POST /api/chat/files.
chatRouter.post("/", answer(async (req, res) => {
  const text = String(req.body?.text ?? "").trim();
  const chat = typeof req.body?.chat === "string" ? req.body.chat : DEFAULT_CHAT;
  const asked = strings(req.body?.files);
  const files = await filesOf(CHAT_FILES_DIR, asked);
  if (files.length < asked.length) return res.status(400).json({ error: "An attachment isn't there any more. Attach it again." });
  if (files.length > MAX_ATTACHMENTS) return res.status(400).json({ error: `A message can carry ${MAX_ATTACHMENTS} files at most` });
  if (!text && files.length === 0) return res.status(400).json({ error: "Write something first" });
  const author = (res.locals.user as { username?: string } | undefined)?.username;
  const attachments = files.map(({ id, name, size }) => ({ id, name, size }));
  const message = await post({ chat, kind: "text", from: "you", text, ...(author ? { author } : {}), ...(attachments.length ? { attachments } : {}) });
  const started = mentions(text, await loadAgents()).map((a) => a.id);
  for (const id of started) {
    // Runs in the background; its progress arrives on the stream
    void runTask(id, text, { chat, files }).catch(() => undefined);
  }
  res.status(201).json({ message, started });
}));

// GET /api/chat/stream — every new or changed message of every chat, as server-sent events
chatRouter.get("/stream", (req, res) => {
  res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache", Connection: "keep-alive" });
  res.write(": connected\n\n");
  const send = (m: ChatMessage) => res.write(`data: ${JSON.stringify(m)}\n\n`);
  const reset = (chat: string) => res.write(`event: reset\ndata: ${JSON.stringify({ chat })}\n\n`);
  const chats = () => res.write("event: chats\ndata: {}\n\n");
  chatEvents.on("message", send);
  chatEvents.on("reset", reset);
  chatEvents.on("chats", chats);
  req.on("close", () => {
    chatEvents.off("message", send);
    chatEvents.off("reset", reset);
    chatEvents.off("chats", chats);
  });
});

const DECISIONS: Decision[] = ["allow", "deny", "always"];

// POST /api/chat/approvals/:id { decision: "allow" | "deny" | "always" }
chatRouter.post("/approvals/:id", route(async (req, res) => {
  const decision = req.body?.decision as Decision;
  if (!DECISIONS.includes(decision)) return res.status(400).json({ error: "decision must be allow, deny or always" });
  if (!(await decide(req.params.id, decision, (res.locals.user as { username?: string } | undefined)?.username))) return res.status(409).json({ error: "That request isn't waiting any more" });
  res.json({ ok: true });
}));

// POST /api/chat/tasks/:id/stop
chatRouter.post("/tasks/:id/stop", route(async (req, res) => {
  if (!stopTask(req.params.id)) return res.status(409).json({ error: "That task isn't running" });
  res.json({ ok: true });
}));
