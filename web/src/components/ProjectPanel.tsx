import { useEffect, useState, type ReactNode } from "react";
import { api, type Agent, type ChatMessage, type GitHubStatus, type Issue, type Project, type PullRequest } from "../api.ts";
import { Tag } from "./ui.tsx";

/** 12345 → "12k", 1234 → "1.2k". */
export function tokens(n: number): string {
  if (n < 1000) return String(n);
  if (n < 1_000_000) return `${(n / 1000).toFixed(n < 10_000 ? 1 : 0)}k`;
  return `${(n / 1_000_000).toFixed(1)}M`;
}
/** An ISO date as "5 minutes ago", "yesterday", "3 weeks ago". */
export function ago(iso: string, now = Date.now()): string {
  const s = Math.round((new Date(iso).getTime() - now) / 1000);
  const rtf = new Intl.RelativeTimeFormat("en", { numeric: "auto" });
  const steps: [Intl.RelativeTimeFormatUnit, number][] = [["year", 31536000], ["month", 2592000], ["week", 604800], ["day", 86400], ["hour", 3600], ["minute", 60]];
  for (const [unit, size] of steps) if (Math.abs(s) >= size) return rtf.format(Math.round(s / size), unit);
  return "just now";
}
export const usd = (n: number) => (n > 0 && n < 0.01 ? "<$0.01" : `$${n.toFixed(2)}`);

