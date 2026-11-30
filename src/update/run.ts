import { rm } from "fs/promises";
import { loadConfig, saveConfig } from "../config/store.js";
import { syncAll } from "../sync/engine.js";
import { type UpdateEvent, type UpdateItem } from "../types.js";
import { cachedCopies, newer, packageOf, processes, runningOf, system } from "./check.js";

/**
 * Update the servers that have an action, one at a time, reporting as it goes:
 * stop the copies running now, then change the pinned version or empty the cache.
 * The editor starts the server again (some only on reconnect), now with the latest.
 * Changed pins are written to mcp-hub.json and synced once at the end.
 */
export async function runUpdates(items: UpdateItem[], report: (e: UpdateEvent) => void): Promise<void> {
  const todo = items.filter((i) => i.action);
  report({ type: "start", total: todo.length });
  const config = await loadConfig();
  let updated = 0, failed = 0, stopped = 0, repinned = false;

  for (const [index, item] of todo.entries()) {
    try {
      const server = config.servers.find((s) => s.id === item.id);
      const def = server ?? { command: undefined, args: [] };
      const pkg = packageOf(def.command, def.args) ?? { spec: item.package!, name: item.package! };
      const copies = item.action === "clear-npx-cache" ? (await cachedCopies(item.package!)).filter((c) => newer(item.latest!, c.version)) : [];

      // Stop first: a server running from a cache folder is still using it
      let halted = 0;
      for (const p of runningOf(await processes(), pkg.spec, item.package!, copies.map((c) => c.dir))) {
        try {
          system.stop(p.pid);
          halted++;
        } catch {
          // already gone
        }
      }
      stopped += halted;

      if (item.action === "repin") {
        if (!server) throw new Error("Not in the hub any more");
        server.args = server.args!.map((a) => (a === pkg.spec ? a.replace(/(==|@)[^@=]+$/, `$1${item.latest}`) : a));
        repinned = true;
      } else if (item.action === "clear-npx-cache") {
        for (const c of copies) await rm(c.dir, { recursive: true, force: true });
      } else {
        await system.uvCacheClean(item.package!);
      }
      updated++;
      const what = item.action === "repin" ? `${item.current} → ${item.latest}` : `cache cleared, next start gets ${item.latest}`;
      report({ type: "step", index: index + 1, id: item.id, ok: true, message: `${what}${halted ? `, ${halted} stopped` : ""}` });
    } catch (err) {
      failed++;
      report({ type: "step", index: index + 1, id: item.id, ok: false, message: (err as Error).message });
    }
  }

  if (repinned) {
    await saveConfig(config);
    await syncAll(config);
  }
  report({ type: "done", updated, failed, stopped, synced: repinned });
}
