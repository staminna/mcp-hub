export type TransportType = "stdio" | "sse" | "streamable-http";

export type TargetName =
  | "claude-code"
  | "claude-mcp"
  | "claude-desktop"
  | "claude-settings"
  | "vscode"
  | "windsurf"
  | "cursor"
  | "gemini";

export interface McpServer {
  id: string;
  name: string;
  description?: string;
  transport: TransportType;
  command?: string;
  args?: string[];
  cwd?: string;
  url?: string;
  env?: Record<string, string>;
  tags: string[];
  disabled: boolean;
  disabledTools?: string[];
  targets: TargetName[] | "*";
}

export interface HubConfig {
  version: number;
  servers: McpServer[];
  settings: HubSettings;
}

export interface HubSettings {
  backupDir: string;
  autoBackup: boolean;
  defaultTargets: TargetName[];
  /** Editors switched off: sync, diff and auto-sync skip them. */
  disabledTargets?: TargetName[];
}

export interface TargetConfig {
  name: TargetName;
  displayName: string;
  configPath: string;
  format: "json" | "yaml";
}

export interface SyncResult {
  target: TargetName;
  added: string[];
  /** Servers in the IDE config that the hub does not manage — always preserved. */
  unmanaged: string[];
  /** Hub servers not written because a ${VAR} couldn't be resolved from .env. */
  skipped: Array<{ id: string; missing: string[] }>;
  updated: string[];
  unchanged: string[];
  backedUp: boolean;
  error?: string;
}

export interface HealthResult {
  serverId: string;
  status: "healthy" | "unhealthy" | "unknown";
  responseTimeMs?: number;
  error?: string;
  checkedAt: string;
}

export interface DiffEntry {
  target: TargetName;
  serverId: string;
  /** "unmanaged" = present in the IDE config but not in the hub; sync leaves it untouched. */
  action: "add" | "update" | "unchanged" | "unmanaged";
  before?: Record<string, unknown>;
  after?: Record<string, unknown>;
}

export interface DiscoveryResult {
  name: string;
  /** "registry" is the hub's own short Popular list; "official" is the public MCP Registry. */
  source: "npm" | "process" | "registry" | "official";
  description?: string;
  command?: string;
  args?: string[];
  transport?: TransportType;
  url?: string;
  /** ${VAR} references for the variables the server says it needs. Values live in .env. */
  env?: Record<string, string>;
  /** The project's own page. Always http(s). */
  link?: string;
  installCommand?: string;
}

/** One page of an npm search. */
export interface NpmPage {
  results: DiscoveryResult[];
  total: number;
  pageSize: number;
}

/** One page of the MCP Registry. It gives no total, only a cursor when there's more. */
export interface RegistryPage {
  results: DiscoveryResult[];
  nextCursor?: string;
}

/** A public GitHub repo of skills the hub can install from. */
export interface SkillRepo {
  repo: string; // "owner/name"
  label: string;
  description: string;
}

export interface RepoSkill {
  /** Folder name in the repo, and the folder it installs to. */
  id: string;
  repo: string;
  /** Path of the skill's folder inside the repo. */
  dir: string;
  name: string;
  description: string;
  files: number;
  bytes: number;
  installed: boolean;
}
