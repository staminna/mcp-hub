import { execFile } from "child_process";
import { readFile, writeFile } from "fs/promises";
import { existsSync } from "fs";
import { homedir } from "os";
import { basename, dirname, join } from "path";
import { loadConfig } from "../config/store.js";
import { writeFilePrivate } from "../fs/private.js";
import { loadEnvFile, saveEnvFile } from "../secrets/env-file.js";
import { detectSecrets } from "../secrets/manager.js";
import { createBackup } from "../sync/backup.js";
import { type McpServer } from "../types.js";
import { findRisks } from "./risks.js";

/**
 * How each editor refers to an environment variable in a project file, and whether it can
 * load a .env file itself (Cursor and VS Code do, for servers started by a command).
 */
const EDITORS = {
  claude: { key: "mcpServers", ref: (v: string) => `\${${v}}`, envFile: false, label: "Claude Code" },
  cursor: { key: "mcpServers", ref: (v: string) => `\${env:${v}}`, envFile: true, label: "Cursor" },
  vscode: { key: "servers", ref: (v: string) => `\${env:${v}}`, envFile: true, label: "VS Code" },
};

function editorOf(path: string): keyof typeof EDITORS {
  const folder = basename(dirname(path));
  return folder === ".cursor" ? "cursor" : folder === ".vscode" ? "vscode" : "claude";
}

const isIgnored = (root: string, file: string) =>
  new Promise<boolean>((resolve) => execFile("git", ["-C", root, "check-ignore", "-q", file], (err) => resolve(!err)));

export interface MovedKeys {
  /** Variables now in the project's .env. */
  moved: string[];
  /** The .env they went to, with ~ for home. */
  envPath: string;
  /** git tracked the file, so the old values are still in its history. */
  tracked: boolean;
  /** What the editor needs for the references to resolve. */
  note: string;
}

/**
 * Take the literal keys out of a project's MCP config: each becomes a reference to a variable,
 * and the value goes to a .env next to it that git ignores. Only a file the X-ray reported can
 * be changed, the original is backed up first, and nothing else in it changes.
 */
export async function moveProjectKeys(shown: string): Promise<MovedKeys> {
  const risk = (await findRisks(await loadConfig())).find((r) => r.kind === "project-file" && r.path === shown);
  if (!risk) throw new Error("That file isn't one the X-ray found keys in");
  const path = shown.replace(/^~(?=\/)/, homedir());
  const editor = EDITORS[editorOf(path)];
  const root = editor === EDITORS.claude ? dirname(path) : dirname(dirname(path));

  const raw = await readFile(path, "utf-8");
  const config = JSON.parse(raw) as Record<string, Record<string, Record<string, unknown>>>;
  const values: Record<string, string> = {};
  for (const [id, entry] of Object.entries(config[editor.key])) {
    let changed = false;
    for (const field of ["env", "headers"] as const) {
      const found = detectSecrets({ [field]: entry[field] } as unknown as McpServer, field);
      for (const { key, value } of found) {
        const name = `${id}_${key}`.toUpperCase().replace(/[^A-Z0-9]+/g, "_");
        values[name] = value;
        (entry[field] as Record<string, string>)[key] = editor.ref(name);
        changed = true;
      }
    }
    // A server started by a command can read the .env itself in Cursor and VS Code
    if (changed && editor.envFile && typeof entry.command === "string") entry.envFile = "${workspaceFolder}/.env";
  }

  const settings = (await loadConfig()).settings;
  await createBackup("projects", path, settings.backupDir);
  const envPath = join(root, ".env");
  await saveEnvFile({ ...(await loadEnvFile(envPath)), ...values }, envPath);
  if (!(await isIgnored(root, ".env"))) {
    const gitignore = join(root, ".gitignore");
    const before = existsSync(gitignore) ? await readFile(gitignore, "utf-8") : "";
    await writeFile(gitignore, `${before}${before && !before.endsWith("\n") ? "\n" : ""}.env\n`);
  }
  await writeFilePrivate(path, JSON.stringify(config, null, 2) + (raw.endsWith("\n") ? "\n" : ""));

  const note = editor.envFile
    ? `${editor.label} reads servers started by a command from ${basename(envPath)} itself; a remote server's headers need the variables set where ${editor.label} starts.`
    : `Claude Code fills \${VAR} from the environment it starts in: load ${basename(envPath)} first (set -a; . ./.env; set +a), or export the variables in your shell.`;
  return { moved: Object.keys(values), envPath: envPath.replace(homedir(), "~"), tracked: !!risk.tracked, note };
}
