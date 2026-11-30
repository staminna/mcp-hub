import { useState } from "react";
import { api, type CostReport } from "../api.ts";
import { useToast } from "../toast.tsx";
import { useApi } from "../useApi.ts";
import { Loading, PageHeader, Spinner } from "../components/ui.tsx";
import { tokens, usd } from "../components/ProjectPanel.tsx";

const PERIODS = [7, 30, 90];
const tok = (s: { inputTokens: number; outputTokens: number }) => tokens(s.inputTokens + s.outputTokens);
const shortDay = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString([], { weekday: "short", day: "numeric" });

/** "+20% on the 7 days before", or nothing when there's nothing to compare with. */
function change(r: CostReport): string | null {
  if (r.previous.costUsd <= 0) return null;
  const pct = Math.round((r.total.costUsd / r.previous.costUsd - 1) * 100);
  return `${pct >= 0 ? "+" : "−"}${Math.abs(pct)}% on the ${r.days} days before`;
}

function Slack({ days }: { days: number }) {
  const toast = useToast();
  const slack = useApi(api.slack, "Couldn't read the Slack settings");
  const [busy, setBusy] = useState(false);
  if (!slack.data) return null;
  const s = slack.data;
  const act = async (fn: () => Promise<unknown>, done: string, failed: string) => {
    setBusy(true);
    try {
      await fn();
      toast.success(done);
      await slack.reload();
    } catch (err) {
      toast.error(failed, (err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="panel slack" aria-label="Slack">
      <h2 className="panel-title">Slack</h2>
      {!s.configured ? (
        <p className="muted">
          {s.error ?? <>Post this report to a Slack channel. In Slack, create an app with an <b>Incoming Webhook</b> for the channel (free on every Slack plan), then add its URL as <code>SLACK_WEBHOOK_URL</code> on the <a href="#/secrets">Secrets</a> page.</>}
        </p>
      ) : (
        <>
          <p className="muted">Posts the numbers above as text to the channel of <code>SLACK_WEBHOOK_URL</code>. Nothing else is sent.</p>
          <div className="row">
            <button className="btn btn-primary btn-sm" disabled={busy} onClick={() => act(() => api.sendReport(days), "Posted to Slack", "Couldn't post to Slack")}>
              {busy && <Spinner />} Post the last {days} days now
            </button>
            <label className="check">
              <button type="button" role="switch" className="switch" aria-checked={s.weekly} aria-label="Every Monday" disabled={busy}
                onClick={() => act(() => api.setWeekly(!s.weekly), s.weekly ? "Weekly report off" : "Weekly report on", "Couldn't change it")}><span /></button>
              <span>Every Monday at 9:00, while Meshora runs</span>
            </label>
            {s.lastSent && <span className="muted">Last weekly post: {s.lastSent}</span>}
          </div>
        </>
      )}
    </section>
  );
}

export function Costs() {
  const [days, setDays] = useState(7);
  const report = useApi(() => api.report(days), "Couldn't load the costs", [days]);
  const r = report.data;
  if (!r) return <Loading label="Adding up the agents' costs…" />;
  const max = Math.max(...r.byDay.map((d) => d.costUsd), 0);
  const diff = change(r);

  return (
    <div className="page page-wide">
      <PageHeader
        title="Costs"
        subtitle={<>What the Team agents spent: tokens and cost per agent and per project.{r.since ? <> Counted since {new Date(r.since).toLocaleDateString()}.</> : null} Costs are Claude's own estimates.</>}
        actions={
          <div className="tabs costs-period" role="tablist" aria-label="Period">
            {PERIODS.map((d) => (
              <button key={d} role="tab" aria-selected={days === d} className={`tab${days === d ? " active" : ""}`} onClick={() => setDays(d)}>{d} days</button>
            ))}
          </div>
        }
      />

      <section className="xray-card" aria-label="Summary">
        <div className="figures">
          <div><b>{usd(r.total.costUsd)}</b><span>in the last {r.days} days{diff && <>, {diff}</>}</span></div>
          <div><b>{tok(r.total)}</b><span>tokens ({tokens(r.total.inputTokens)} read, {tokens(r.total.outputTokens)} written)</span></div>
          <div><b>{r.total.tasks}</b><span>{r.total.tasks === 1 ? "task" : "tasks"} by {r.byAgent.length} {r.byAgent.length === 1 ? "agent" : "agents"}</span></div>
          <div><b>{r.total.tasks ? usd(r.total.costUsd / r.total.tasks) : "—"}</b><span>per task on average</span></div>
        </div>
        {r.days <= 31 && (
          <div className="cost-days" aria-label="Cost per day">
            {r.byDay.map((d) => (
              <div key={d.day} className="cost-day" title={`${d.day}: ${usd(d.costUsd)}, ${tokens(d.tokens)} tokens`}>
                <div className="cost-bar"><i style={{ height: `${max ? Math.max(2, (d.costUsd / max) * 100) : 0}%` }} /></div>
                {r.days <= 7 && <span>{shortDay(d.day)}</span>}
              </div>
            ))}
          </div>
        )}
      </section>

      {r.total.tasks === 0 ? (
        <p className="muted">No agent tasks in the last {r.days} days. Give an agent a task in <a href="#/team">#team</a> and its cost shows up here.</p>
      ) : (
        <>
          <h2 className="section-title">By agent</h2>
          <div className="table-wrap">
            <table className="xray-table">
              <thead><tr><th>Agent</th><th className="num">Tasks</th><th className="num">Tokens</th><th className="num">Cost</th><th className="num">Share</th></tr></thead>
              <tbody>
                {r.byAgent.map((a) => (
                  <tr key={a.agent}>
                    <td className="mono">@{a.agent}</td>
                    <td className="num">{a.tasks}</td>
                    <td className="num">{tok(a)}</td>
                    <td className="num">{usd(a.costUsd)}</td>
                    <td className="num">{r.total.costUsd ? `${Math.round((a.costUsd / r.total.costUsd) * 100)}%` : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <h2 className="section-title">By project</h2>
          <div className="table-wrap">
            <table className="xray-table">
              <thead><tr><th>Project</th><th>Agents</th><th className="num">Tasks</th><th className="num">Tokens</th><th className="num">Cost</th></tr></thead>
              <tbody>
                {r.byProject.map((p) => (
                  <tr key={p.project}>
                    <td><b>{p.name}</b> <span className="mono muted">{p.shortPath}</span></td>
                    <td className="mono">{p.agents.map((a) => `@${a}`).join(", ")}</td>
                    <td className="num">{p.tasks}</td>
                    <td className="num">{tok(p)}</td>
                    <td className="num">{usd(p.costUsd)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      <Slack days={days} />
    </div>
  );
}
