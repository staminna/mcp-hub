import { vi } from "vitest";
import type { Agent, ChatMessage, Comment, CostReport, Me, SlackStatus, User, GitHubRepo, GitHubStatus, Issue, Project, PullRequest, McpServer, TargetInfo, TargetDiff, SkillEntry, MemoryEntry, DiscoveryResult, SyncResult, HealthResult, SecretVar, SkillRepo, RepoSkill, XrayReport, XrayCost, UpdateItem, UpdateEvent, RepoName, Chat, Attachment, KnowledgeDoc } from "../api.ts";

export interface FakeState {
  servers: McpServer[];
  targets: TargetInfo[];
  diff: TargetDiff[];
  skills: SkillEntry[];
  memories: MemoryEntry[];
  files: Record<string, string>;
  npm: DiscoveryResult[];
  /** Everything in the fake MCP Registry; the cursor is the index of the next page's first entry */
  official: DiscoveryResult[];
  /** How many results the fake npm search and MCP Registry give per page */
  pageSize: number;
  running: DiscoveryResult[];
  skillRepos: SkillRepo[];
  repoSkills: Record<string, RepoSkill[]>;
  xray: XrayReport;
  /** What "Measure cost" answers */
  xrayCosts: Record<string, XrayCost>;
  updates: UpdateItem[];
  /** Events POST /api/update streams; one event per chunk */
  updateEvents: UpdateEvent[];
  health: Record<string, HealthResult>;
  sync: Record<string, Partial<SyncResult>>;
  importLogs: string[];
  secrets: SecretVar[];
  agents: Agent[];
  /** Messages of every chat; one without `chat` is in #team */
  chat: ChatMessage[];
  chats: Chat[];
  /** Files uploaded to attach to a message */
  attached: Attachment[];
  knowledge: KnowledgeDoc[];
  projects: Project[];
  github: GitHubStatus;
  /** Repos the signed-in GitHub account can reach */
  myRepos: RepoName[];
  ghRepo: GitHubRepo;
  branches: string[];
  issues: Issue[];
  pulls: PullRequest[];
  comments: Record<number, Comment[]>;
  report: CostReport;
  slack: SlackStatus;
  /** Who is logged in; GET /api/auth/me answers this */
  me: Me;
  users: User[];
  /** Passwords the fake accepts, by username */
  passwords: Record<string, string>;
  /** Values written through the fake (the real API never returns them) */
  secretValues: Record<string, string>;
  /** "METHOD /path" (path without query) → forced failure */
  fail: Record<string, { status: number; body?: string }>;
  /** "METHOD /path" → promise to await before answering */
  delay: Record<string, Promise<void>>;
  /** `query` is the raw "?a=b" part, left out when there is none */
  calls: { method: string; path: string; body?: unknown; query?: string }[];
}

export const server = (o: Partial<McpServer> & { id: string }): McpServer => ({
  name: o.id,
  transport: "stdio",
  command: "npx",
  args: ["-y", `${o.id}-mcp`],
  tags: [],
  disabled: false,
  targets: "*",
  ...o,
});

