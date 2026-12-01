import { readFile, writeFile, mkdir, rename } from "fs/promises";
import { existsSync } from "fs";
import { dirname, join } from "path";
import { randomUUID } from "crypto";
import { EventEmitter } from "events";
import { HUB_HOME } from "../config/defaults.js";

export type MessageKind = "text" | "task" | "approval" | "error";
export type MessageStatus = "running" | "done" | "failed" | "stopped" | "pending" | "allowed" | "denied";

/** A file attached to a message: enough to show it and fetch it again. */
export interface Attachment { id: string; name: string; size: number }

/** One line in a chat. `from` is "you" or an agent id. */
export interface ChatMessage {
  id: string;
  at: string;
  /** The chat it's in. */
  chat: string;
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
  /** Files sent along with it. */
  attachments?: Attachment[];
}

/** A chat: #team, which is always there, or one you made. */
export interface Chat { id: string; name: string; at?: string }

/** The chat every hub has. It can be cleared, never deleted. */
export const DEFAULT_CHAT = "team";
const CHAT_DIR = join(HUB_HOME, "chat");
export const chatPath = (chat: string) => join(CHAT_DIR, `${chat}.jsonl`);
export const CHAT_PATH = chatPath(DEFAULT_CHAT);
/** The chats you made, next to their messages. */
export const CHATS_PATH = join(CHAT_DIR, "chats.json");
const KEEP = 1000;
const CHAT_ID = /^[a-z0-9][a-z0-9-]{0,39}$/;
/** Names the chat folder uses for other things. */
const RESERVED = [DEFAULT_CHAT, "chats", "files"];

/**
 * For the live stream: "message" for every new or changed message, "reset" (with the chat's id)
 * when messages were removed, and "chats" when the list of chats changed.
 */
export const chatEvents = new EventEmitter();
chatEvents.setMaxListeners(0);

/** A chat that doesn't exist was asked for. */
export class ChatError extends Error {
  constructor(message: string, readonly status = 404) {
    super(message);
  }
}

const loaded = new Map<string, ChatMessage[]>();
let writing: Promise<void> = Promise.resolve();

/** "Design review" → "design-review": the chat's id, shown after #. */
const chatSlug = (name: string) =>
  name.toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40).replace(/-+$/, "");

async function ownChats(): Promise<Chat[]> {
  let saved: unknown;
  try {
    saved = JSON.parse(await readFile(CHATS_PATH, "utf-8"));
  } catch {
    return []; // missing or unreadable: only #team
  }
  // A hand-edited file can hold anything: keep only well-formed entries
  return (Array.isArray(saved) ? saved : []).flatMap((c) => {
    const { id, name, at } = (c ?? {}) as Record<string, unknown>;
    if (typeof id !== "string" || !CHAT_ID.test(id) || RESERVED.includes(id)) return [];
    return [{ id, name: typeof name === "string" && name.trim() ? name.trim() : id, ...(typeof at === "string" ? { at } : {}) }];
  });
}

async function saveChats(chats: Chat[]): Promise<void> {
  await mkdir(CHAT_DIR, { recursive: true });
  await writeFile(CHATS_PATH, JSON.stringify(chats, null, 2) + "\n", "utf-8");
}

/** #team first, then the chats you made, oldest first. */
export async function listChats(): Promise<Chat[]> {
  return [{ id: DEFAULT_CHAT, name: DEFAULT_CHAT }, ...await ownChats()];
}

async function known(chat: string): Promise<string> {
  if (chat !== DEFAULT_CHAT && !(await ownChats()).some((c) => c.id === chat)) throw new ChatError(`There's no chat #${chat}`);
  return chat;
}

/** Start another chat next to #team. Without a name it's called chat-2, chat-3 and so on. */
export async function createChat(name = ""): Promise<Chat> {
  const chats = await ownChats();
  const taken = (id: string) => RESERVED.includes(id) || chats.some((c) => c.id === id) || existsSync(chatPath(id));
  let id = chatSlug(String(name));
  if (!id) {
    if (String(name).trim()) throw new ChatError("A chat's name needs letters or numbers", 400);
    for (let n = chats.length + 2; taken((id = `chat-${n}`)); n++);
  } else if (taken(id)) {
    throw new ChatError(`There's already a chat called #${id}`, 409);
  }
  const chat: Chat = { id, name: String(name).trim() || id, at: new Date().toISOString() };
  await saveChats([...chats, chat]);
  chatEvents.emit("chats");
  return chat;
}

