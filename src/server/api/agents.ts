import { Router } from "express";
import { route } from "../route.js";
import { createAgent, deleteAgent, loadAgents, mentions, spentToday, updateAgent } from "../../agents/store.js";
import { chatEvents, newChat, post, readChat, removeMessages, type ChatMessage } from "../../agents/chat.js";
import { decide, type Decision } from "../../agents/approvals.js";
import { LIMITS, budgetFor, isRunning, runTask, stopAgent, stopAndWait, stopTask } from "../../agents/runner.js";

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
    const { sessionDir: _d, sessionCostUsd: _c, usage: _u, ...patch } = req.body ?? {};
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

// POST /api/agents/:id/forget — stop it, wipe its memory and delete its part of #team:
// everything it posted, and your messages that mention only it.
agentsRouter.post("/:id/forget", route(async (req, res) => {
  const agents = await loadAgents();
  const agent = agents.find((a) => a.id === req.params.id);
  if (!agent) return res.status(404).json({ error: `No agent @${req.params.id}` });
  await stopAndWait(agent.id);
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

// POST /api/chat/new — stop every task, start an empty #team and wipe every agent's memory
chatRouter.post("/new", route(async (_req, res) => {
  await stopAndWait();
  await newChat();
  for (const a of await loadAgents()) {
    if (a.sessionId) await updateAgent(a.id, { resetMemory: true });
  }
  res.json({ ok: true });
}));

// GET /api/chat?limit=200 — the latest messages in #team
chatRouter.get("/", route(async (req, res) => {
  const limit = Number(req.query.limit);
  res.json(await readChat(Number.isInteger(limit) && limit > 0 && limit <= 1000 ? limit : 200));
}));

// POST /api/chat { text } — your message; every @agent in it starts a task
chatRouter.post("/", route(async (req, res) => {
  const text = String(req.body?.text ?? "").trim();
  if (!text) return res.status(400).json({ error: "Write something first" });
  const author = (res.locals.user as { username?: string } | undefined)?.username;
  const message = await post({ kind: "text", from: "you", text, ...(author ? { author } : {}) });
  const started = mentions(text, await loadAgents()).map((a) => a.id);
  for (const id of started) {
    // Runs in the background; its progress arrives on the stream
    void runTask(id, text).catch(() => undefined);
  }
  res.status(201).json({ message, started });
}));

// GET /api/chat/stream — every new or changed message, as server-sent events
chatRouter.get("/stream", (req, res) => {
  res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache", Connection: "keep-alive" });
  res.write(": connected\n\n");
  const send = (m: ChatMessage) => res.write(`data: ${JSON.stringify(m)}\n\n`);
  const reset = () => res.write("event: reset\ndata: {}\n\n");
  chatEvents.on("message", send);
  chatEvents.on("reset", reset);
  req.on("close", () => {
    chatEvents.off("message", send);
    chatEvents.off("reset", reset);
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
