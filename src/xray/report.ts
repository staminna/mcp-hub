import { loadConfig, slugify } from "../config/store.js";
import { loadEnvFile } from "../secrets/env-file.js";
import { resolveServer } from "../secrets/manager.js";
import { computeDiff } from "../sync/diff.js";
import { getServersForTarget } from "../sync/engine.js";
import { sameServer } from "../targets/base.js";
import { getAllAdapters, isTargetEnabled } from "../targets/registry.js";
import { type McpServer, type XrayCost, type XrayEditor, type XrayReport, type XrayServer } from "../types.js";
import { measureCost } from "./cost.js";
import { findRisks, tilde } from "./risks.js";
import { readUsage } from "./usage.js";

/**
 * The X-ray looks at the machine, not at the hub: it reads every editor's config file,
 * so it works for someone who has never made an mcp-hub.json. It only reads.
 */
async function machine() {
  const config = await loadConfig();
  const servers = new Map<string, XrayServer>();
  /** How to start each server, for measuring it: as the first editor that has it does. */
  const definitions = new Map<string, McpServer>();
  const editors: XrayEditor[] = [];

  for (const adapter of getAllAdapters()) {
    if (!adapter.exists()) continue;
    const editor: XrayEditor = {
      name: adapter.name, label: adapter.config.displayName, path: tilde(adapter.configPath),
      servers: 0, pending: 0, unmanaged: 0,
    };
    editors.push(editor);
    try {
      const entries = await adapter.read();
      editor.servers = entries.size;
      for (const [key, entry] of entries) {
        const id = slugify(key);
        const known = servers.get(id) ?? { id, name: key, editors: [], inHub: config.servers.some((h) => h.id === id), calls: 0, projects: 0 };
        known.editors.push(adapter.name);
        servers.set(id, known);
        if (!definitions.has(id)) {
          definitions.set(id, { tags: [], disabled: false, targets: "*", transport: "stdio", ...adapter.fromSerializedServer(id, entry), id, name: key });
        }
        if (!config.servers.some((h) => sameServer(key, h.id))) editor.unmanaged++;
      }
      if (isTargetEnabled(config, adapter.name)) {
        const { servers: wanted } = await getServersForTarget(config, adapter.name);
        editor.pending = (await computeDiff(adapter.name, wanted)).filter((d) => d.action === "add" || d.action === "update").length;
      }
    } catch (err) {
      editor.error = (err as Error).message; // a file that can't be parsed is reported, not guessed at
    }
  }
  return { config, servers, definitions, editors };
}

/** What this machine's editors have, what was used in the last `days` days, and what's at risk. */
export async function buildXray(days = 30): Promise<XrayReport> {
  const { config, servers, editors } = await machine();
  const { sessions, use } = await readUsage(days);
  for (const s of servers.values()) {
    const u = use.get(s.id);
    if (u) Object.assign(s, { calls: u.calls, projects: u.projects.size, lastUsed: u.lastUsed });
  }
  return {
    days,
    sessions,
    // Most used first, then the unused ones by name
    servers: [...servers.values()].sort((a, b) => b.calls - a.calls || a.id.localeCompare(b.id)),
    editors,
    risks: await findRisks(config),
  };
}

/**
 * Ask every configured server for its tool list and estimate what it adds to a conversation.
 * This starts each server, the way an editor does when it opens, a few at a time.
 */
export async function measureCosts(timeoutMs?: number): Promise<Record<string, XrayCost>> {
  const { config, definitions } = await machine();
  const env = await loadEnvFile();
  const ids = [...definitions.keys()];
  const costs: Record<string, XrayCost> = {};

  const one = async (id: string) => {
    // The hub's own definition when it has one: its keys come from .env
    const fromHub = config.servers.find((h) => h.id === id);
    const { server, missing } = resolveServer(fromHub ?? definitions.get(id)!, env);
    costs[id] = missing.length > 0 ? { error: `Missing in .env: ${missing.join(", ")}` } : await measureCost(server, timeoutMs);
  };
  for (let i = 0; i < ids.length; i += 4) await Promise.all(ids.slice(i, i + 4).map(one));
  return costs;
}

export interface XraySummary {
  servers: number;
  editors: number;
  used: number;
  unused: number;
  /** Literal keys found where they can leak. */
  keysAtRisk: number;
  /** Editors a sync would still change. */
  outOfSync: number;
  /** Estimated tokens of tool definitions in every conversation; absent until measured. */
  tokens?: number;
  /** The part of `tokens` that goes to servers not used in the window. */
  unusedTokens?: number;
}

export function summarise(report: XrayReport, costs?: Record<string, XrayCost>): XraySummary {
  const tokens = (s: XrayServer) => { const c = costs?.[s.id]; return c && "tokens" in c ? c.tokens : 0; };
  const unused = report.servers.filter((s) => s.calls === 0);
  return {
    servers: report.servers.length,
    editors: report.editors.length,
    used: report.servers.length - unused.length,
    unused: unused.length,
    keysAtRisk: report.risks.reduce((n, r) => n + r.keys.length, 0),
    outOfSync: report.editors.filter((e) => e.pending > 0).length,
    ...(costs ? {
      tokens: report.servers.reduce((n, s) => n + tokens(s), 0),
      unusedTokens: unused.reduce((n, s) => n + tokens(s), 0),
    } : {}),
  };
}
