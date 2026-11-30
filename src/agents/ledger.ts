import { appendFile, mkdir, readFile } from "fs/promises";
import { existsSync } from "fs";
import { basename, dirname, join } from "path";
import { HUB_HOME } from "../config/defaults.js";
import { tilde } from "../fs/paths.js";

/** One line per finished task: what it cost, which agent, which project. Gitignored. */
export const LEDGER_PATH = join(HUB_HOME, "usage", "tasks.jsonl");

export interface TaskCost {
  at: string;
  agent: string;
  /** The agent's folder (its project), not its worktree. */
  project: string;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
}

let writing: Promise<void> = Promise.resolve();

export function recordTask(entry: TaskCost): Promise<void> {
  writing = writing.then(async () => {
    await mkdir(dirname(LEDGER_PATH), { recursive: true });
    await appendFile(LEDGER_PATH, JSON.stringify(entry) + "\n", "utf-8");
  });
  return writing;
}

export async function readLedger(): Promise<TaskCost[]> {
  await writing;
  if (!existsSync(LEDGER_PATH)) return [];
  const out: TaskCost[] = [];
  for (const line of (await readFile(LEDGER_PATH, "utf-8")).split("\n")) {
    if (!line.trim()) continue;
    try {
      out.push(JSON.parse(line));
    } catch {
      // a half-written line: skip it
    }
  }
  return out;
}

interface Sum { tasks: number; inputTokens: number; outputTokens: number; costUsd: number }
const zero = (): Sum => ({ tasks: 0, inputTokens: 0, outputTokens: 0, costUsd: 0 });
const add = (s: Sum, e: TaskCost) => {
  s.tasks += 1;
  s.inputTokens += e.inputTokens;
  s.outputTokens += e.outputTokens;
  s.costUsd = Math.round((s.costUsd + e.costUsd) * 1e6) / 1e6;
};

export interface CostReport {
  /** The period: [from, to), ISO dates. */
  from: string;
  to: string;
  days: number;
  total: Sum;
  /** The same length of time just before, to compare with. */
  previous: Sum;
  byAgent: (Sum & { agent: string })[];
  byProject: (Sum & { project: string; name: string; shortPath: string; agents: string[] })[];
  byDay: { day: string; costUsd: number; tokens: number }[];
  /** When the first task was recorded, so a short history isn't read as "nothing spent". */
  since?: string;
}

const dayOf = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

/** Tokens and cost per agent, per project and per day over the last `days` days (today included). */
export function buildReport(entries: TaskCost[], days = 7, now = new Date()): CostReport {
  const end = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1); // start of tomorrow
  const start = new Date(end.getFullYear(), end.getMonth(), end.getDate() - days);
  const before = new Date(start.getFullYear(), start.getMonth(), start.getDate() - days);
  const total = zero();
  const previous = zero();
  const agents = new Map<string, Sum & { agent: string }>();
  const projects = new Map<string, Sum & { project: string; name: string; shortPath: string; agents: string[] }>();
  const perDay = new Map<string, { day: string; costUsd: number; tokens: number }>();
  for (let i = 0; i < days; i++) {
    const d = dayOf(new Date(start.getFullYear(), start.getMonth(), start.getDate() + i));
    perDay.set(d, { day: d, costUsd: 0, tokens: 0 });
  }
  for (const e of entries) {
    const at = new Date(e.at);
    if (at >= before && at < start) add(previous, e);
    if (at < start || at >= end) continue;
    add(total, e);
    const a = agents.get(e.agent) ?? { agent: e.agent, ...zero() };
    add(a, e);
    agents.set(e.agent, a);
    const p = projects.get(e.project) ?? { project: e.project, name: basename(e.project) || e.project, shortPath: tilde(e.project), agents: [], ...zero() };
    add(p, e);
    if (!p.agents.includes(e.agent)) p.agents.push(e.agent);
    projects.set(e.project, p);
    const d = perDay.get(dayOf(at))!;
    d.costUsd = Math.round((d.costUsd + e.costUsd) * 1e6) / 1e6;
    d.tokens += e.inputTokens + e.outputTokens;
  }
  const byCost = <T extends Sum>(list: T[]) => list.sort((x, y) => y.costUsd - x.costUsd || y.tasks - x.tasks);
  return {
    from: start.toISOString(),
    to: end.toISOString(),
    days,
    total,
    previous,
    byAgent: byCost([...agents.values()]),
    byProject: byCost([...projects.values()]),
    byDay: [...perDay.values()],
    ...(entries.length ? { since: entries.reduce((m, e) => (e.at < m ? e.at : m), entries[0].at) } : {}),
  };
}

const usd = (n: number) => `$${n.toFixed(2)}`;
const tok = (n: number) => (n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1)}M` : n >= 1000 ? `${Math.round(n / 1000)}k` : String(n));
const tokens = (s: Sum) => s.inputTokens + s.outputTokens;

/** The report as plain text with Slack's *bold*; used by Slack and the CLI. */
export function reportText(r: CostReport): string {
  const range = `${dayOf(new Date(r.from))} to ${dayOf(new Date(Date.parse(r.to) - 1))}`;
  const lines = [`*Meshora agents: last ${r.days} days* (${range})`];
  if (r.total.tasks === 0) {
    lines.push("No agent tasks in this period.");
    return lines.join("\n");
  }
  const change = r.previous.costUsd > 0 ? ` (${r.total.costUsd >= r.previous.costUsd ? "+" : "−"}${Math.round(Math.abs(r.total.costUsd / r.previous.costUsd - 1) * 100)}% on the ${r.days} days before)` : "";
  lines.push(`${usd(r.total.costUsd)} · ${tok(tokens(r.total))} tokens · ${r.total.tasks} ${r.total.tasks === 1 ? "task" : "tasks"}${change}`);
  lines.push("", "*By agent*");
  for (const a of r.byAgent) lines.push(`• @${a.agent}: ${usd(a.costUsd)}, ${tok(tokens(a))} tokens, ${a.tasks} ${a.tasks === 1 ? "task" : "tasks"}`);
  lines.push("", "*By project*");
  for (const p of r.byProject) lines.push(`• ${p.name}: ${usd(p.costUsd)}, ${tok(tokens(p))} tokens (${p.agents.map((x) => "@" + x).join(", ")})`);
  return lines.join("\n");
}
