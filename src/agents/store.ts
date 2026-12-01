import { readFile } from "fs/promises";
import { existsSync } from "fs";
import { join } from "path";
import { HUB_HOME } from "../config/defaults.js";
import { writeFilePrivate } from "../fs/private.js";
import { DEFAULT_CHAT } from "./chat.js";

/** A dedicated agent: Claude with its own instructions, folder and a chosen set of hub servers. */
export interface Agent {
  id: string;
  name: string;
  instructions: string;
  /** Hub server ids this agent may use (from mcp-hub.json). */
  servers: string[];
  /** Folder the agent works in. */
  cwd: string;
  /** Tools you said "Always allow" for; everything else asks first. */
  allowedTools: string[];
  /** Whether it may hand tasks to other agents. */
  canDelegate: boolean;
  /** Knowledge base documents (their ids) it may read. */
  knowledge?: string[];
  /** Claude session it resumes in #team, so it remembers the chat. */
  sessionId?: string;
  /** The folder that session ran in: Claude only finds a session again from the same folder. */
  sessionDir?: string;
  /** The session's running cost as last reported; a resumed session's total includes earlier tasks. */
  sessionCostUsd?: number;
  /** The same three for every other chat, by chat id: it remembers each chat on its own. */
  sessions?: Record<string, Session>;
  /** In a git repo, work in its own worktree on branch meshora/<id> (default), never in your checkout. */
  ownBranch?: boolean;
  /** Spending caps in USD; LIMITS has the defaults. */
  budget?: Budget;
  /** Tokens and cost of its tasks so far, and how full its memory (context) was after the last one. */
  usage?: Usage;
}

/** A Claude session: its id, the folder it ran in and what it has cost so far. */
export interface Session { id?: string; dir?: string; costUsd?: number }

/** The session an agent resumes in a chat. #team's is in the agent's own fields, where it has always been. */
export const sessionOf = (a: Agent, chat: string): Session =>
  chat === DEFAULT_CHAT ? { id: a.sessionId, dir: a.sessionDir, costUsd: a.sessionCostUsd } : a.sessions?.[chat] ?? {};

export interface Budget {
  /** A task stops when it has cost this much. */
  taskUsd?: number;
  /** No new task starts once the agent has spent this much today. */
  dayUsd?: number;
}

export interface Usage {
  tasks: number;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
  /** Tokens in the conversation it carries into its next task; 0 after Forget. */
  context: number;
  /** Today's spend (local date, YYYY-MM-DD), for the daily cap. */
  day?: string;
  dayCostUsd?: number;
}

export type NewAgent = Partial<Omit<Agent, "id" | "sessionId" | "sessionDir" | "sessionCostUsd" | "sessions" | "usage">> & { name: string };

/** Today as YYYY-MM-DD in local time. */
export const today = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

/** What it has spent today. */
export const spentToday = (a: Agent, day = today()) => (a.usage?.day === day ? a.usage.dayCostUsd ?? 0 : 0);

/** A positive number of dollars, or undefined (use the default). Zero or less, or not a number, is ignored. */
const dollars = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v > 0 ? Math.round(v * 100) / 100 : undefined);
function budgetOf(v: unknown): Budget | undefined {
  if (!v || typeof v !== "object") return undefined;
  const b = { taskUsd: dollars((v as Budget).taskUsd), dayUsd: dollars((v as Budget).dayUsd) };
  return b.taskUsd === undefined && b.dayUsd === undefined ? undefined : b;
}

export const AGENTS_PATH = join(HUB_HOME, "agents.json");
export const workspaceDir = (id: string) => join(HUB_HOME, "workspaces", id);

export async function loadAgents(): Promise<Agent[]> {
  if (!existsSync(AGENTS_PATH)) return [];
  const parsed = JSON.parse(await readFile(AGENTS_PATH, "utf-8"));
  return Array.isArray(parsed) ? parsed : [];
}

export async function saveAgents(agents: Agent[]): Promise<void> {
  // Written next to the file and moved over it, so a read never finds half a file
  await writeFilePrivate(AGENTS_PATH, JSON.stringify(agents, null, 2) + "\n");
}

/**
 * Changes to agents.json take turns. Each one reads the whole file, changes one agent and
 * writes it all back, so two at once (two agents ending a task in the same instant) would
 * lose one: a chat's saved session, or a cost the daily cap counts on.
 */
let turn: Promise<unknown> = Promise.resolve();
function inTurn<T>(change: () => Promise<T>): Promise<T> {
  const mine = turn.then(change);
  // A change that fails (no such agent, a name that's taken) mustn't hold up the next one
  turn = mine.catch(() => undefined);
  return mine;
}

export async function getAgent(id: string): Promise<Agent | undefined> {
  return (await loadAgents()).find((a) => a.id === id.toLowerCase());
}

/** "Code Reviewer" → "code-reviewer": what you type after @ to reach it. */
export function slug(name: string): string {
  return name.toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);
}

const strings = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);

