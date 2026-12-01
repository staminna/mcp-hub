import type {
  McpServer,
  HealthResult,
  SyncResult,
  DiscoveryResult,
  NpmPage,
  RegistryPage,
  SkillRepo,
  RepoSkill,
  TargetName,
  XrayReport,
  XrayServer,
  XrayEditor,
  XrayRisk,
  XrayCost,
  UpdateItem,
  UpdateEvent,
} from "../../src/types.ts";

export type { McpServer, HealthResult, SyncResult, DiscoveryResult, NpmPage, RegistryPage, SkillRepo, RepoSkill, TargetName, XrayReport, XrayServer, XrayEditor, XrayRisk, XrayCost, UpdateItem, UpdateEvent };

export interface TargetInfo {
  name: TargetName;
  label: string;
  icon: string;
  path: string;
  exists: boolean;
  /** Off = sync, diff and auto-sync skip this editor. */
  enabled: boolean;
  /** Hub server ids this editor's config already contains, synced or not. */
  present: string[];
}

/** What a sync would do to one editor. Ids and field names only — never values. */
export interface TargetDiff {
  name: TargetName;
  label: string;
  hasChanges: boolean;
  servers: { id: string; action: "add" | "update"; fields: string[] }[];
  /** Set when the editor's config couldn't be read; sync would refuse it too. */
  error?: string;
}

export interface SkillEntry {
  id: string;
  source: string;
  path: string;
  /** The path with ~ for home, for showing */
  shortPath?: string;
  name: string;
  description: string;
}

export interface MemoryEntry {
  project: string;
  projectDir: string;
  file: string;
  path: string;
  shortPath?: string;
  name: string;
  description: string;
  type?: string;
  isIndex: boolean;
}

/** A ${VAR} the hub uses or a key in .env. Values are write-only and never sent here. */
export interface SecretVar {
  name: string;
  source: "env-file" | "environment" | "missing";
  usedBy: string[];
}

export type ContentKind = "skills" | "memories";
export type ContentEntry = SkillEntry | MemoryEntry;

export interface MarkdownFile {
  content: string;
  frontmatter: Record<string, unknown>;
  body: string;
}

export type NewServer = Partial<McpServer> & { name: string };

/** A dedicated Claude agent in #team. `servers` are hub server ids. */
export interface Agent {
  id: string;
  name: string;
  instructions: string;
  servers: string[];
  cwd: string;
  allowedTools: string[];
  canDelegate: boolean;
  /** Knowledge base documents (their ids) it may read. */
  knowledge?: string[];
  sessionId?: string;
  running?: boolean;
  usage?: { tasks: number; inputTokens: number; outputTokens: number; costUsd: number; context: number; day?: string; dayCostUsd?: number };
  /** Work in its own git worktree on meshora/<id> (default on). */
  ownBranch?: boolean;
  /** Its own caps, if set; `caps` is what's in force (its own or the defaults). */
  budget?: { taskUsd?: number; dayUsd?: number };
  caps?: { taskUsd: number; dayUsd: number };
  spentToday?: number;
}
export interface Limits { maxTurns: number; maxDepth: number; taskUsd: number; dayUsd: number }
export type NewAgent = Partial<Omit<Agent, "id">> & { name: string };
export interface AgentBranch { agent: string; branch: string; changes: number; ahead: number }

/** A file sent along with a chat message. */
export interface Attachment { id: string; name: string; size: number }
/** A chat: #team, or one you made. `running` and `waiting` count its tasks and unanswered requests. */
export interface Chat { id: string; name: string; at?: string; running: number; waiting: number }
/** A knowledge base document, with the ids of the agents that may read it. */
export interface KnowledgeDoc { id: string; name: string; size: number; at: string; text?: boolean; usedBy: string[] }
export const DEFAULT_CHAT = "team";

export interface ChatMessage {
  id: string;
  at: string;
  /** The chat it's in; #team when left out. */
  chat?: string;
  from: string;
  kind: "text" | "task" | "approval" | "error";
  text: string;
  taskId?: string;
  by?: string;
  tool?: string;
  input?: string;
  status?: "running" | "done" | "failed" | "stopped" | "pending" | "allowed" | "denied";
  /** The logged-in person who wrote it, or who answered an approval. */
  author?: string;
  decidedBy?: string;
  attachments?: Attachment[];
}

/** A folder the team works in: the hub's own and each agent's, with its git state. */
export interface Project {
  path: string;
  shortPath: string;
  name: string;
  agents: string[];
  hub: boolean;
  git: null | {
    branch: string;
    branches: string[];
    changes: number;
    upstream?: string;
    ahead: number;
    behind: number;
    lastCommit?: { hash: string; subject: string; when: string };
    repo?: string;
  };
  /** Agents' own branches in this repo. */
  agentBranches?: AgentBranch[];
}

