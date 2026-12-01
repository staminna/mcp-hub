import { query, createSdkMcpServer, tool, type PermissionResult } from "@anthropic-ai/claude-agent-sdk";
import { z } from "zod";
import { DEFAULT_CHAT, post, update } from "./chat.js";
import { ask } from "./approvals.js";
import { agentServers } from "./servers.js";
import { type Agent, createAgent, getAgent, loadAgents, recordUsage, sessionOf, spentToday, updateAgent } from "./store.js";
import { CHAT_FILES_DIR, KNOWLEDGE_DIR, fileLines, getFile, type StoredFile } from "./files.js";
import { workplace } from "./worktree.js";
import { recordTask } from "./ledger.js";

/**
 * Guards so nothing runs away: turns per task, how deep delegation may go, and the default
 * spending caps in USD (each agent can have its own): per task, and per agent per day.
 */
export const LIMITS = { maxTurns: 30, maxDepth: 3, taskUsd: 2, dayUsd: 10 };

export const budgetFor = (a: Agent) => ({ taskUsd: a.budget?.taskUsd ?? LIMITS.taskUsd, dayUsd: a.budget?.dayUsd ?? LIMITS.dayUsd });
const usd = (n: number) => `$${n.toFixed(2)}`;

interface Running { taskId: string; chat: string; abort: AbortController; done: Promise<void> }
const running = new Map<string, Running>();

const text = (t: string) => ({ content: [{ type: "text" as const, text: t }] });

const teamRules = (chat: string) => `
You are one agent in a team chat (#${chat}) inside Meshora. A person reads everything you write
and must approve tool calls that change things. Keep messages short and say what you did.
Use mcp__team__list_agents to see the team and mcp__team__delegate_task to hand work to the
agent best suited to it; you get their answer back. If no agent fits and a new one would help,
propose it with mcp__team__create_agent; the person decides.`;

/** The knowledge base documents an agent is given, skipping any that were removed since. */
export async function knowledgeOf(agent: Agent): Promise<StoredFile[]> {
  const docs = await Promise.all((agent.knowledge ?? []).map((id) => getFile(KNOWLEDGE_DIR, id)));
  return docs.filter((d): d is StoredFile => Boolean(d));
}

/** The in-process "team" MCP server each task gets: list, delegate, create. Its work stays in the task's chat. */
function teamServer(self: Agent, depth: number, chat: string) {
  return createSdkMcpServer({
    name: "team",
    version: "1.0.0",
    tools: [
      tool("list_agents", "List the agents in the team: id (use it to delegate), name and what they do.", {}, async () => {
        const agents = await loadAgents();
        return text(JSON.stringify(agents.map((a) => ({ id: a.id, name: a.name, instructions: a.instructions.slice(0, 300), canDelegate: a.canDelegate })), null, 2));
      }),
      tool(
        "delegate_task",
        "Hand a task to another agent and wait for its final answer.",
        { agent: z.string().describe("The agent's id, as in list_agents"), task: z.string().describe("What it should do, with all the context it needs") },
        async ({ agent, task }) => {
          if (!self.canDelegate) return text(`@${self.id} isn't allowed to delegate. Ask the person to switch it on.`);
          if (depth + 1 > LIMITS.maxDepth) return text(`Delegation is limited to ${LIMITS.maxDepth} levels. Do this part yourself.`);
          const target = await getAgent(agent.replace(/^@/, ""));
          if (!target) return text(`There's no agent "${agent}". Use list_agents.`);
          if (target.id === self.id) return text("You can't delegate to yourself.");
          return text(await runTask(target.id, task, { depth: depth + 1, by: self.id, chat }));
        },
      ),
      tool(
        "create_agent",
        "Propose a new dedicated agent. The person must approve it before it exists.",
        {
          name: z.string().describe("Short name, e.g. Researcher"),
          instructions: z.string().describe("Its role and how it should work"),
          servers: z.array(z.string()).optional().describe("Hub server ids it may use"),
        },
        async ({ name, instructions, servers }) => {
          try {
            const created = await createAgent({ name, instructions, servers: servers ?? [] });
            await post({ chat, kind: "text", from: self.id, text: `Created @${created.id}.` });
            return text(`Created @${created.id}. You can delegate to it now.`);
          } catch (err) {
            return text((err as Error).message);
          }
        },
      ),
    ],
  });
}

