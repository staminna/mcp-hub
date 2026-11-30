import { execFile } from "child_process";
import { existsSync } from "fs";
import { readdir, readFile } from "fs/promises";
import { homedir } from "os";
import { basename, join } from "path";
import { loadConfig, slugify } from "../config/store.js";
import { getAllAdapters } from "../targets/registry.js";
import { type McpServer, type UpdateItem } from "../types.js";

/** What the update touches outside the hub. Tests swap these for fakes; nothing real is stopped there. */
export const system = {
  /** `pid command` per line for every process. */
  ps: () => new Promise<string>((resolve, reject) =>
    execFile("ps", ["-axo", "pid=,command="], { maxBuffer: 16 * 1024 * 1024 }, (err, out) => (err ? reject(err) : resolve(out)))),
  stop: (pid: number) => process.kill(pid, "SIGTERM"),
  uvCacheClean: (pkg: string) => new Promise<void>((resolve, reject) =>
    execFile("uv", ["cache", "clean", pkg], (err) => (err ? reject(new Error(`uv cache clean ${pkg} failed: ${err.message}`)) : resolve()))),
};

/** uv keeps each tool environment uvx made in <uv cache>/archive-v0/<hash>. */
export const uvCache = () => join(process.env.UV_CACHE_DIR || join(homedir(), ".cache", "uv"), "archive-v0");

/** Versions of a Python package in uvx's cached environments (from their *.dist-info folders). */
export async function uvVersions(name: string): Promise<string[]> {
  const wanted = name.toLowerCase().replace(/[-_.]+/g, "_");
  const versions = new Set<string>();
  const root = uvCache();
  for (const env of await readdir(root).catch(() => [])) {
    for (const py of await readdir(join(root, env, "lib")).catch(() => [])) {
      for (const entry of await readdir(join(root, env, "lib", py, "site-packages")).catch(() => [])) {
        const m = entry.match(/^(.+)-([^-]+)\.dist-info$/);
        if (m && m[1].toLowerCase().replace(/[-_.]+/g, "_") === wanted) versions.add(m[2]);
      }
    }
  }
  return [...versions];
}

/** npx keeps each package it ran in <npm cache>/_npx/<hash>/node_modules. */
export const npxCache = () => join(process.env.npm_config_cache || join(homedir(), ".npm"), "_npx");

const EXACT = /^\d+\.\d+\.\d+(?:[-+].*)?$/;

/** "1.10.0" > "1.9.3". Pre-release tags are ignored. */
export function newer(a: string, b: string): boolean {
  const n = (v: string) => v.split(/[-+]/)[0].split(".").map((x) => Number(x) || 0);
  const [x, y] = [n(a), n(b)];
  for (let i = 0; i < 3; i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) > (y[i] ?? 0);
  return false;
}

/** The package a command starts, and the version written next to it, if any. */
export function packageOf(command: string | undefined, args: string[] = []): { tool: "npm" | "uvx"; spec: string; name: string; version?: string } | null {
  const bin = basename(command ?? "");
  let rest = args;
  let tool: "npm" | "uvx";
  if (bin === "npx") tool = "npm";
  else if (bin === "npm" && rest[0] === "exec") { tool = "npm"; rest = rest.slice(1); }
  else if (bin === "uvx") tool = "uvx";
  else if (bin === "uv" && rest[0] === "tool" && ["run", "uvx"].includes(rest[1])) { tool = "uvx"; rest = rest.slice(2); }
  else return null;

  // Flags that take a value name the package themselves (npx -p pkg cmd, uvx --from pkg cmd)
  const withValue = tool === "npm" ? ["-p", "--package"] : ["--from", "--with", "--python", "-p", "--index-url"];
  let spec: string | undefined;
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    if (a === "--") { spec ??= rest[i + 1]; break; }
    if (withValue.includes(a)) {
      if (a === "-p" && tool === "uvx") { i++; continue; } // uvx -p is the Python version
      if (["-p", "--package", "--from"].includes(a)) spec = rest[i + 1];
      i++;
      continue;
    }
    if (a.startsWith("-")) continue;
    spec ??= a;
    break;
  }
  if (!spec) return null;

  if (tool === "npm") {
    const at = spec.indexOf("@", spec.startsWith("@") ? 1 : 0);
    return at < 0 ? { tool, spec, name: spec } : { tool, spec, name: spec.slice(0, at), version: spec.slice(at + 1) };
  }
  const m = spec.match(/^([A-Za-z0-9._-]+)(?:\[[^\]]*\])?(?:==|@)(.+)$/);
  return m ? { tool, spec, name: m[1], version: m[2] } : { tool, spec, name: spec.replace(/\[.*\]$/, "") };
}