export interface GitHubStatus { connected: boolean; login?: string; source?: ".env" | "environment" | "gh"; error?: string }
export interface GitHubRepo { fullName: string; description: string; defaultBranch: string; private: boolean; url: string; openIssues: number }
/** One of the repos the signed-in GitHub account can reach. */
export interface RepoName { fullName: string; private: boolean }
export interface Issue {
  number: number; title: string; body: string; state: string; author: string; labels: string[];
  comments: number; createdAt: string; updatedAt: string; url: string;
}
export interface PullRequest extends Issue {
  draft: boolean; merged: boolean; head: string; base: string;
  mergeable?: boolean | null; mergeableState?: string; additions?: number; deletions?: number; changedFiles?: number;
}
export interface Comment { id: number; author: string; body: string; createdAt: string }
export type ItemState = "open" | "closed" | "all";

interface CostSum { tasks: number; inputTokens: number; outputTokens: number; costUsd: number }
/** Agents' tokens and cost over the last `days` days, from the task ledger. */
export interface CostReport {
  from: string;
  to: string;
  days: number;
  total: CostSum;
  previous: CostSum;
  byAgent: (CostSum & { agent: string })[];
  byProject: (CostSum & { project: string; name: string; shortPath: string; agents: string[] })[];
  byDay: { day: string; costUsd: number; tokens: number }[];
  since?: string;
}
export interface SlackStatus { configured: boolean; error?: string; weekly: boolean; lastSent?: string }

export type Role = "owner" | "admin" | "member";
export interface User { id: string; username: string; role: Role; createdAt: string; disabled?: boolean }
export interface Me { setup: boolean; user: User | null }
export interface Invite { code: string; expires: string; role: Role }

/** Fired when the server says the session is gone, so the app shows the login again. */
export const LOGGED_OUT = "meshora:logged-out";

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  // A file goes as it is; anything else as JSON
  const file = typeof Blob !== "undefined" && body instanceof Blob;
  const res = await fetch(path, {
    method,
    headers: body === undefined ? undefined : { "Content-Type": file ? "application/octet-stream" : "application/json" },
    body: body === undefined ? undefined : file ? body : JSON.stringify(body),
  });
  if (res.status === 401 && !path.startsWith("/api/auth/")) window.dispatchEvent(new Event(LOGGED_OUT));
  if (!res.ok) {
    const text = await res.text();
    let message = text || `HTTP ${res.status}`;
    try {
      message = JSON.parse(text).error ?? message;
    } catch {
      // not JSON — keep the raw text
    }
    throw new Error(message);
  }
  if (res.status === 204) return undefined as T;
  return res.json() as Promise<T>;
}

const q = encodeURIComponent;

/** Upload one file: the file is the request's body and its name goes in the address. */
const sendFile = <T>(path: string, file: File) => request<T>("POST", `${path}?name=${q(file.name)}`, file);

