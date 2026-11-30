import { readFile, writeFile, mkdir, rename } from "fs/promises";
import { existsSync } from "fs";
import { dirname, join } from "path";
import { randomUUID } from "crypto";
import { EventEmitter } from "events";
import { HUB_HOME } from "../config/defaults.js";

export type MessageKind = "text" | "task" | "approval" | "error";
export type MessageStatus = "running" | "done" | "failed" | "stopped" | "pending" | "allowed" | "denied";

/** One line in the #team channel. `from` is "you" or an agent id. */
export interface ChatMessage {
  id: string;
  at: string;
  from: string;
  kind: MessageKind;
  text: string;
  /** The task this belongs to (a task message's own id). */
  taskId?: string;
  /** Who started the task: "you" or the delegating agent. */
  by?: string;
  /** Approval: the tool and a short preview of its input. */
  tool?: string;
  input?: string;
  status?: MessageStatus;
  /** The logged-in person who wrote it (from "you"), or who answered an approval. */
  author?: string;
  decidedBy?: string;
}

export const CHAT_PATH = join(HUB_HOME, "chat", "team.jsonl");
const KEEP = 1000;

/** Every new or changed message ("message"), and "reset" when messages were removed, for the live stream. */
export const chatEvents = new EventEmitter();
chatEvents.setMaxListeners(0);

let messages: ChatMessage[] | null = null;
let writing: Promise<void> = Promise.resolve();

async function load(): Promise<ChatMessage[]> {
  if (messages) return messages;
  const lines = existsSync(CHAT_PATH) ? (await readFile(CHAT_PATH, "utf-8")).split("\n") : [];
  const loaded: ChatMessage[] = [];
  for (const line of lines) {
    if (!line.trim()) continue;
    try {
      loaded.push(JSON.parse(line));
    } catch {
      // a half-written line from a crash: skip it
    }
  }
  // Nothing is running after a restart: whatever was in flight ended with the old process
  for (const m of loaded) {
    if (m.status === "running") m.status = "stopped";
    if (m.status === "pending") m.status = "denied";
  }
  messages = loaded;
  return messages;
}

function persist(): Promise<void> {
  const snapshot = messages!.slice(-KEEP);
  writing = writing.then(async () => {
    await mkdir(dirname(CHAT_PATH), { recursive: true });
    await writeFile(CHAT_PATH, snapshot.map((m) => JSON.stringify(m)).join("\n") + "\n", "utf-8");
  });
  return writing;
}

export async function readChat(limit = 200): Promise<ChatMessage[]> {
  return (await load()).slice(-limit);
}

/** Add a message. Pass `id` only when you need to know it before the message exists. */
export async function post(m: Omit<ChatMessage, "id" | "at"> & { id?: string }): Promise<ChatMessage> {
  const list = await load();
  const msg: ChatMessage = { ...m, id: m.id ?? randomUUID(), at: new Date().toISOString() };
  list.push(msg);
  if (list.length > KEEP) list.splice(0, list.length - KEEP);
  await persist();
  // A copy: the stored message changes later and listeners must see it as it was
  chatEvents.emit("message", { ...msg });
  return msg;
}

export async function update(id: string, patch: Partial<ChatMessage>): Promise<ChatMessage | undefined> {
  const msg = (await load()).find((m) => m.id === id);
  if (!msg) return undefined;
  Object.assign(msg, patch);
  await persist();
  chatEvents.emit("message", { ...msg });
  return msg;
}

/** Remove every message that matches, for good. Live views reload. Returns how many went. */
export async function removeMessages(match: (m: ChatMessage) => boolean): Promise<number> {
  const list = await load();
  const keep = list.filter((m) => !match(m));
  const removed = list.length - keep.length;
  if (removed > 0) {
    messages = keep;
    await persist();
    chatEvents.emit("reset");
  }
  return removed;
}

/** Start an empty #team. The old one stays on disk as chat/team-<time>.jsonl, never shown again. */
export async function newChat(): Promise<void> {
  await load();
  await writing;
  if (existsSync(CHAT_PATH)) {
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    await rename(CHAT_PATH, join(dirname(CHAT_PATH), `team-${stamp}.jsonl`));
  }
  messages = [];
  chatEvents.emit("reset");
}

/** Tests only: forget the cached messages so the next read loads the file again. */
export function forgetChat(): void {
  messages = null;
}