async function latestNpm(name: string): Promise<string> {
  const res = await fetch(`https://registry.npmjs.org/${name.replace("/", "%2F")}/latest`, { signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw new Error(res.status === 404 ? "not on npm" : `npm answered HTTP ${res.status}`);
  return ((await res.json()) as { version: string }).version;
}

async function latestPypi(name: string): Promise<string> {
  const res = await fetch(`https://pypi.org/pypi/${encodeURIComponent(name)}/json`, { signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw new Error(res.status === 404 ? "not on PyPI" : `PyPI answered HTTP ${res.status}`);
  return ((await res.json()) as { info: { version: string } }).info.version;
}

/** npx cache folders holding a package, with the version in each. */
export async function cachedCopies(name: string): Promise<{ dir: string; version: string }[]> {
  const root = npxCache();
  const copies: { dir: string; version: string }[] = [];
  for (const hash of await readdir(root).catch(() => [])) {
    const manifest = join(root, hash, "node_modules", ...name.split("/"), "package.json");
    if (!existsSync(manifest)) continue;
    try {
      copies.push({ dir: join(root, hash), version: JSON.parse(await readFile(manifest, "utf-8")).version });
    } catch {
      // a half-written cache entry: ignore it
    }
  }
  return copies;
}

export interface Proc { pid: number; command: string }

export async function processes(): Promise<Proc[]> {
  const out = await system.ps().catch(() => "");
  return out.split("\n").flatMap((line) => {
    const m = line.trim().match(/^(\d+)\s+(.+)$/);
    return m ? [{ pid: Number(m[1]), command: m[2] }] : [];
  }).filter((p) => p.pid !== process.pid && p.pid !== process.ppid);
}

/** Processes running a package: started by name (npm exec pkg, uvx pkg) or from one of its npx cache folders. */
export function runningOf(procs: Proc[], spec: string, name: string, cacheDirs: string[]): Proc[] {
  return procs.filter((p) => {
    if (cacheDirs.some((d) => p.command.includes(d + "/"))) return true;
    const words = p.command.split(/\s+/);
    const launcher = words.some((w) => /(^|\/)(npx|npm|uvx|uv)$/.test(w));
    return launcher && words.some((w) => w === spec || w === name);
  });
}

/** Every server the editors have, as the hub defines it when it does. */
async function servers(): Promise<{ server: McpServer; inHub: boolean }[]> {
  const config = await loadConfig();
  const found = new Map<string, { server: McpServer; inHub: boolean }>();
  for (const hub of config.servers) found.set(hub.id, { server: hub, inHub: true });
  for (const adapter of getAllAdapters()) {
    if (!adapter.exists()) continue;
    const entries = await adapter.read().catch(() => new Map());
    for (const [key, entry] of entries) {
      const id = slugify(key);
      if (found.has(id)) continue;
      const s = { tags: [], disabled: false, targets: "*", transport: "stdio", ...adapter.fromSerializedServer(id, entry), id, name: key } as McpServer;
      found.set(id, { server: s, inHub: false });
    }
  }
  return [...found.values()];
}

/** What could be updated, server by server. Only reads: registries, the npx cache and the process list. */
export async function checkUpdates(only: string[] = []): Promise<UpdateItem[]> {
  const procs = await processes();
  const wanted = only.map(slugify);
  const list = (await servers()).filter(({ server }) => !wanted.length || wanted.includes(server.id));

  const one = async ({ server, inHub }: { server: McpServer; inHub: boolean }): Promise<UpdateItem> => {
    const base: UpdateItem = { id: server.id, name: server.name, kind: "other", inHub, running: 0 };
    const pkg = server.transport === "stdio" ? packageOf(server.command, server.args) : null;
    if (!pkg) return { ...base, note: server.transport === "stdio" ? "Not started from a package: nothing to update" : "Remote: updated by whoever runs it" };

    const item: UpdateItem = { ...base, package: pkg.name, kind: pkg.tool === "uvx" ? "uvx" : pkg.version && EXACT.test(pkg.version) ? "npm-pinned" : "npm" };
    const copies = pkg.tool === "npm" ? await cachedCopies(pkg.name) : [];
    item.running = runningOf(procs, pkg.spec, pkg.name, copies.map((c) => c.dir)).length;
    try {
      item.latest = pkg.tool === "npm" ? await latestNpm(pkg.name) : await latestPypi(pkg.name);
    } catch (err) {
      return { ...item, note: `Couldn't check: ${(err as Error).message}` };
    }

    const pinned = pkg.version && (pkg.tool === "uvx" || EXACT.test(pkg.version)) ? pkg.version : undefined;
    if (pinned) {
      item.current = pinned;
      if (!newer(item.latest, pinned)) return item;
      if (!inHub) return { ...item, note: "Pinned in an editor's file the hub doesn't manage: change the version there, or import it into the hub" };
      return { ...item, action: "repin" };
    }
    if (pkg.tool === "uvx") {
      const versions = await uvVersions(pkg.name);
      if (versions.length === 0) return { ...item, note: "Not downloaded yet: uvx fetches the latest the next time it starts" };
      item.current = versions.reduce((a, b) => (newer(b, a) ? b : a));
      // uvx starts the newest copy it has, so only that one matters
      return newer(item.latest, item.current) ? { ...item, action: "clear-uv-cache" } : item;
    }
    if (copies.length === 0) return { ...item, note: "Not downloaded yet: npx fetches the latest the next time it starts" };
    item.current = copies.map((c) => c.version).reduce((a, b) => (newer(b, a) ? b : a));
    return copies.some((c) => newer(item.latest!, c.version)) ? { ...item, action: "clear-npx-cache" } : item;
  };

  const items: UpdateItem[] = [];
  for (let i = 0; i < list.length; i += 8) items.push(...await Promise.all(list.slice(i, i + 8).map(one)));
  // what has an update first, then by name
  return items.sort((a, b) => Number(!!b.action) - Number(!!a.action) || a.id.localeCompare(b.id));
}