export const api = {
  servers: () => request<McpServer[]>("GET", "/api/servers"),
  server: (id: string) => request<McpServer>("GET", `/api/servers/${q(id)}`),
  createServer: (s: NewServer) => request<McpServer>("POST", "/api/servers", s),
  updateServer: (id: string, s: Partial<McpServer>) =>
    request<McpServer>("PUT", `/api/servers/${q(id)}`, s),
  deleteServer: (id: string) => request<void>("DELETE", `/api/servers/${q(id)}`),
  toggleServer: (id: string) => request<McpServer>("POST", `/api/servers/${q(id)}/toggle`),
  checkHealth: (id: string) => request<HealthResult>("POST", `/api/servers/${q(id)}/health`),

  targets: () => request<TargetInfo[]>("GET", "/api/targets"),
  syncTarget: (name: TargetName) => request<SyncResult>("POST", `/api/targets/${name}/sync`),
  setTargetEnabled: (name: TargetName, enabled: boolean) =>
    request<{ name: TargetName; enabled: boolean }>("PUT", `/api/targets/${name}`, { enabled }),
  syncAll: () => request<SyncResult[]>("POST", "/api/sync/all"),
  diff: () => request<{ targets: TargetDiff[] }>("GET", "/api/sync/diff"),

  discoverNpm: (query: string, page = 1) =>
    request<NpmPage>("GET", `/api/discover/npm?q=${q(query)}&page=${page}`),
  discoverOfficial: (query: string, cursor?: string) =>
    request<RegistryPage>("GET", `/api/discover/official?q=${q(query)}${cursor ? `&cursor=${q(cursor)}` : ""}`),
  discoverRunning: () => request<DiscoveryResult[]>("GET", "/api/discover/running"),

  importFrom: (target: TargetName) => request<{ logs: string[] }>("POST", `/api/import/${target}`),

  secrets: () => request<SecretVar[]>("GET", "/api/secrets"),
  setSecret: (name: string, value: string) => request<{ name: string }>("PUT", `/api/secrets/${q(name)}`, { value }),
  deleteSecret: (name: string) => request<void>("DELETE", `/api/secrets/${q(name)}`),

  listContent: <K extends ContentKind>(kind: K) =>
    request<K extends "skills" ? SkillEntry[] : MemoryEntry[]>("GET", `/api/${kind}`),
  readContent: (kind: ContentKind, path: string) =>
    request<MarkdownFile>("GET", `/api/${kind}/file?path=${q(path)}`),
  saveContent: (kind: ContentKind, path: string, content: string) =>
    request<{ ok: true }>("PUT", `/api/${kind}/file`, { path, content }),

  xray: () => request<XrayReport>("GET", "/api/xray"),
  xrayCost: () => request<Record<string, XrayCost>>("POST", "/api/xray/cost"),
  secureFile: (editor: TargetName) => request<{ ok: true }>("POST", "/api/xray/secure-file", { editor }),
  moveKeys: () => request<{ moved: string[] }>("POST", "/api/xray/move-keys"),
  moveProjectKeys: (path: string) =>
    request<{ moved: string[]; envPath: string; tracked: boolean; note: string }>("POST", "/api/xray/move-project-keys", { path }),

  checkUpdates: () => request<UpdateItem[]>("GET", "/api/update"),
  /** Run the updates; each event arrives as the server reaches it. */
  runUpdates: async (ids: string[], onEvent: (e: UpdateEvent) => void): Promise<void> => {
    const res = await fetch("/api/update", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ids }) });
    if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let text = "";
    for (;;) {
      const { done, value } = await reader.read();
      text += decoder.decode(value, { stream: !done });
      const events = text.split("\n\n");
      text = events.pop()!;
      for (const e of events) if (e.startsWith("data: ")) onEvent(JSON.parse(e.slice(6)));
      if (done) return;
    }
  },

  me: () => request<Me>("GET", "/api/auth/me"),
  register: (username: string, password: string, invite?: string) =>
    request<{ user: User }>("POST", "/api/auth/register", { username, password, ...(invite ? { invite } : {}) }),
  login: (username: string, password: string) => request<{ user: User }>("POST", "/api/auth/login", { username, password }),
  logout: () => request<{ ok: true }>("POST", "/api/auth/logout"),
  changePassword: (current: string, next: string) => request<{ ok: true }>("POST", "/api/auth/password", { current, next }),
  users: () => request<User[]>("GET", "/api/auth/users"),
  invite: (role: "admin" | "member") => request<Invite>("POST", "/api/auth/invites", { role }),
  setUser: (id: string, patch: { role?: "admin" | "member"; disabled?: boolean }) => request<User>("PUT", `/api/auth/users/${q(id)}`, patch),
  removeUser: (id: string) => request<void>("DELETE", `/api/auth/users/${q(id)}`),

  agents: () => request<Agent[]>("GET", "/api/agents"),
  limits: () => request<Limits>("GET", "/api/agents/limits"),
  createAgent: (a: NewAgent) => request<Agent>("POST", "/api/agents", a),
  updateAgent: (id: string, a: Partial<Omit<Agent, "budget">> & { resetMemory?: boolean; budget?: Agent["budget"] | null }) => request<Agent>("PUT", `/api/agents/${q(id)}`, a),
  deleteAgent: (id: string) => request<void>("DELETE", `/api/agents/${q(id)}`),
  forgetAgent: (id: string) => request<{ removed: number }>("POST", `/api/agents/${q(id)}/forget`),
  draftRole: (a: { name: string; instructions: string; knowledge: string[] }) =>
    request<{ instructions: string; costUsd: number }>("POST", "/api/agents/draft", a),

  knowledge: () => request<KnowledgeDoc[]>("GET", "/api/knowledge"),
  addKnowledge: (file: File) => sendFile<KnowledgeDoc>("/api/knowledge", file),
  removeKnowledge: (id: string) => request<void>("DELETE", `/api/knowledge/${q(id)}`),

  chats: () => request<Chat[]>("GET", "/api/chat/list"),
  createChat: (name: string) => request<Chat>("POST", "/api/chat/list", { name }),
  deleteChat: (id: string) => request<void>("DELETE", `/api/chat/list/${q(id)}`),
  clearChat: (chat: string) => request<{ ok: true }>("POST", "/api/chat/clear", { chat }),
  attach: (file: File) => sendFile<Attachment>("/api/chat/files", file),

  projects: () => request<Project[]>("GET", "/api/projects"),
  report: (days = 7) => request<CostReport>("GET", `/api/report?days=${days}`),
  slack: () => request<SlackStatus>("GET", "/api/report/slack"),
  setWeekly: (weekly: boolean) => request<SlackStatus>("PUT", "/api/report/slack", { weekly }),
  sendReport: (days = 7) => request<{ ok: true }>("POST", "/api/report/slack", { days }),
  githubStatus: () => request<GitHubStatus>("GET", "/api/github/status"),
  myRepos: () => request<RepoName[]>("GET", "/api/github/repos"),
  repo: (repo: string) => request<GitHubRepo>("GET", `/api/github/repos/${repo}`),
  branches: (repo: string) => request<string[]>("GET", `/api/github/repos/${repo}/branches`),
  issues: (repo: string, state: ItemState = "open") => request<Issue[]>("GET", `/api/github/repos/${repo}/issues?state=${state}`),
  createIssue: (repo: string, i: { title: string; body?: string }) => request<Issue>("POST", `/api/github/repos/${repo}/issues`, i),
  updateIssue: (repo: string, n: number, i: { title?: string; body?: string; state?: "open" | "closed" }) =>
    request<Issue>("PATCH", `/api/github/repos/${repo}/issues/${n}`, i),
  deleteIssue: (repo: string, n: number) => request<void>("DELETE", `/api/github/repos/${repo}/issues/${n}`),
  comments: (repo: string, n: number) => request<Comment[]>("GET", `/api/github/repos/${repo}/issues/${n}/comments`),
  comment: (repo: string, n: number, body: string) => request<Comment>("POST", `/api/github/repos/${repo}/issues/${n}/comments`, { body }),
  pulls: (repo: string, state: ItemState = "open") => request<PullRequest[]>("GET", `/api/github/repos/${repo}/pulls?state=${state}`),
  pull: (repo: string, n: number) => request<PullRequest>("GET", `/api/github/repos/${repo}/pulls/${n}`),
  createPull: (repo: string, p: { title: string; head: string; base: string; body?: string; draft?: boolean }) =>
    request<PullRequest>("POST", `/api/github/repos/${repo}/pulls`, p),
  updatePull: (repo: string, n: number, p: { title?: string; body?: string; state?: "open" | "closed"; base?: string }) =>
    request<PullRequest>("PATCH", `/api/github/repos/${repo}/pulls/${n}`, p),
  merge: (repo: string, n: number, method: "merge" | "squash" | "rebase") =>
    request<{ merged: boolean; message: string; sha: string }>("PUT", `/api/github/repos/${repo}/pulls/${n}/merge`, { method }),
  chat: (chat = DEFAULT_CHAT) => request<ChatMessage[]>("GET", `/api/chat?chat=${q(chat)}`),
  say: (text: string, chat = DEFAULT_CHAT, files: string[] = []) =>
    request<{ message: ChatMessage; started: string[] }>("POST", "/api/chat", { text, chat, ...(files.length ? { files } : {}) }),
  decide: (id: string, decision: "allow" | "deny" | "always") =>
    request<{ ok: true }>("POST", `/api/chat/approvals/${q(id)}`, { decision }),
  stopTask: (id: string) => request<{ ok: true }>("POST", `/api/chat/tasks/${q(id)}/stop`),

  skillRepos: () => request<SkillRepo[]>("GET", "/api/skill-repos"),
  addSkillRepo: (url: string) => request<SkillRepo>("POST", "/api/skill-repos", { url }),
  removeSkillRepo: (repo: string) => request<{ ok: true }>("DELETE", `/api/skill-repos?repo=${q(repo)}`),
  repoSkills: (repo: string) => request<RepoSkill[]>("GET", `/api/skill-repos/skills?repo=${q(repo)}`),
  installSkill: (repo: string, id: string) =>
    request<{ id: string; path: string; files: number }>("POST", "/api/skill-repos/install", { repo, id }),
  /** Install the one skill a GitHub link points at; its repo joins the list if it wasn't on it. */
  importSkill: (url: string) =>
    request<{ id: string; path: string; files: number; repo: string; added: boolean }>("POST", "/api/skill-repos/import", { url }),
};

/** Which targets a server syncs to, given the list of all targets. */
export function serverTargets(s: McpServer, all: TargetName[]): TargetName[] {
  return s.targets === "*" ? all : s.targets;
}

/** One-line summary of how a server is launched. */
export function launchLine(s: McpServer): string {
  if (s.transport !== "stdio") return s.url ?? "";
  return [s.command, ...(s.args ?? [])].filter(Boolean).join(" ");
}
