import { readFile, writeFile, mkdir } from "fs/promises";
import { existsSync } from "fs";
import { join } from "path";
import { HUB_HOME } from "../config/defaults.js";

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
  /** Claude session it resumes, so it remembers the channel. */
  sessionId?: string;
  /** Tokens and cost of its tasks so far, and how full its memory (context) was after the last one. */
  usage?: Usage;
}

export interface Usage {
  tasks: number;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
  /** Tokens in the conversation it carries into its next task; 0 after Forget. */
  context: number;
}

export type NewAgent = Partial<Omit<Agent, "id" | "sessionId" | "usage">> & { name: string };

export const AGENTS_PATH = join(HUB_HOME, "agents.json");
export const workspaceDir = (id: string) => join(HUB_HOME, "workspaces", id);

export async function loadAgents(): Promise<Agent[]> {
  if (!existsSync(AGENTS_PATH)) return [];
  const parsed = JSON.parse(await readFile(AGENTS_PATH, "utf-8"));
  return Array.isArray(parsed) ? parsed : [];
}

export async function saveAgents(agents: Agent[]): Promise<void> {
  await mkdir(HUB_HOME, { recursive: true });
  await writeFile(AGENTS_PATH, JSON.stringify(agents, null, 2) + "\n", "utf-8");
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
  };
  await saveAgents([...agents, agent]);
  return agent;
}

export async function updateAgent(id: string, patch: Partial<Agent> & { resetMemory?: boolean }): Promise<Agent> {
  const agents = await loadAgents();
  const agent = agents.find((a) => a.id === id);
  if (!agent) throw new Error(`No agent @${id}`);
  if (patch.name !== undefined) agent.name = String(patch.name).trim() || agent.name;
  if (patch.instructions !== undefined) agent.instructions = String(patch.instructions).trim();
  if (patch.servers !== undefined) agent.servers = strings(patch.servers);
  if (patch.cwd !== undefined) agent.cwd = String(patch.cwd).trim() || workspaceDir(id);
  if (patch.allowedTools !== undefined) agent.allowedTools = strings(patch.allowedTools);
  if (patch.canDelegate !== undefined) agent.canDelegate = patch.canDelegate === true;
  if (patch.sessionId !== undefined) agent.sessionId = patch.sessionId || undefined;
  if (patch.resetMemory) {
    delete agent.sessionId;
    if (agent.usage) agent.usage.context = 0;
  }
  await saveAgents(agents);
  return agent;
}

/** Add one task's tokens and cost to the agent's totals. */
export async function recordUsage(id: string, task: { inputTokens: number; outputTokens: number; costUsd: number; context: number }): Promise<void> {
  const agents = await loadAgents();
  const agent = agents.find((a) => a.id === id);
  if (!agent) return;
  const u = agent.usage ?? { tasks: 0, inputTokens: 0, outputTokens: 0, costUsd: 0, context: 0 };
  agent.usage = {
    tasks: u.tasks + 1,
    inputTokens: u.inputTokens + task.inputTokens,
    outputTokens: u.outputTokens + task.outputTokens,
    costUsd: Math.round((u.costUsd + task.costUsd) * 1e6) / 1e6,
    context: task.context || u.context,
  };
  await saveAgents(agents);
}

export async function deleteAgent(id: string): Promise<boolean> {
  const agents = await loadAgents();
  const rest = agents.filter((a) => a.id !== id);
  if (rest.length === agents.length) return false;
  await saveAgents(rest);
  return true;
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