export async function createAgent(input: NewAgent): Promise<Agent> {
  const name = String(input.name ?? "").trim();
  const id = slug(name);
  if (!id) throw new Error("An agent needs a name with letters or numbers");
  if (id === "you") throw new Error('"you" is reserved for the person in the chat');
  return inTurn(async () => {
    const agents = await loadAgents();
    if (agents.some((a) => a.id === id)) throw new Error(`There's already an agent called @${id}`);
    const agent: Agent = {
      id,
      name,
      instructions: String(input.instructions ?? "").trim(),
      servers: strings(input.servers),
      cwd: String(input.cwd ?? "").trim() || workspaceDir(id),
      allowedTools: strings(input.allowedTools),
      canDelegate: input.canDelegate === true,
      ownBranch: input.ownBranch !== false,
      ...(budgetOf(input.budget) ? { budget: budgetOf(input.budget) } : {}),
      ...(strings(input.knowledge).length ? { knowledge: strings(input.knowledge) } : {}),
    };
    await saveAgents([...agents, agent]);
    return agent;
  });
}

/**
 * Change an agent. `session` saves the Claude session of one chat; `resetMemory` forgets
 * every chat (true) or one (its id).
 */
export async function updateAgent(id: string, patch: Partial<Agent> & { resetMemory?: boolean | string; session?: Session & { chat: string } }): Promise<Agent> {
  return inTurn(async () => {
    const agents = await loadAgents();
    const agent = agents.find((a) => a.id === id);
    if (!agent) throw new Error(`No agent @${id}`);
    if (patch.name !== undefined) agent.name = String(patch.name).trim() || agent.name;
    if (patch.instructions !== undefined) agent.instructions = String(patch.instructions).trim();
    if (patch.servers !== undefined) agent.servers = strings(patch.servers);
    if (patch.cwd !== undefined) agent.cwd = String(patch.cwd).trim() || workspaceDir(id);
    if (patch.allowedTools !== undefined) agent.allowedTools = strings(patch.allowedTools);
    if (patch.canDelegate !== undefined) agent.canDelegate = patch.canDelegate === true;
    if (patch.ownBranch !== undefined) agent.ownBranch = patch.ownBranch !== false;
    if (patch.budget !== undefined) {
      const b = budgetOf(patch.budget);
      if (b) agent.budget = b;
      else delete agent.budget;
    }
    if (patch.knowledge !== undefined) {
      if (strings(patch.knowledge).length) agent.knowledge = strings(patch.knowledge);
      else delete agent.knowledge;
    }
    // One chat's session: #team's goes in the agent's own fields, any other chat's under its id
    if (patch.session) {
      const { chat, id: session, dir, costUsd } = patch.session;
      if (chat === DEFAULT_CHAT) {
        patch = { ...patch, sessionId: session, sessionDir: dir, sessionCostUsd: costUsd };
      } else {
        const was = agent.sessions?.[chat] ?? {};
        const cost = costUsd ?? was.costUsd;
        agent.sessions = { ...agent.sessions, [chat]: { id: session ?? was.id, dir: dir ?? was.dir, ...(cost !== undefined ? { costUsd: cost } : {}) } };
      }
    }
    if (patch.sessionId !== undefined) agent.sessionId = patch.sessionId || undefined;
    if (patch.sessionDir !== undefined) agent.sessionDir = patch.sessionDir || undefined;
    if (typeof patch.sessionCostUsd === "number") agent.sessionCostUsd = patch.sessionCostUsd;
    const forget = patch.resetMemory;
    if (forget === true || forget === DEFAULT_CHAT) {
      delete agent.sessionId;
      delete agent.sessionDir;
      delete agent.sessionCostUsd;
    }
    if (forget === true) delete agent.sessions;
    else if (forget && agent.sessions) delete agent.sessions[forget];
    if (forget && agent.usage) agent.usage.context = 0;
    await saveAgents(agents);
    return agent;
  });
}

/** Add one task's tokens and cost to the agent's totals. */
export async function recordUsage(id: string, task: { inputTokens: number; outputTokens: number; costUsd: number; context: number }): Promise<void> {
  return inTurn(async () => {
    const agents = await loadAgents();
    const agent = agents.find((a) => a.id === id);
    if (!agent) return;
    const u = agent.usage ?? { tasks: 0, inputTokens: 0, outputTokens: 0, costUsd: 0, context: 0 };
    const day = today();
    const round = (n: number) => Math.round(n * 1e6) / 1e6;
    agent.usage = {
      tasks: u.tasks + 1,
      inputTokens: u.inputTokens + task.inputTokens,
      outputTokens: u.outputTokens + task.outputTokens,
      costUsd: round(u.costUsd + task.costUsd),
      context: task.context || u.context,
      day,
      dayCostUsd: round(spentToday(agent, day) + task.costUsd),
    };
    await saveAgents(agents);
  });
}

export async function deleteAgent(id: string): Promise<boolean> {
  return inTurn(async () => {
    const agents = await loadAgents();
    const rest = agents.filter((a) => a.id !== id);
    if (rest.length === agents.length) return false;
    await saveAgents(rest);
    return true;
  });
}

/** Agents @mentioned in a message, each once, in the order they appear. */
export function mentions(text: string, agents: Agent[]): Agent[] {
  const found: Agent[] = [];
  for (const m of text.matchAll(/@([a-z0-9][a-z0-9-]*)/gi)) {
    const a = agents.find((x) => x.id === m[1].toLowerCase());
    if (a && !found.includes(a)) found.push(a);
  }
  return found;
}
