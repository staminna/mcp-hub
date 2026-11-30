import { createReadStream } from "fs";
import { readdir, stat } from "fs/promises";
import { createInterface } from "readline";
import { join } from "path";
import { memoryRoot } from "../content/markdown.js";
import { slugify } from "../config/store.js";

export interface ServerUse {
  calls: number;
  /** Project folders the calls came from. */
  projects: Set<string>;
  /** Day of the latest call, YYYY-MM-DD. */
  lastUsed: string;
}

// A tool call as Claude Code writes it in a session line; an MCP tool is named mcp__<server>__<tool>
const CALL = /"type":"tool_use","id":"([^"]*)","name":"mcp__(.+?)__[^"]*"/g;
const STAMP = /"timestamp":"([^"]+)"/;
const DAY_MS = 24 * 60 * 60 * 1000;

/** Every .jsonl under a folder (sessions, and the sub-agent sessions kept in sub-folders). */
async function sessionFiles(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
  const found: string[] = [];
  for (const e of entries) {
    const path = join(dir, e.name);
    if (e.isDirectory()) found.push(...await sessionFiles(path));
    else if (e.name.endsWith(".jsonl")) found.push(path);
  }
  return found;
}

/**
 * Tool calls per MCP server in Claude Code's own session files, over the last `days` days.
 * Only the tool names are read: nothing else from a session is kept or returned.
 * Server names are slugified, so "AbletonMCP" counts for the hub's "abletonmcp".
 */
export async function readUsage(days: number, now = Date.now()): Promise<{ sessions: number; use: Map<string, ServerUse> }> {
  const since = now - days * DAY_MS;
  const use = new Map<string, ServerUse>();
  // A resumed session starts with a copy of the earlier one's lines: each call counts once
  const counted = new Set<string>();
  let sessions = 0;
  const root = memoryRoot();

  for (const project of await readdir(root).catch(() => [])) {
    for (const path of await sessionFiles(join(root, project))) {
      const changed = (await stat(path)).mtimeMs;
      if (changed < since) continue; // nothing in it can be recent
      sessions++;

      for await (const line of createInterface({ input: createReadStream(path), crlfDelay: Infinity })) {
        if (!line.includes('"name":"mcp__')) continue;
        const stamp = Date.parse(line.match(STAMP)?.[1] ?? "");
        const when = Number.isNaN(stamp) ? changed : stamp;
        if (when < since) continue; // an old call in a session that was reopened
        const day = new Date(when).toISOString().slice(0, 10);

        for (const [, callId, server] of line.matchAll(CALL)) {
          if (counted.has(callId)) continue;
          counted.add(callId);
          const id = slugify(server);
          const u = use.get(id) ?? { calls: 0, projects: new Set<string>(), lastUsed: day };
          u.calls++;
          u.projects.add(project);
          if (day > u.lastUsed) u.lastUsed = day;
          use.set(id, u);
        }
      }
    }
  }
  return { sessions, use };
}
