import { execFile } from "child_process";
import { existsSync } from "fs";
import { readFile, stat } from "fs/promises";
import { homedir } from "os";
import { basename, dirname, join } from "path";
import { HUB_CONFIG_PATH, TARGET_CONFIGS } from "../config/defaults.js";
import { detectSecrets } from "../secrets/manager.js";
import { getAllAdapters } from "../targets/registry.js";
import { type HubConfig, type McpServer, type XrayRisk } from "../types.js";

/** Project-level config files an editor reads from a repo, and the key their servers sit under. */
const PROJECT_FILES: [file: string, key: string][] = [
  [".mcp.json", "mcpServers"],
  [join(".cursor", "mcp.json"), "mcpServers"],
  [join(".vscode", "mcp.json"), "servers"],
];

export const tilde = (path: string) => path.replace(homedir(), "~");

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const text = (v: unknown) =>
  isObj(v) ? Object.fromEntries(Object.entries(v).filter(([, x]) => typeof x === "string")) as Record<string, string> : undefined;

/** Where a server entry holds a literal key: "github: env.GITHUB_TOKEN". Names only. */
function literalKeys(id: string, entry: unknown): string[] {
  if (!isObj(entry)) return [];
  const server = { env: text(entry.env), headers: text(entry.headers) } as McpServer;
  return (["env", "headers"] as const).flatMap((field) =>
    detectSecrets(server, field).map((s) => `${id}: ${field}.${s.key}`));
}

const keysIn = (servers: unknown) => (isObj(servers) ? Object.entries(servers).flatMap(([id, e]) => literalKeys(id, e)) : []);

async function readJson(path: string): Promise<Record<string, unknown>> {
  try {
    const parsed: unknown = JSON.parse(await readFile(path, "utf-8"));
    return isObj(parsed) ? parsed : {};
  } catch {
    return {}; // unreadable or not JSON: nothing to report from it
  }
}

/** True when git tracks the file, so whatever it holds travels with the repo. */
const trackedByGit = (path: string) =>
  new Promise<boolean>((resolve) => {
    execFile("git", ["-C", dirname(path), "ls-files", "--error-unmatch", basename(path)], (err) => resolve(!err));
  });

/**
 * Literal keys sitting where they can leak. Three places are checked:
 * - mcp-hub.json itself (it's meant to be committed; keys belong in .env),
 * - editor config files that other users of this Mac can read,
 * - project-level config files in the projects Claude Code knows, worst when git tracks them.
 * An editor's own file has to hold real keys, so that alone isn't a finding.
 */
export async function findRisks(config: HubConfig): Promise<XrayRisk[]> {
  const risks: XrayRisk[] = [];

  const inHub = config.servers.flatMap((s) => literalKeys(s.id, s));
  if (inHub.length > 0) risks.push({ kind: "hub-file", path: tilde(HUB_CONFIG_PATH), keys: inHub });

  for (const adapter of getAllAdapters()) {
    if (!adapter.exists()) continue;
    const mode = (await stat(adapter.configPath)).mode;
    if ((mode & 0o077) === 0) continue; // only its owner can read it
    const entries = await adapter.read().catch(() => new Map<string, unknown>());
    const keys = [...entries].flatMap(([id, e]) => literalKeys(id, e));
    if (keys.length > 0) risks.push({ kind: "open-file", path: tilde(adapter.configPath), keys, editor: adapter.name });
  }

  const projects = (await readJson(TARGET_CONFIGS["claude-code"].configPath)).projects;
  for (const dir of isObj(projects) ? Object.keys(projects) : []) {
    for (const [file, key] of PROJECT_FILES) {
      const path = join(dir, file);
      if (!existsSync(path)) continue;
      const keys = keysIn((await readJson(path))[key]);
      if (keys.length > 0) risks.push({ kind: "project-file", path: tilde(path), keys, tracked: await trackedByGit(path) });
    }
  }
  return risks;
}
