import { Router, type Request, type Response } from "express";
import { route } from "../route.js";
import { GitHubError, github, githubToken } from "../../github/client.js";
import { listProjects } from "../../github/git.js";
import { branchStatus } from "../../agents/worktree.js";
import { loadAgents } from "../../agents/store.js";
import { HUB_HOME } from "../../config/defaults.js";

/* What the dashboard gets from GitHub: only the fields it shows. The token never leaves. */
type User = { login: string } | null;
interface RawIssue {
  number: number; title: string; body: string | null; state: string; html_url: string; node_id: string;
  user: User; labels: ({ name?: string } | string)[]; comments: number; created_at: string; updated_at: string;
  pull_request?: unknown;
}
interface RawPull extends RawIssue {
  draft?: boolean; merged_at: string | null; head: { ref: string }; base: { ref: string };
  merged?: boolean; mergeable?: boolean | null; mergeable_state?: string; additions?: number; deletions?: number; changed_files?: number;
}

const issue = (i: RawIssue) => ({
  number: i.number,
  title: i.title,
  body: i.body ?? "",
  state: i.state,
  author: i.user?.login ?? "ghost",
  labels: i.labels.map((l) => (typeof l === "string" ? l : l.name ?? "")).filter(Boolean),
  comments: i.comments,
  createdAt: i.created_at,
  updatedAt: i.updated_at,
  url: i.html_url,
});
const pull = (p: RawPull) => ({
  ...issue(p),
  draft: Boolean(p.draft),
  merged: Boolean(p.merged ?? p.merged_at),
  head: p.head.ref,
  base: p.base.ref,
  ...(p.mergeable !== undefined ? { mergeable: p.mergeable, mergeableState: p.mergeable_state, additions: p.additions, deletions: p.deletions, changedFiles: p.changed_files } : {}),
});

const NAME = /^[\w.-]+$/;
const STATES = ["open", "closed", "all"];
const METHODS = ["merge", "squash", "rebase"];

/** "/repos/owner/name", after checking both parts, so a request can't reach another API path. */
function repoPath(req: Request, res: Response): string | null {
  const { owner, repo } = req.params;
  if (!NAME.test(owner) || !NAME.test(repo)) {
    res.status(400).json({ error: "That isn't an owner/repo name" });
    return null;
  }
  return `/repos/${owner}/${repo}`;
}
function num(req: Request, res: Response): number | null {
  const n = Number(req.params.number);
  if (!Number.isInteger(n) || n < 1) {
    res.status(400).json({ error: "That isn't an issue or pull request number" });
    return null;
  }
  return n;
}
const state = (req: Request) => (STATES.includes(String(req.query.state)) ? String(req.query.state) : "open");
/** Only the fields you may change, and only strings and booleans. */
function pick(body: Record<string, unknown> | undefined, keys: string[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const k of keys) {
    const v = body?.[k];
    if (typeof v === "string" || typeof v === "boolean") out[k] = v;
  }
  return out;
}

/** Wraps a GitHub route: GitHub's errors come back with their status and message. */
const gh = (fn: (req: Request, res: Response) => Promise<unknown>) =>
  route(async (req, res) => {
    try {
      await fn(req, res);
    } catch (err) {
      if (!(err instanceof GitHubError)) throw err;
      res.status(err.status >= 400 && err.status < 600 ? err.status : 502).json({ error: err.message });
    }
  });

export const githubRouter = Router();

// Whether the hub can reach GitHub, as whom and with which kind of token (never the token)
githubRouter.get("/status", route(async (_req, res) => {
  const auth = await githubToken();
  if (!auth) return res.json({ connected: false });
  try {
    const me = await github<{ login: string }>("GET", "/user");
    res.json({ connected: true, login: me.login, source: auth.source });
  } catch (err) {
    res.json({ connected: false, source: auth.source, error: (err as Error).message });
  }
}));

/** GitHub hands out 100 repos a page; ten pages is every repo for almost anyone. */
const REPO_PAGES = 10;

// Every repo the signed-in account can reach: its own, ones shared with it and its
// organisations', the most recently pushed first
githubRouter.get("/repos", gh(async (_req, res) => {
  const repos: { fullName: string; private: boolean }[] = [];
  for (let page = 1; page <= REPO_PAGES; page++) {
    const batch = await github<{ full_name: string; private: boolean }[]>("GET", `/user/repos?per_page=100&sort=pushed&page=${page}`);
    repos.push(...batch.map((r) => ({ fullName: r.full_name, private: Boolean(r.private) })));
    if (batch.length < 100) break;
  }
  res.json(repos);
}));

githubRouter.get("/repos/:owner/:repo", gh(async (req, res) => {
  const p = repoPath(req, res);
  if (!p) return;
  const r = await github<{ full_name: string; description: string | null; default_branch: string; private: boolean; html_url: string; open_issues_count: number }>("GET", p);
  res.json({ fullName: r.full_name, description: r.description ?? "", defaultBranch: r.default_branch, private: r.private, url: r.html_url, openIssues: r.open_issues_count });
}));

githubRouter.get("/repos/:owner/:repo/branches", gh(async (req, res) => {
  const p = repoPath(req, res);
  if (!p) return;
  res.json((await github<{ name: string }[]>("GET", `${p}/branches?per_page=100`)).map((b) => b.name));
}));