export interface TaskOptions {
  depth?: number;
  by?: string;
  /** The chat the task was given in; everything it posts goes there. */
  chat?: string;
  /** Files attached to the message that started it. */
  files?: StoredFile[];
}

/**
 * Run one task for an agent: posts a task card, streams what it says into the chat, asks the
 * person before tools, and returns its final answer (also for a delegating agent).
 */
export async function runTask(agentId: string, prompt: string, { depth = 0, by = "you", chat = DEFAULT_CHAT, files = [] }: TaskOptions = {}): Promise<string> {
  const agent = await getAgent(agentId);
  if (!agent) return `There's no agent @${agentId}.`;
  if (running.has(agent.id)) {
    await post({ chat, kind: "error", from: agent.id, text: `@${agent.id} is busy with another task. Try again when it's done.` });
    return `@${agent.id} is busy with another task.`;
  }
  const budget = budgetFor(agent);
  if (spentToday(agent) >= budget.dayUsd) {
    const why = `@${agent.id} has spent ${usd(spentToday(agent))} today; its daily cap is ${usd(budget.dayUsd)}. Raise the cap on its card, or try tomorrow.`;
    await post({ chat, kind: "error", from: agent.id, text: why });
    return why;
  }

  const task = await post({ chat, kind: "task", from: agent.id, by, text: prompt, status: "running" });
  const abort = new AbortController();
  let finished!: () => void;
  running.set(agent.id, { taskId: task.id, chat, abort, done: new Promise<void>((r) => (finished = r)) });
  // It remembers each chat on its own: one Claude session per chat
  const session = sessionOf(agent, chat);
  let answer = "";
  let status: "done" | "stopped" | "failed" = "done";
  let sessionId: string | undefined;
  let sessionDir: string | undefined;
  let sessionStartCost = 0;
  let sessionCost: number | undefined;
  const spent = { inputTokens: 0, outputTokens: 0, costUsd: 0, context: 0 };

  try {
    const { servers, skipped } = await agentServers(agent.servers);
    for (const s of skipped) {
      await post({ chat, kind: "error", from: agent.id, taskId: task.id, text: `Not using ${s.id}: it ${s.reason}.` });
    }
    const place = await workplace(agent);
    // Claude finds a session only from the folder it ran in; elsewhere it starts fresh
    const resume = session.id && (session.dir ?? agent.cwd) === place.dir ? session.id : undefined;
    const where = place.branch
      ? `\n\nYou work in your own git worktree on branch ${place.branch}, not in the person's checkout. Commit your work there with clear messages; don't switch branches or push unless asked.`
      : "";
    sessionDir = place.dir;
    // A resumed session reports its cost since it began; this task's share is the difference
    sessionStartCost = resume ? session.costUsd ?? 0 : 0;
    // Documents and attachments are read by the agent itself, so it's told where they are
    const docs = await knowledgeOf(agent);
    const knowledge = docs.length
      ? `\n\nYour knowledge base: documents the person gave you. Read the ones that bear on the task with the Read tool before you answer.\n${fileLines(KNOWLEDGE_DIR, docs)}`
      : "";
    const attached = files.length
      ? `\n\nFiles attached to this message. Read the ones you need with the Read tool.\n${fileLines(CHAT_FILES_DIR, files)}`
      : "";
    // Stopped while its worktree was being set up: don't start Claude at all
    if (abort.signal.aborted) throw new Error("stopped");

    const canUseTool = async (toolName: string, input: Record<string, unknown>, { signal }: { signal: AbortSignal }): Promise<PermissionResult> => {
      const decision = await ask(agent, task.id, toolName, input, signal, chat);
      if (decision === "always") {
        const fresh = await getAgent(agent.id);
        if (fresh && !fresh.allowedTools.includes(toolName)) {
          await updateAgent(agent.id, { allowedTools: [...fresh.allowedTools, toolName] });
        }
        agent.allowedTools.push(toolName);
      }
      return decision === "deny"
        ? { behavior: "deny", message: "The person in the chat said no to this. Don't retry it; say what you'd need instead." }
        : { behavior: "allow", updatedInput: input };
    };

    const messages = query({
      prompt: prompt + attached,
      options: {
        cwd: place.dir,
        systemPrompt: { type: "preset", preset: "claude_code", append: `${teamRules(chat)}${where}\n\nYour role (@${agent.id}, ${agent.name}):\n${agent.instructions}${knowledge}` },
        // Only what the hub gives it. settingSources: [] alone isn't enough: claude.ai
        // connectors come with the login, skills and auto-memory load by default.
        settingSources: [],
        strictMcpConfig: true,
        skills: [],
        settings: { disableClaudeAiConnectors: true, autoMemoryEnabled: false },
        mcpServers: { ...servers, team: teamServer(agent, depth, chat) },
        maxTurns: LIMITS.maxTurns,
        maxBudgetUsd: budget.taskUsd,
        abortController: abort,
        canUseTool,
        ...(resume ? { resume } : {}),
      },
    });

    for await (const m of messages) {
      if ("session_id" in m && typeof m.session_id === "string") sessionId = m.session_id;
      if (m.type === "assistant" && m.parent_tool_use_id === null) {
        const u = m.message.usage;
        // What the model read this turn = the conversation it carries forward
        if (u) spent.context = (u.input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0);
        for (const block of m.message.content) {
          if (block.type === "text" && block.text.trim()) {
            await post({ chat, kind: "text", from: agent.id, taskId: task.id, text: block.text.trim() });
          }
        }
      } else if (m.type === "result") {
        answer = m.subtype === "success" ? m.result
          : m.subtype === "error_max_budget_usd" ? `Stopped: this task reached its ${usd(budget.taskUsd)} cap. Raise it on @${agent.id}'s card if it needs more.`
          : `Stopped early (${m.subtype.replace(/_/g, " ")}).`;
        const u = m.usage;
        if (u) {
          spent.inputTokens = (u.input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0);
          spent.outputTokens = u.output_tokens ?? 0;
        }
        if (typeof m.total_cost_usd === "number") {
          sessionCost = m.total_cost_usd;
          spent.costUsd = Math.max(0, m.total_cost_usd - sessionStartCost);
        }
        if (m.subtype !== "success") await post({ chat, kind: "error", from: agent.id, taskId: task.id, text: answer });
      }
    }
    if (abort.signal.aborted) status = "stopped";
  } catch (err) {
    const stopped = abort.signal.aborted;
    status = stopped ? "stopped" : "failed";
    answer = stopped ? "Stopped by the person in the chat." : `Failed: ${(err as Error).message}`;
    if (!stopped) await post({ chat, kind: "error", from: agent.id, taskId: task.id, text: answer });
  } finally {
    try {
      // Saved before the task is shown as over and the agent is free again: whoever sees
      // "done" (the page, the next task) finds its session and what it cost already there
      if (sessionId && (sessionId !== session.id || sessionDir !== session.dir || sessionCost !== undefined)) {
        await updateAgent(agent.id, { session: { chat, id: sessionId, dir: sessionDir, ...(sessionCost !== undefined ? { costUsd: sessionCost } : {}) } }).catch(() => undefined);
      }
      if (spent.inputTokens || spent.outputTokens || spent.context || spent.costUsd) await recordUsage(agent.id, spent).catch(() => undefined);
      if (spent.inputTokens || spent.outputTokens || spent.costUsd) {
        await recordTask({ at: new Date().toISOString(), agent: agent.id, project: agent.cwd, inputTokens: spent.inputTokens, outputTokens: spent.outputTokens, costUsd: spent.costUsd }).catch(() => undefined);
      }
      await update(task.id, { status });
    } finally {
      running.delete(agent.id);
      finished();
    }
  }
  return answer || "(no answer)";
}

/** Stop a running task by its task id. False when nothing with that id is running. */
export function stopTask(taskId: string): boolean {
  for (const r of running.values()) {
    if (r.taskId === taskId) {
      r.abort.abort();
      return true;
    }
  }
  return false;
}

export function stopAgent(agentId: string): boolean {
  const r = running.get(agentId);
  if (r) r.abort.abort();
  return Boolean(r);
}

/**
 * Stop one agent's task, the tasks in one chat, or every task, and wait until each has
 * wrapped up (it saves its session on the way out, so memory can only be reset after this).
 * Gives up after `ms`.
 */
export async function stopAndWait(only: { agent?: string; chat?: string } = {}, ms = 5000): Promise<void> {
  const targets = [...running.entries()]
    .filter(([id, r]) => (only.agent === undefined || id === only.agent) && (only.chat === undefined || r.chat === only.chat))
    .map(([, r]) => r);
  for (const r of targets) r.abort.abort();
  await Promise.race([Promise.all(targets.map((r) => r.done)), new Promise((r) => setTimeout(r, ms))]);
}

export const isRunning = (agentId: string) => running.has(agentId);