/** Open pull requests and issues of the project's GitHub repo, when the hub can reach GitHub. */
function useRepoActivity(repo: string | undefined, connected: boolean) {
  const [data, setData] = useState<{ pulls: PullRequest[]; issues: Issue[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    setData(null);
    setError(null);
    if (!repo || !connected) return;
    let live = true;
    Promise.all([api.pulls(repo), api.issues(repo)]).then(
      ([pulls, issues]) => { if (live) setData({ pulls, issues }); },
      (err) => { if (live) setError((err as Error).message); },
    );
    return () => { live = false; };
  }, [repo, connected]);
  return { data, error };
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return <section className="proj-section"><h3>{title}</h3>{children}</section>;
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/**
 * The right-hand column of Team: the project the team works in, with its repo, branches,
 * what's in progress, each agent's context and tokens, and the GitHub status.
 */
export function ProjectPanel({ projects, agents, messages, github }: {
  projects: Project[]; agents: Agent[]; messages: ChatMessage[]; github: GitHubStatus | null;
}) {
  const [picked, setPicked] = useState<string | null>(null);
  const project = projects.find((p) => p.path === picked) ?? projects.find((p) => p.agents.length > 0 && p.git) ?? projects[0];
  const g = project?.git ?? null;
  const activity = useRepoActivity(g?.repo, Boolean(github?.connected));
  if (!project) return null;

  const mine = agents.filter((a) => project.agents.includes(a.id));
  const working = messages.filter((m) => m.kind === "task" && m.status === "running" && project.agents.includes(m.from));
  const waiting = messages.filter((m) => m.kind === "approval" && m.status === "pending" && project.agents.includes(m.from)).length;
  const total = mine.reduce((t, a) => ({
    tokens: t.tokens + (a.usage ? a.usage.inputTokens + a.usage.outputTokens : 0),
    cost: t.cost + (a.usage?.costUsd ?? 0),
  }), { tokens: 0, cost: 0 });

  return (
    <aside className="proj" aria-label="Project details">
      <div className="proj-head">
        {projects.length > 1 ? (
          <select value={project.path} onChange={(e) => setPicked(e.target.value)} aria-label="Project">
            {projects.map((p) => <option key={p.path} value={p.path}>{p.name}{p.hub ? " (Meshora)" : ""}</option>)}
          </select>
        ) : <b>{project.name}</b>}
        <div className="mono muted proj-path" title={project.path}>{project.shortPath}</div>
      </div>

      <Section title="Repository">
        {!g ? <p className="muted">Not a git repository.</p> : (
          <>
            <dl className="proj-props">
              <dt>Branch</dt>
              <dd><span className="mono">{g.branch}</span>{g.upstream && <span className="muted"> → {g.upstream}</span>}</dd>
              <dt>Status</dt>
              <dd>
                {g.changes === 0 ? <span className="ok-text">Clean</span> : <span className="warn-text">{plural(g.changes, "changed file", "changed files")}</span>}
                {g.ahead > 0 && <span> · {g.ahead} to push</span>}
                {g.behind > 0 && <span> · {g.behind} to pull</span>}
              </dd>
              {g.lastCommit && <><dt>Last commit</dt><dd><span className="mono muted">{g.lastCommit.hash}</span> {g.lastCommit.subject} <span className="muted" title={new Date(g.lastCommit.when).toLocaleString()}>· {ago(g.lastCommit.when)}</span></dd></>}
              {g.repo && <><dt>GitHub</dt><dd><a href={`#/github/${g.repo}`}>{g.repo}</a></dd></>}
            </dl>
            {(project.agentBranches ?? []).length > 0 && (
              <ul className="proj-list proj-agent-branches" aria-label="Agents' branches">
                {project.agentBranches!.map((b) => (
                  <li key={b.agent} title={`@${b.agent} works in its own worktree on ${b.branch}`}>
                    <span className="mono">{b.branch}</span>{" "}
                    <span className="muted">
                      {b.ahead > 0 ? `${plural(b.ahead, "commit", "commits")} ahead` : "nothing committed yet"}
                      {b.changes > 0 && ` · ${plural(b.changes, "changed file", "changed files")}`}
                    </span>
                  </li>
                ))}
              </ul>
            )}
            {g.branches.length > 1 && (
              <div className="row proj-branches" aria-label="Branches">{g.branches.map((b) => <Tag key={b}>{b === g.branch ? <b>{b}</b> : b}</Tag>)}</div>
            )}
          </>
        )}
      </Section>

      <Section title="In progress">
        {working.length === 0 && waiting === 0 && <p className="muted">No agent is working here.</p>}
        {working.length > 0 && (
          <ul className="proj-list">
            {working.map((m) => (
              <li key={m.id}><b>@{m.from}</b> <span className="proj-task">{m.text}</span></li>
            ))}
          </ul>
        )}
        {waiting > 0 && <p className="warn-text">{plural(waiting, "request waits", "requests wait")} for your Allow.</p>}
        {g?.repo && github?.connected && (
          activity.error ? <p className="error-text">{activity.error}</p>
            : !activity.data ? <p className="muted">Asking GitHub…</p>
            : (
              <>
                <p>
                  <a href={`#/github/${g.repo}`}>{plural(activity.data.pulls.length, "open pull request", "open pull requests")}</a>
                  {" · "}<span>{plural(activity.data.issues.length, "open issue", "open issues")}</span>
                </p>
                {activity.data.pulls.length > 0 && (
                  <ul className="proj-list">
                    {activity.data.pulls.slice(0, 4).map((p) => (
                      <li key={p.number}><span className="mono muted">#{p.number}</span> {p.title} <span className="muted mono">{p.head}</span></li>
                    ))}
                  </ul>
                )}
              </>
            )
        )}
      </Section>

      <Section title="Context and tokens">
        {mine.length === 0 ? <p className="muted">No agent works in this folder.</p> : (
          <table className="proj-table">
            <thead><tr><th>Agent</th><th title="What it carries into its next task">Context</th><th>Tokens</th><th>Cost</th></tr></thead>
            <tbody>
              {mine.map((a) => (
                <tr key={a.id}>
                  <td>@{a.id}{!a.sessionId && <span className="muted" title="Starts its next task without memory"> · fresh</span>}</td>
                  <td>{a.usage?.context ? tokens(a.usage.context) : "—"}</td>
                  <td>{a.usage ? tokens(a.usage.inputTokens + a.usage.outputTokens) : "—"}</td>
                  <td>{a.usage ? usd(a.usage.costUsd) : "—"}</td>
                </tr>
              ))}
            </tbody>
            {mine.length > 1 && <tfoot><tr><td>Total</td><td /><td>{tokens(total.tokens)}</td><td>{usd(total.cost)}</td></tr></tfoot>}
          </table>
        )}
      </Section>

      <Section title="Status">
        <dl className="proj-props">
          <dt>GitHub</dt>
          <dd>{github === null ? "…" : github.connected ? <span className="ok-text">@{github.login}</span> : <a href="#/secrets">Not connected</a>}</dd>
          <dt>Agents</dt>
          <dd>{mine.length} here · {agents.filter((a) => a.running).length} working in all</dd>
        </dl>
      </Section>
    </aside>
  );
}
