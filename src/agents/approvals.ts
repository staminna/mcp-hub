import { randomUUID } from "crypto";
import { post, update } from "./chat.js";
import type { Agent } from "./store.js";

export type Decision = "allow" | "deny" | "always";

/** Read-only tools and the team's own bookkeeping run without asking. */
export const PRE_ALLOWED = ["Read", "Glob", "Grep", "LS", "TodoWrite", "mcp__team__list_agents", "mcp__team__delegate_task"];

/** Creating an agent always waits for a person, even if "always allow" was clicked before. */
export const ALWAYS_ASK = ["mcp__team__create_agent"];

const pending = new Map<string, (d: Decision) => void>();

/** Short, readable preview of what the tool will be called with. */
export function preview(input: unknown): string {
  const text = typeof input === "string" ? input : JSON.stringify(input, null, 2);
  return text.length > 2000 ? text.slice(0, 2000) + "\n…" : text;
}

/**
 * Ask the person in the chat whether `agent` may run `tool`: a card in the task's chat
 * (#team when none is given). Resolves when they answer, or as "deny" when the task is
 * stopped first.
 */
export async function ask(agent: Agent, taskId: string, tool: string, input: unknown, signal?: AbortSignal, chat?: string): Promise<Decision> {
  if (!ALWAYS_ASK.includes(tool) && (PRE_ALLOWED.includes(tool) || agent.allowedTools.includes(tool))) return "allow";
  if (signal?.aborted) return "deny";
  // Wait for the answer before the card exists, so even an instant click is never lost
  const id = randomUUID();
  const answer = new Promise<Decision>((resolve) => pending.set(id, resolve));
  signal?.addEventListener("abort", () => void decide(id, "deny"), { once: true });
  await post({
    id,
    chat,
    kind: "approval",
    from: agent.id,
    taskId,
    tool,
    input: preview(input),
    text: `@${agent.id} wants to use ${tool}`,
    status: "pending",
  });
  return answer;
}

/** The person's answer to an approval card. False when it isn't waiting any more. */
export async function decide(id: string, decision: Decision, by?: string): Promise<boolean> {
  const resolve = pending.get(id);
  if (!resolve) return false;
  pending.delete(id);
  await update(id, { status: decision === "deny" ? "denied" : "allowed", ...(by ? { decidedBy: by } : {}) });
  resolve(decision);
  return true;
}

export const isWaiting = (id: string) => pending.has(id);