// ── Issues ──
githubRouter.get("/repos/:owner/:repo/issues", gh(async (req, res) => {
  const p = repoPath(req, res);
  if (!p) return;
  const list = await github<RawIssue[]>("GET", `${p}/issues?state=${state(req)}&per_page=50`);
  res.json(list.filter((i) => !i.pull_request).map(issue)); // the issues list also holds pull requests
}));

githubRouter.post("/repos/:owner/:repo/issues", gh(async (req, res) => {
  const p = repoPath(req, res);
  if (!p) return;
  const fields = pick(req.body, ["title", "body"]);
  if (!String(fields.title ?? "").trim()) return res.status(400).json({ error: "Give it a title" });
  res.status(201).json(issue(await github<RawIssue>("POST", `${p}/issues`, fields)));
}));

githubRouter.patch("/repos/:owner/:repo/issues/:number", gh(async (req, res) => {
  const p = repoPath(req, res);
  const n = p && num(req, res);
  if (!p || !n) return;
  res.json(issue(await github<RawIssue>("PATCH", `${p}/issues/${n}`, pick(req.body, ["title", "body", "state"]))));
}));

// Deleting needs admin rights on the repo; GitHub only offers it through GraphQL
githubRouter.delete("/repos/:owner/:repo/issues/:number", gh(async (req, res) => {
  const p = repoPath(req, res);
  const n = p && num(req, res);
  if (!p || !n) return;
  const { node_id } = await github<RawIssue>("GET", `${p}/issues/${n}`);
  await github("POST", "/graphql", { query: "mutation($id: ID!) { deleteIssue(input: { issueId: $id }) { clientMutationId } }", variables: { id: node_id } });
  res.status(204).end();
}));

githubRouter.get("/repos/:owner/:repo/issues/:number/comments", gh(async (req, res) => {
  const p = repoPath(req, res);
  const n = p && num(req, res);
  if (!p || !n) return;
  const list = await github<{ id: number; user: User; body: string; created_at: string }[]>("GET", `${p}/issues/${n}/comments?per_page=100`);
  res.json(list.map((c) => ({ id: c.id, author: c.user?.login ?? "ghost", body: c.body, createdAt: c.created_at })));
}));

githubRouter.post("/repos/:owner/:repo/issues/:number/comments", gh(async (req, res) => {
  const p = repoPath(req, res);
  const n = p && num(req, res);
  if (!p || !n) return;
  const body = String(req.body?.body ?? "").trim();
  if (!body) return res.status(400).json({ error: "Write a comment first" });
  const c = await github<{ id: number; user: User; body: string; created_at: string }>("POST", `${p}/issues/${n}/comments`, { body });
  res.status(201).json({ id: c.id, author: c.user?.login ?? "ghost", body: c.body, createdAt: c.created_at });
}));

// ── Pull requests ──
githubRouter.get("/repos/:owner/:repo/pulls", gh(async (req, res) => {
  const p = repoPath(req, res);
  if (!p) return;
  res.json((await github<RawPull[]>("GET", `${p}/pulls?state=${state(req)}&per_page=50`)).map(pull));
}));

githubRouter.get("/repos/:owner/:repo/pulls/:number", gh(async (req, res) => {
  const p = repoPath(req, res);
  const n = p && num(req, res);
  if (!p || !n) return;
  res.json(pull(await github<RawPull>("GET", `${p}/pulls/${n}`)));
}));

githubRouter.post("/repos/:owner/:repo/pulls", gh(async (req, res) => {
  const p = repoPath(req, res);
  if (!p) return;
  const fields = pick(req.body, ["title", "body", "head", "base", "draft"]);
  if (!String(fields.title ?? "").trim() || !fields.head || !fields.base) {
    return res.status(400).json({ error: "A pull request needs a title, a branch to merge (head) and a target (base)" });
  }
  res.status(201).json(pull(await github<RawPull>("POST", `${p}/pulls`, fields)));
}));

githubRouter.patch("/repos/:owner/:repo/pulls/:number", gh(async (req, res) => {
  const p = repoPath(req, res);
  const n = p && num(req, res);
  if (!p || !n) return;
  res.json(pull(await github<RawPull>("PATCH", `${p}/pulls/${n}`, pick(req.body, ["title", "body", "state", "base"]))));
}));

githubRouter.put("/repos/:owner/:repo/pulls/:number/merge", gh(async (req, res) => {
  const p = repoPath(req, res);
  const n = p && num(req, res);
  if (!p || !n) return;
  const method = METHODS.includes(req.body?.method) ? req.body.method : "merge";
  const r = await github<{ merged: boolean; message: string; sha: string }>("PUT", `${p}/pulls/${n}/merge`, { merge_method: method });
  res.json({ merged: r.merged, message: r.message, sha: r.sha });
}));

// ── Projects: the hub's folder and every agent's folder, with git state ──
export const projectsRouter = Router();

projectsRouter.get("/", route(async (_req, res) => {
  const agents = await loadAgents();
  const projects = await listProjects(HUB_HOME, agents);
  // Each agent's own branch, shown under the project it works in
  const branches = await Promise.all(agents.map(async (a) => ({ cwd: a.cwd, status: await branchStatus(a) })));
  res.json(projects.map((p) => ({ ...p, agentBranches: branches.filter((b) => b.cwd === p.path && b.status).map((b) => b.status) })));
}));