async function load(chat: string): Promise<ChatMessage[]> {
  const hit = loaded.get(chat);
  if (hit) return hit;
  const path = chatPath(chat);
  const lines = existsSync(path) ? (await readFile(path, "utf-8")).split("\n") : [];
  const messages: ChatMessage[] = [];
  for (const line of lines) {
    if (!line.trim()) continue;
    try {
      messages.push({ ...JSON.parse(line), chat });
    } catch {
      // a half-written line from a crash: skip it
    }
  }
  // Nothing is running after a restart: whatever was in flight ended with the old process
  for (const m of messages) {
    if (m.status === "running") m.status = "stopped";
    if (m.status === "pending") m.status = "denied";
  }
  // Another read may have finished first: keep the list that's already in use
  const first = loaded.get(chat) ?? messages;
  loaded.set(chat, first);
  return first;
}

function persist(chat: string): Promise<void> {
  const snapshot = loaded.get(chat)!.slice(-KEEP);
  writing = writing.then(async () => {
    await mkdir(CHAT_DIR, { recursive: true });
    await writeFile(chatPath(chat), snapshot.map((m) => JSON.stringify(m)).join("\n") + "\n", "utf-8");
  });
  return writing;
}

export async function readChat(limit = 200, chat = DEFAULT_CHAT): Promise<ChatMessage[]> {
  return (await load(await known(chat))).slice(-limit);
}

/** Add a message to a chat (#team unless it says otherwise). Pass `id` only when you need to know it before the message exists. */
export async function post(m: Omit<ChatMessage, "id" | "at" | "chat"> & { id?: string; chat?: string }): Promise<ChatMessage> {
  const chat = await known(m.chat ?? DEFAULT_CHAT);
  const list = await load(chat);
  const msg: ChatMessage = { ...m, chat, id: m.id ?? randomUUID(), at: new Date().toISOString() };
  list.push(msg);
  if (list.length > KEEP) list.splice(0, list.length - KEEP);
  await persist(chat);
  // A copy: the stored message changes later and listeners must see it as it was
  chatEvents.emit("message", { ...msg });
  return msg;
}

/** Change a message, in whichever chat it is. */
export async function update(id: string, patch: Partial<ChatMessage>): Promise<ChatMessage | undefined> {
  for (const chat of (await listChats()).map((c) => c.id)) {
    const msg = (await load(chat)).find((m) => m.id === id);
    if (!msg) continue;
    Object.assign(msg, patch, { chat });
    await persist(chat);
    chatEvents.emit("message", { ...msg });
    return msg;
  }
  return undefined;
}

/** Remove every message that matches, in every chat, for good. Live views reload. Returns how many went. */
export async function removeMessages(match: (m: ChatMessage) => boolean): Promise<number> {
  let removed = 0;
  for (const chat of (await listChats()).map((c) => c.id)) {
    const list = await load(chat);
    const keep = list.filter((m) => !match(m));
    if (keep.length === list.length) continue;
    removed += list.length - keep.length;
    loaded.set(chat, keep);
    await persist(chat);
    chatEvents.emit("reset", chat);
  }
  return removed;
}

/** How many tasks are running and how many requests wait for an answer, per chat. */
export async function chatActivity(): Promise<(Chat & { running: number; waiting: number })[]> {
  return Promise.all((await listChats()).map(async (c) => {
    const list = await load(c.id);
    return {
      ...c,
      running: list.filter((m) => m.kind === "task" && m.status === "running").length,
      waiting: list.filter((m) => m.kind === "approval" && m.status === "pending").length,
    };
  }));
}

/** Put a chat's messages aside as chat/<id>-<time>.jsonl, never shown again, and start it empty. */
async function archive(chat: string): Promise<void> {
  await load(chat);
  await writing;
  if (existsSync(chatPath(chat))) {
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    await rename(chatPath(chat), join(CHAT_DIR, `${chat}-${stamp}.jsonl`));
  }
  loaded.set(chat, []);
}

/** Empty a chat. Its old messages stay on disk as chat/<id>-<time>.jsonl, never shown again. */
export async function clearChat(chat = DEFAULT_CHAT): Promise<void> {
  await archive(await known(chat));
  chatEvents.emit("reset", chat);
}

/** Take a chat you made off the list. Its messages stay on disk like a cleared chat's. #team can't go. */
export async function deleteChat(chat: string): Promise<void> {
  if (chat === DEFAULT_CHAT) throw new ChatError("#team is always there. Clear it instead.", 400);
  await archive(await known(chat));
  loaded.delete(chat);
  await saveChats((await ownChats()).filter((c) => c.id !== chat));
  chatEvents.emit("chats");
}

/** Tests only: forget the cached messages so the next read loads the files again. */
export function forgetChat(): void {
  loaded.clear();
}
