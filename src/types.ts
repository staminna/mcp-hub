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
  /** HTTP headers sent to a remote server (e.g. Authorization). Keys go in as ${VAR}, like env. */
  headers?: Record<string, string>;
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
  /** "official" is the public MCP Registry (registry.modelcontextprotocol.io). */
  source: "npm" | "process" | "official";
  description?: string;
  command?: string;
  args?: string[];
  transport?: TransportType;
  url?: string;
  /** ${VAR} references for the variables the server says it needs. Values live in .env. */
  env?: Record<string, string>;
  /** Headers a remote server says it requires, with ${VAR} where a key goes. */
  headers?: Record<string, string>;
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
  /** Added by the user from a URL, so it can be removed again. */
  custom?: boolean;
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

/** One MCP server as this machine has it, across every editor. */
export interface XrayServer {
  id: string;
  /** As the first editor that has it names it. */
  name: string;
  /** Editors whose config file holds it. */
  editors: TargetName[];
  /** Also in mcp-hub.json. */
  inHub: boolean;
  /** Tool calls seen in Claude Code sessions in the window. */
  calls: number;
  /** How many projects those calls came from. */
  projects: number;
  /** Day of the latest call (YYYY-MM-DD), if there was one. */
  lastUsed?: string;
}

/** An editor's config file as the X-ray found it. */
export interface XrayEditor {
  name: TargetName;
  label: string;
  /** With ~ for the home folder. */
  path: string;
  servers: number;
  /** Changes a sync would still make here. */
  pending: number;
  /** Servers here that the hub doesn't manage. */
  unmanaged: number;
  /** Set when the file couldn't be read. */
  error?: string;
}

export interface XrayRisk {
  /** A file other users of this Mac can read, a project file, or mcp-hub.json itself. */
  kind: "open-file" | "project-file" | "hub-file";
  /** With ~ for the home folder. */
  path: string;
  /** Where each literal key sits, e.g. "github: env.GITHUB_TOKEN". Never the values. */
  keys: string[];
  /** open-file: the editor, so its file can be closed to other users. */
  editor?: TargetName;
  /** project-file: git tracks the file, so the keys travel with the repo. */
  tracked?: boolean;
}

/** What this machine's editors have, what was used, and what's at risk. Names and counts only. */
export interface XrayReport {
  /** How many days of sessions were read. */
  days: number;
  /** Claude Code session files read. */
  sessions: number;
  servers: XrayServer[];
  editors: XrayEditor[];
  risks: XrayRisk[];
}

/** What a server's tool list adds to every conversation (an estimate), or why it couldn't be measured. */
export type XrayCost = { tools: number; tokens: number } | { error: string };

/** One MCP server checked for a newer version. */
export interface UpdateItem {
  id: string;
  name: string;
  /** How it's started, as far as updating goes. */
  kind: "npm-pinned" | "npm" | "uvx" | "other";
  package?: string;
  /** Version in use: the pinned one, or the one npx has in its cache. Unknown for uvx. */
  current?: string;
  latest?: string;
  /** What an update does: change the pinned version, or empty a cache so the next start fetches the latest. */
  action?: "repin" | "clear-npx-cache" | "clear-uv-cache";
  /** Why there's nothing to do, or what's worth knowing. */
  note?: string;
  inHub: boolean;
  /** Processes of this server running now. An update stops them so the editor starts the new version. */
  running: number;
}

/** What `update` reports as it goes. */
export type UpdateEvent =
  | { type: "start"; total: number }
  | { type: "step"; index: number; id: string; ok: boolean; message: string }
  | { type: "done"; updated: number; failed: number; stopped: number; synced: boolean };
