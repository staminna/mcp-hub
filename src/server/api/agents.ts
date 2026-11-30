import { Router } from "express";
import { route } from "../route.js";
import { createAgent, deleteAgent, loadAgents, mentions, updateAgent } from "../../agents/store.js";
import { chatEvents, post, readChat, type ChatMessage } from "../../agents/chat.js";
import { decide, type Decision } from "../../agents/approvals.js";
import { isRunning, runTask, stopAgent, stopTask } from "../../agents/runner.js";

/** Agents go out as stored: server ids only, never .env values or resolved secrets. */
export const agentsRouter = Router();

agentsRouter.get("/", route(async (_req, res) => {
  const agents = await loadAgents();
  res.json(agents.map((a) => ({ ...a, running: isRunning(a.id) })));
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
    res.json(await updateAgent(req.params.id, req.body ?? {}));
  } catch (err) {
    res.status(404).json({ error: (err as Error).message });
  }
}));

agentsRouter.delete("/:id", route(async (req, res) => {
  stopAgent(req.params.id);
  if (!(await deleteAgent(req.params.id))) return res.status(404).json({ error: `No agent @${req.params.id}` });
  res.status(204).end();
}));

export const chatRouter = Router();

// GET /api/chat?limit=200 — the latest messages in #team
chatRouter.get("/", route(async (req, res) => {
  const limit = Number(req.query.limit);
  res.json(await readChat(Number.isInteger(limit) && limit > 0 && limit <= 1000 ? limit : 200));
}));

// POST /api/chat { text } — your message; every @agent in it starts a task
chatRouter.post("/", route(async (req, res) => {
  const text = String(req.body?.text ?? "").trim();
  if (!text) return res.status(400).json({ error: "Write something first" });
  const message = await post({ kind: "text", from: "you", text });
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
  chatEvents.on("message", send);
  req.on("close", () => chatEvents.off("message", send));
});

const DECISIONS: Decision[] = ["allow", "deny", "always"];

// POST /api/chat/approvals/:id { decision: "allow" | "deny" | "always" }
chatRouter.post("/approvals/:id", route(async (req, res) => {
  const decision = req.body?.decision as Decision;
  if (!DECISIONS.includes(decision)) return res.status(400).json({ error: "decision must be allow, deny or always" });
  if (!(await decide(req.params.id, decision))) return res.status(409).json({ error: "That request isn't waiting any more" });
  res.json({ ok: true });
}));

// POST /api/chat/tasks/:id/stop
chatRouter.post("/tasks/:id/stop", route(async (req, res) => {
  if (!stopTask(req.params.id)) return res.status(409).json({ error: "That task isn't running" });
  res.json({ ok: true });
}));