export function defaultState(): FakeState {
  return {
    agents: [],
    chat: [],
    chats: [{ id: "team", name: "team", running: 0, waiting: 0 }],
    attached: [],
    knowledge: [],
    projects: [],
    github: { connected: false },
    myRepos: [],
    ghRepo: { fullName: "acme/app", description: "", defaultBranch: "main", private: false, url: "https://github.com/acme/app", openIssues: 1 },
    branches: ["main", "feat/x"],
    issues: [],
    pulls: [],
    comments: {},
    report: {
      from: "2026-11-24T00:00:00.000Z", to: "2026-12-01T00:00:00.000Z", days: 7,
      total: { tasks: 0, inputTokens: 0, outputTokens: 0, costUsd: 0 }, previous: { tasks: 0, inputTokens: 0, outputTokens: 0, costUsd: 0 },
      byAgent: [], byProject: [], byDay: [],
    },
    slack: { configured: false, weekly: false },
    me: { setup: false, user: { id: "u1", username: "jo", role: "owner", createdAt: "2026-11-01T00:00:00.000Z" } },
    users: [{ id: "u1", username: "jo", role: "owner", createdAt: "2026-11-01T00:00:00.000Z" }],
    passwords: { jo: "correct horse battery" },
    servers: [
      server({ id: "fetch", tags: ["web"], targets: ["claude-code", "cursor"] }),
      server({ id: "remote", transport: "streamable-http", command: undefined, args: undefined, url: "https://example.com/mcp", env: { TOKEN: "${REMOTE_TOKEN}", MODE: "fast" } }),
      server({ id: "off", disabled: true }),
    ],
    targets: [
      { name: "claude-code", label: "Claude Code", icon: "C", path: "~/.claude.json", exists: true, enabled: true, present: ["remote"] },
      { name: "cursor", label: "Cursor", icon: "K", path: "~/.cursor/mcp.json", exists: false, enabled: true, present: [] },
    ],
    diff: [
      { name: "claude-code", label: "Claude Code", hasChanges: false, servers: [] },
      {
        name: "cursor",
        label: "Cursor",
        hasChanges: true,
        servers: [
          { id: "added", action: "add", fields: [] },
          { id: "fetch", action: "update", fields: ["command", "args"] },
        ],
      },
    ],
    skills: [
      { id: "alpha", source: "claude", path: "/s/alpha/SKILL.md", name: "Alpha", description: "First skill" },
      { id: "beta", source: "gemini", path: "/s/beta/SKILL.md", name: "Beta", description: "" },
    ],
    memories: [
      { project: "~/proj", projectDir: "-p", file: "MEMORY.md", path: "/m/MEMORY.md", name: "MEMORY", description: "", isIndex: true },
      { project: "~/proj", projectDir: "-p", file: "note.md", path: "/m/note.md", name: "note", description: "A note", type: "project", isIndex: false },
    ],
    files: {
      "/s/alpha/SKILL.md": "---\nname: Alpha\nmeta:\n  a: 1\n---\n# Alpha heading\n\nBody <script>alert(1)</script>",
      "/s/beta/SKILL.md": "Plain beta",
      "/m/MEMORY.md": "- [note](note.md)",
      "/m/note.md": "---\nname: note\n---\nNote body",
    },
    npm: [{ name: "postgres-mcp-server", source: "npm" }],
    official: [{ name: "io.github.acme/weather-mcp", source: "official", description: "Weather", transport: "stdio", command: "uvx", args: ["weather-mcp"] }],
    pageSize: 20,
    skillRepos: [
      { repo: "acme/skills", label: "Acme", description: "Acme's skills." },
      { repo: "other/skills", label: "Other", description: "More skills." },
    ],
    repoSkills: {
      "acme/skills": [
        { id: "docx", repo: "acme/skills", dir: "skills/docx", name: "docx", description: "", files: 61, bytes: 1166158, installed: true },
        { id: "pdf", repo: "acme/skills", dir: "skills/pdf", name: "pdf", description: "Work with PDF files", files: 12, bytes: 68603, installed: false },
        { id: "xlsx", repo: "acme/skills", dir: "skills/office tools/xlsx", name: "xlsx", description: "Spreadsheets", files: 3, bytes: 200, installed: false },
      ],
      "other/skills": [],
    },
    running: [{ name: "proc", source: "process", description: "Running process: node mcp.js" }],
    xray: {
      days: 30,
      sessions: 1234,
      servers: [
        { id: "fetch", name: "fetch", editors: ["claude-code", "cursor"], inHub: true, calls: 1400, projects: 2, lastUsed: "2026-11-27" },
        { id: "slow", name: "slow", editors: ["cursor"], inHub: true, calls: 0, projects: 0 },
        { id: "theirs", name: "Theirs", editors: ["cursor"], inHub: false, calls: 0, projects: 0 },
      ],
      editors: [
        { name: "claude-code", label: "Claude Code", path: "~/.claude.json", servers: 1, pending: 0, unmanaged: 0 },
        { name: "cursor", label: "Cursor", path: "~/.cursor/mcp.json", servers: 3, pending: 2, unmanaged: 1 },
      ],
      risks: [
        { kind: "open-file", path: "~/.cursor/mcp.json", editor: "cursor", keys: ["Theirs: headers.Authorization"] },
        { kind: "hub-file", path: "~/hub/mcp-hub.json", keys: ["gh: env.GITHUB_TOKEN"] },
        { kind: "project-file", path: "~/work/repo/.mcp.json", keys: ["a: env.A_TOKEN", "a: env.B_TOKEN"], tracked: true },
      ],
    },
    xrayCosts: { fetch: { tools: 3, tokens: 1200 }, theirs: { tools: 40, tokens: 30500 }, slow: { error: "Timeout" } },
    updates: [
      { id: "ssh", name: "ssh", kind: "npm-pinned", package: "ssh-mcp", current: "2.18.0", latest: "2.29.0", action: "repin", inHub: true, running: 2 },
      { id: "fetch", name: "fetch", kind: "uvx", package: "mcp-server-fetch", current: "1.0", latest: "1.1", action: "clear-uv-cache", inHub: true, running: 0 },
      { id: "cached", name: "cached", kind: "npm", package: "cached", current: "1.0.0", latest: "2.0.0", action: "clear-npx-cache", inHub: true, running: 0 },
      { id: "fine", name: "fine", kind: "npm", inHub: true, running: 0 },
    ],
    updateEvents: [
      { type: "start", total: 3 },
      { type: "step", index: 1, id: "ssh", ok: true, message: "2.18.0 → 2.29.0, 2 stopped" },
      { type: "step", index: 2, id: "fetch", ok: false, message: "uv not found" },
      { type: "step", index: 3, id: "cached", ok: true, message: "cache cleared, next start gets 2.0.0" },
      { type: "done", updated: 2, failed: 1, stopped: 2, synced: true },
    ],
    health: {},
    sync: {},
    importLogs: ["\x1b[32m  + fetch\x1b[39m", "1 imported"],
    secrets: [
      { name: "REMOTE_TOKEN", source: "missing", usedBy: ["remote"] },
      { name: "SHELL_VAR", source: "environment", usedBy: [] },
      { name: "STRIPE_KEY", source: "env-file", usedBy: ["fetch", "remote"] },
    ],
    secretValues: {},
    fail: {},
    delay: {},
    calls: [],
  };
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

function parseFrontmatter(content: string) {
  const m = content.match(/^---\n([\s\S]*?)\n---\n?/);
  if (!m) return { frontmatter: {}, body: content };
  const fm: Record<string, unknown> = {};
  for (const line of m[1].split("\n")) {
    const i = line.indexOf(":");
    if (i > 0 && !line.startsWith(" ")) {
      const v = line.slice(i + 1).trim();
      fm[line.slice(0, i)] = v === "" ? { a: 1 } : v;
    }
  }
  return { frontmatter: fm, body: content.slice(m[0].length) };
}

const syncResult = (st: FakeState, target: string): SyncResult => ({
  target: target as SyncResult["target"],
  added: [],
  updated: [],
  unchanged: [],
  unmanaged: [],
  skipped: [],
  backedUp: false,
  ...st.sync[target],
});

export function installFakeApi(overrides: Partial<FakeState> = {}): FakeState {
  const st: FakeState = { ...defaultState(), ...overrides };
  const handler = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = new URL(String(input), "http://localhost");
    const method = (init?.method ?? "GET").toUpperCase();
    const path = url.pathname;
    // A file is sent as it is; everything else is JSON
    const body = !init?.body ? undefined : typeof init.body === "string" ? JSON.parse(init.body) : init.body;
    st.calls.push({ method, path, body, query: url.search || undefined });
    const key = `${method} ${path}`;
    if (key in st.delay) await st.delay[key];
    const f = st.fail[key];
    if (f) return new Response(f.body ?? "", { status: f.status });

    let m: RegExpMatchArray | null;
    if (key === "GET /api/servers") return json(st.servers);
    if (key === "POST /api/servers") {
      const s = server({ ...body, id: body.name.toLowerCase().replace(/[^a-z0-9]+/g, "-") });
      st.servers.push(s);
      return json(s, 201);
    }
    if ((m = path.match(/^\/api\/servers\/([^/]+)(\/toggle|\/health)?$/))) {
      const id = decodeURIComponent(m[1]);
      const i = st.servers.findIndex((s) => s.id === id);
      if (i < 0) return json({ error: "Not found" }, 404);
      if (m[2] === "/toggle") {
        st.servers[i] = { ...st.servers[i], disabled: !st.servers[i].disabled };
        return json(st.servers[i]);
      }
      if (m[2] === "/health") return json(st.health[id] ?? { serverId: id, status: "healthy", checkedAt: "now" });
      if (method === "GET") return json(st.servers[i]);
      if (method === "PUT") {
        st.servers[i] = { ...body, id };
        return json(st.servers[i]);
      }
      if (method === "DELETE") {
        st.servers.splice(i, 1);
        return new Response(null, { status: 204 });
      }
    }
    if (key === "GET /api/agents") return json(st.agents);
    if (key === "GET /api/agents/limits") return json({ maxTurns: 30, maxDepth: 3, taskUsd: 2, dayUsd: 10 });
    if (key === "POST /api/agents") {
      const a: Agent = { id: body.name.toLowerCase().replace(/[^a-z0-9]+/g, "-"), name: body.name, instructions: body.instructions ?? "",
        servers: body.servers ?? [], cwd: body.cwd || "/hub/workspaces/x", allowedTools: [], canDelegate: Boolean(body.canDelegate),
        ownBranch: body.ownBranch !== false, ...(body.budget ? { budget: body.budget } : {}), ...(body.knowledge ? { knowledge: body.knowledge } : {}) };
      st.agents.push(a);
      return json(a, 201);
    }
    if ((m = path.match(/^\/api\/agents\/([^/]+)\/forget$/)) && method === "POST") {
      const id = decodeURIComponent(m[1]);
      const a = st.agents.find((x) => x.id === id);
      if (!a) return json({ error: `No agent @${id}` }, 404);
      delete a.sessionId;
      const before = st.chat.length;
      st.chat = st.chat.filter((x) => x.from !== id && !(x.from === "you" && x.text.includes(`@${id}`)));
      return json({ removed: before - st.chat.length });
    }
    if (key === "POST /api/agents/draft") {
      if (!body.knowledge?.length) return json({ error: "Tick at least one document to write from" }, 400);
      return json({ instructions: `You work from ${body.knowledge.length} document(s).`, costUsd: 0.03 });
    }
    if (key === "POST /api/chat/clear") {
      st.chat = st.chat.filter((x) => (x.chat ?? "team") !== body.chat);
      if (body.chat === "team") for (const a of st.agents) delete a.sessionId;
      return json({ ok: true });
    }
    if (key === "GET /api/chat/list") return json(st.chats);
    if (key === "POST /api/chat/list") {
      const id = String(body.name).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || `chat-${st.chats.length + 1}`;
      if (st.chats.some((c) => c.id === id)) return json({ error: `There's already a chat called #${id}` }, 409);
      const made: Chat = { id, name: String(body.name).trim() || id, at: "2026-12-01T12:00:00.000Z", running: 0, waiting: 0 };
      st.chats.push(made);
      return json(made, 201);
    }
    if ((m = path.match(/^\/api\/chat\/list\/([^/]+)$/)) && method === "DELETE") {
      st.chats = st.chats.filter((c) => c.id !== m![1]);
      st.chat = st.chat.filter((x) => (x.chat ?? "team") !== m![1]);
      return new Response(null, { status: 204 });
    }
    if (key === "POST /api/chat/files") {
      const file = body as File;
      const kept: Attachment = { id: `f${st.attached.length + 1}`, name: url.searchParams.get("name")!, size: file.size };
      st.attached.push(kept);
      return json(kept, 201);
    }
    if (key === "GET /api/knowledge") return json(st.knowledge);
    if (key === "POST /api/knowledge") {
      const doc: KnowledgeDoc = { id: `k${st.knowledge.length + 1}`, name: url.searchParams.get("name")!, size: (body as File).size, at: "2026-12-01T12:00:00.000Z", usedBy: [] };
      st.knowledge.push(doc);
      return json(doc, 201);
    }
    if ((m = path.match(/^\/api\/knowledge\/([^/]+)$/)) && method === "DELETE") {
      st.knowledge = st.knowledge.filter((d) => d.id !== m![1]);
      return new Response(null, { status: 204 });
    }
    if ((m = path.match(/^\/api\/agents\/([^/]+)$/))) {
      const id = decodeURIComponent(m[1]);
      const i = st.agents.findIndex((a) => a.id === id);
      if (i < 0) return json({ error: `No agent @${id}` }, 404);
      if (method === "DELETE") { st.agents.splice(i, 1); return new Response(null, { status: 204 }); }
      const { resetMemory, ...patch } = body;
      st.agents[i] = { ...st.agents[i], ...patch };
      if (resetMemory) delete st.agents[i].sessionId;
      return json(st.agents[i]);
    }
    if (key === "GET /api/chat") return json(st.chat.filter((x) => (x.chat ?? "team") === (url.searchParams.get("chat") ?? "team")));
    if (key === "POST /api/chat") {
      const attachments = st.attached.filter((f) => body.files?.includes(f.id));
      const message: ChatMessage = { id: `m${st.chat.length + 1}`, at: "2026-11-30T12:00:00.000Z", chat: body.chat ?? "team", from: "you", kind: "text", text: body.text,
        ...(attachments.length ? { attachments } : {}) };
      st.chat.push(message);
      const started = st.agents.filter((a) => body.text.includes(`@${a.id}`)).map((a) => a.id);
      return json({ message, started }, 201);
    }
    if ((m = path.match(/^\/api\/chat\/approvals\/([^/]+)$/))) {
      const msg = st.chat.find((x) => x.id === decodeURIComponent(m![1]));
      if (!msg || msg.status !== "pending") return json({ error: "That request isn't waiting any more" }, 409);
      msg.status = body.decision === "deny" ? "denied" : "allowed";
      return json({ ok: true });
    }
    if ((m = path.match(/^\/api\/chat\/tasks\/([^/]+)\/stop$/))) {
      const msg = st.chat.find((x) => x.id === decodeURIComponent(m![1]));
      if (!msg || msg.status !== "running") return json({ error: "That task isn't running" }, 409);
      msg.status = "stopped";
      return json({ ok: true });
    }
    if (key === "GET /api/auth/me") return json(st.me);
    if (key === "POST /api/auth/login") {
      const u = st.users.find((x) => x.username === body.username);
      if (!u || st.passwords[body.username] !== body.password) return json({ error: "Wrong username or password" }, 401);
      st.me = { setup: false, user: u };
      return json({ user: u });
    }
    if (key === "POST /api/auth/register") {
      if (String(body.password).length < 10) return json({ error: "A password needs at least 10 characters" }, 400);
      if (!st.me.setup && body.invite !== "good-invite") return json({ error: "You need a valid invite to register." }, 400);
      const u: User = { id: `u${st.users.length + 1}`, username: body.username, role: st.me.setup ? "owner" : "member", createdAt: "2026-11-30T00:00:00.000Z" };
      st.users.push(u);
      st.me = { setup: false, user: u };
      return json({ user: u }, 201);
    }
    if (key === "POST /api/auth/logout") { st.me = { ...st.me, user: null }; return json({ ok: true }); }
    if (key === "POST /api/auth/password") return body.current === st.passwords[st.me.user?.username ?? ""] ? json({ ok: true }) : json({ error: "The current password is wrong" }, 400);
    if (key === "GET /api/auth/users") return json(st.users);
    if (key === "POST /api/auth/invites") return json({ code: "abc123", expires: "2026-12-07T00:00:00.000Z", role: body.role }, 201);
    if ((m = path.match(/^\/api\/auth\/users\/([^/]+)$/))) {
      const i = st.users.findIndex((u) => u.id === m![1]);
      if (method === "DELETE") { st.users.splice(i, 1); return new Response(null, { status: 204 }); }
      st.users[i] = { ...st.users[i], ...body };
      return json(st.users[i]);
    }
    if (key === "GET /api/projects") return json(st.projects);
    if (key === "GET /api/report") return json({ ...st.report, days: Number(url.searchParams.get("days") ?? 7) });
    if (key === "GET /api/report/slack") return json(st.slack);
    if (key === "PUT /api/report/slack") { st.slack = { ...st.slack, weekly: body.weekly }; return json(st.slack); }
    if (key === "POST /api/report/slack") return st.slack.configured ? json({ ok: true }) : json({ error: "Add SLACK_WEBHOOK_URL on the Secrets page first" }, 400);
    if (key === "GET /api/github/status") return json(st.github);
    if (key === "GET /api/github/repos") return json(st.myRepos);
    if ((m = path.match(/^\/api\/github\/repos\/([^/]+\/[^/]+)(\/.*)?$/))) {
      const rest = m[2] ?? "";
      const state = url.searchParams.get("state") ?? "open";
      const pick = <T extends Issue>(list: T[]) => list.filter((i) => state === "all" || i.state === state);
      let n: RegExpMatchArray | null;
      if (rest === "") return json(st.ghRepo);
      if (rest === "/branches") return json(st.branches);
      if (rest === "/issues" && method === "GET") return json(pick(st.issues));
      if (rest === "/pulls" && method === "GET") return json(pick(st.pulls));
      const now = "2026-11-30T12:00:00.000Z";
      const fresh = (number: number): Issue => ({ number, title: body.title, body: body.body ?? "", state: "open", author: "me", labels: [], comments: 0, createdAt: now, updatedAt: now, url: "" });
      if (rest === "/issues" && method === "POST") { const i = fresh(100 + st.issues.length); st.issues.unshift(i); return json(i, 201); }
      if (rest === "/pulls" && method === "POST") {
        const p: PullRequest = { ...fresh(200 + st.pulls.length), draft: Boolean(body.draft), merged: false, head: body.head, base: body.base };
        st.pulls.unshift(p);
        return json(p, 201);
      }
      if ((n = rest.match(/^\/(issues|pulls)\/(\d+)(\/comments|\/merge)?$/))) {
        const list: Issue[] = n[1] === "pulls" ? st.pulls : st.issues;
        const num = Number(n[2]);
        const item = list.find((i) => i.number === num);
        if (n[3] === "/comments") {
          if (method === "POST") { const c = { id: Date.now(), author: "me", body: body.body, createdAt: now }; (st.comments[num] ??= []).push(c); return json(c, 201); }
          return json(st.comments[num] ?? []);
        }
        if (!item) return json({ error: "GitHub: Not Found" }, 404);
        if (n[3] === "/merge") { Object.assign(item, { merged: true, state: "closed" }); return json({ merged: true, message: "Merged", sha: "abc" }); }
        if (method === "PATCH") { Object.assign(item, body); return json(item); }
        if (method === "DELETE") { list.splice(list.indexOf(item), 1); return new Response(null, { status: 204 }); }
        return json(item);
      }
    }
    if (key === "GET /api/secrets") return json(st.secrets);
    if ((m = path.match(/^\/api\/secrets\/([^/]+)$/))) {
      const name = decodeURIComponent(m[1]);
      if (method === "PUT") {
        st.secretValues[name] = body.value;
        const v = st.secrets.find((x) => x.name === name);
        if (v) v.source = "env-file";
        else st.secrets.push({ name, source: "env-file", usedBy: [] });
        return json({ name, source: "env-file" });
      }
      st.secrets = st.secrets.filter((x) => x.name !== name);
      return new Response(null, { status: 204 });
    }
    if (key === "GET /api/targets") return json(st.targets);
    if (method === "PUT" && (m = path.match(/^\/api\/targets\/([^/]+)$/))) {
      const t = st.targets.find((x) => x.name === m![1]);
      if (!t) return json({ error: "Unknown target" }, 400);
      t.enabled = body.enabled;
      return json({ name: t.name, enabled: t.enabled });
    }
    if ((m = path.match(/^\/api\/targets\/([^/]+)\/sync$/))) return json(syncResult(st, m[1]));
    if (key === "POST /api/sync/all") return json(st.targets.filter((t) => t.enabled).map((t) => syncResult(st, t.name)));
    if (key === "GET /api/sync/diff") return json({ targets: st.diff });
    if (key === "GET /api/discover/running") return json(st.running);
    if (key === "GET /api/discover/npm") {
      const page = Number(url.searchParams.get("page") ?? 1);
      return json({ results: st.npm.slice((page - 1) * st.pageSize, page * st.pageSize), total: st.npm.length, pageSize: st.pageSize });
    }
    if (key === "GET /api/discover/official") {
      const from = Number(url.searchParams.get("cursor") ?? 0);
      const hits = st.official.filter((r) => r.name.includes(url.searchParams.get("q") ?? ""));
      const next = from + st.pageSize;
      return json({ results: hits.slice(from, next), nextCursor: next < hits.length ? String(next) : undefined });
    }
    if (key === "GET /api/xray") return json(st.xray);
    if (key === "POST /api/xray/cost") return json(st.xrayCosts);
    if (key === "POST /api/xray/secure-file") {
      st.xray = { ...st.xray, risks: st.xray.risks.filter((r) => r.editor !== body.editor) };
      return json({ ok: true });
    }
    if (key === "POST /api/xray/move-keys") {
      st.xray = { ...st.xray, risks: st.xray.risks.filter((r) => r.kind !== "hub-file") };
      return json({ moved: ["GH_GITHUB_TOKEN"] });
    }
    if (key === "POST /api/xray/move-project-keys") {
      st.xray = { ...st.xray, risks: st.xray.risks.filter((r) => r.path !== body.path) };
      return json({ moved: ["A_A_TOKEN", "A_B_TOKEN"], envPath: "~/work/repo/.env", tracked: true, note: "Claude Code fills ${VAR} from the environment it starts in." });
    }
    if (key === "GET /api/update") return json(st.updates);
    if (key === "POST /api/update") {
      // one event per chunk, the last split in two, as a network may deliver it
      const parts = st.updateEvents.map((e) => `data: ${JSON.stringify(e)}\n\n`);
      const last = parts.pop()!;
      parts.push(last.slice(0, 10), last.slice(10));
      const enc = new TextEncoder();
      return new Response(new ReadableStream({ start(c) { for (const p of parts) c.enqueue(enc.encode(p)); c.close(); } }), { headers: { "Content-Type": "text/event-stream" } });
    }
    if (key === "GET /api/skill-repos") return json(st.skillRepos);
    if (key === "POST /api/skill-repos") {
      const [, owner, name] = String(body.url).match(/github\.com\/([^/]+)\/([^/]+)/) ?? [];
      if (!owner) return json({ error: "That isn't a GitHub repo address." }, 400);
      const added = { repo: `${owner}/${name}`, label: name, description: "Added", custom: true };
      st.skillRepos.push(added);
      st.repoSkills[added.repo] = [];
      return json(added, 201);
    }
    if (key === "DELETE /api/skill-repos") {
      st.skillRepos = st.skillRepos.filter((r) => r.repo !== url.searchParams.get("repo"));
      return json({ ok: true });
    }
    if (key === "GET /api/skill-repos/skills") {
      const list = st.repoSkills[url.searchParams.get("repo")!];
      return list ? json(list) : json({ error: "Unknown skills repo" }, 400);
    }
    if (key === "POST /api/skill-repos/install") {
      const s = st.repoSkills[body.repo].find((x) => x.id === body.id)!;
      s.installed = true;
      return json({ id: s.id, path: `~/.claude/skills/${s.id}`, files: s.files }, 201);
    }
    if (path.startsWith("/api/import/")) return json({ logs: st.importLogs });
    if (key === "POST /api/skill-repos/import") {
      const [, repo, dir] = String(body.url).match(/github\.com\/([^/]+\/[^/]+)\/tree\/[^/]+\/(.+)$/) ?? [];
      const added = Boolean(repo) && !st.skillRepos.some((r) => r.repo === repo);
      if (added) { st.skillRepos.push({ repo, label: repo.split("/")[1], description: "Added by you.", custom: true }); st.repoSkills[repo] ??= []; }
      const s = (st.repoSkills[repo] ?? []).find((k) => k.dir === dir);
      if (!s) return json({ error: "That link doesn't point at a skill's folder" }, 404);
      s.installed = true;
      return json({ id: s.id, path: `~/.claude/skills/${s.id}`, files: s.files, repo, added }, 201);
    }
    if ((m = path.match(/^\/api\/(skills|memories)(\/file)?$/))) {
      if (!m[2]) return json(m[1] === "skills" ? st.skills : st.memories);
      if (method === "GET") {
        const p = url.searchParams.get("path")!;
        const content = st.files[p];
        if (content === undefined) return json({ error: "file does not exist" }, 400);
        return json({ content, ...parseFrontmatter(content) });
      }
      st.files[body.path] = body.content;
      return json({ ok: true });
    }
    return json({ error: `no fake for ${key}` }, 500);
  };
  vi.stubGlobal("fetch", vi.fn(handler));
  return st;
}
