import { type TargetConfig, type TargetName, type HubSettings } from "../types.js";
import { existsSync } from "fs";
import { homedir } from "os";
import { join, dirname, resolve } from "path";
import { fileURLToPath } from "url";

const home = homedir();

export const TARGET_CONFIGS: Record<TargetName, TargetConfig> = {
  "claude-code": {
    name: "claude-code",
    displayName: "Claude Code",
    configPath: join(home, ".claude.json"),
    format: "json",
  },
  "claude-mcp": {
    name: "claude-mcp",
    // Not read by Claude Desktop itself (that's claude-desktop below); kept for existing targets lists
    displayName: "Claude (~/.claude/mcp_config.json)",
    configPath: join(home, ".claude", "mcp_config.json"),
    format: "json",
  },
  "claude-desktop": {
    name: "claude-desktop",
    displayName: "Claude Desktop",
    // The file Claude Desktop actually loads its MCP servers from (macOS)
    configPath: join(home, "Library", "Application Support", "Claude", "claude_desktop_config.json"),
    format: "json",
  },
  "claude-settings": {
    name: "claude-settings",
    displayName: "Claude Desktop (Settings)",
    configPath: join(home, ".claude", "settings.local.json"),
    format: "json",
  },
  windsurf: {
    name: "windsurf",
    displayName: "Windsurf",
    configPath: join(home, ".codeium", "windsurf", "mcp_config.json"),
    format: "json",
  },
  vscode: {
    name: "vscode",
    displayName: "VS Code",
    configPath: join(home, ".vscode", "mcp.json"),
    format: "json",
  },
  cursor: {
    name: "cursor",
    displayName: "Cursor",
    configPath: join(home, ".cursor", "mcp.json"),
    format: "json",
  },
  gemini: {
    name: "gemini",
    displayName: "Gemini CLI",
    configPath: join(home, ".gemini", "settings.json"),
    format: "json",
  },
};

export const DEFAULT_HUB_SETTINGS: HubSettings = {
  backupDir: join(home, ".mcp-hub", "backups"),
  autoBackup: true,
  defaultTargets: ["claude-mcp", "windsurf", "cursor"],
  disabledTargets: [],
};

/**
 * Where the hub keeps mcp-hub.json and .env: MCP_HUB_HOME if set; the project folder when
 * running from a clone (it has src/); otherwise ~/.mcp-hub, so a package installed from
 * npm keeps its data when it's updated.
 */
export function hubHome(fromEnv: string | undefined, root: string, homeDir = home): string {
  if (fromEnv) return fromEnv;
  return existsSync(join(root, "src")) ? root : join(homeDir, ".mcp-hub");
}

// This file lives in src/config/ or dist/config/, two levels below the project root
export const HUB_HOME = hubHome(process.env.MCP_HUB_HOME, resolve(dirname(fileURLToPath(import.meta.url)), "..", ".."));

export const HUB_CONFIG_PATH = join(HUB_HOME, "mcp-hub.json");
export const HUB_ENV_PATH = join(HUB_HOME, ".env");
