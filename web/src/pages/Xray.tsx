import { useState } from "react";
import { api, type TargetName, type XrayCost, type XrayRisk } from "../api.ts";
import { useToast } from "../toast.tsx";
import { useApi } from "../useApi.ts";
import { Empty, Loading, PageHeader, Spinner, Tag } from "../components/ui.tsx";
import { UpdateServers } from "../components/UpdateServers.tsx";
import { cardSvg, count, downloadCard, shareText, some, summarise } from "../xray.ts";

const WHY: Record<XrayRisk["kind"], (r: XrayRisk) => string> = {
  "hub-file": () => "mcp-hub.json is meant to be shared, so keys belong in .env.",
  "open-file": () => "Other users of this Mac can read this file.",
  "project-file": (r) => r.tracked
    ? "Git tracks this file, so the keys travel with the repo. Take them out and replace them: the old ones stay in the history."
    : "A project file with keys in it: easy to commit by accident.",
};

export function Xray() {
  const toast = useToast();
  const report = useApi(api.xray, "Couldn't read this Mac's setup");
  const [costs, setCosts] = useState<Record<string, XrayCost> | null>(null);
  const [measuring, setMeasuring] = useState(false);
  const [fixing, setFixing] = useState<string | null>(null);

  const measure = async () => {
    setMeasuring(true);
    try {
      setCosts(await api.xrayCost());
    } catch (err) {
      toast.error("Couldn't measure", (err as Error).message);
    } finally {
      setMeasuring(false);
    }
  };

  // Each fix is something the hub already does safely; the report is read again afterwards
  const fix = async (key: string, run: () => Promise<string>) => {
    setFixing(key);
    try {
      toast.success("Fixed", await run());
      await report.reload();
    } catch (err) {
      toast.error("Couldn't fix it", (err as Error).message);
    } finally {
      setFixing(null);
    }
  };
  const secure = (editor: TargetName, path: string) =>
    fix(path, async () => { await api.secureFile(editor); return `${path} can now be read only by you.`; });
  const moveKeys = (path: string) =>
    fix(path, async () => { const { moved } = await api.moveKeys(); return `Moved to .env: ${moved.join(", ")}`; });
  const moveProjectKeys = (path: string) =>
    fix(path, async () => {
      const r = await api.moveProjectKeys(path);
      const rotate = r.tracked ? " Git still has the old values in its history: replace those keys at each service." : "";
      return `Moved ${r.moved.join(", ")} to ${r.envPath}. ${r.note}${rotate}`;
    });

  if (!report.data) return <Loading label="Reading editors and sessions…" />;
  const r = report.data;
  const s = summarise(r, costs);
  const label = (name: TargetName) => r.editors.find((e) => e.name === name)?.label ?? name;

  if (r.servers.length === 0) {
    return (
      <div className="page page-wide">
        <PageHeader title="X-ray" subtitle="What this Mac's editors have, what you used, and what's at risk." />
        <Empty title="No MCP servers in any editor on this Mac" action={<a className="btn btn-ghost" href="#/discover">Find servers</a>} />
      </div>
    );
  }

  const copy = async () => {
    await navigator.clipboard.writeText(shareText(s, r.days));
    toast.success("Copied", "Numbers only: no server names, paths or keys.");
  };
  const download = () => downloadCard(cardSvg(s, r.days)).catch((err: Error) => toast.error("Couldn't save the card", err.message));

  return (
    <div className="page page-wide">
      <PageHeader title="X-ray"
        subtitle={`What this Mac's editors have and what you used, from ${some(r.sessions, "Claude Code session")} in the last ${some(r.days, "day")}. Nothing changes until you click a fix.`}
        actions={<>
          <UpdateServers />
          <button className="btn btn-ghost" onClick={measure} disabled={measuring}>{measuring && <Spinner />} {costs ? "Measure again" : "Measure cost"}</button>
        </>} />

      <section className="xray-card" aria-label="Summary">
        <div className="figures">
          <div><b>{some(s.servers, "server")}</b><span>in {some(s.editors, "editor")}</span></div>
          <div><b>{s.used} of {s.servers}</b><span>used in the last {some(r.days, "day")}</span></div>
          <div>
            {s.tokens === undefined ? (
              <><b className="muted">?</b><span>{measuring ? "Starting each server to read its tools…" : "tokens in every conversation: not measured yet"}</span></>
            ) : (
              <><b>~{count(s.tokens)}</b><span>tokens in every conversation, ~{count(s.unusedTokens!)} for servers not used</span></>
            )}
          </div>
          <div><b className={s.keysAtRisk ? "bad" : ""}>{some(s.keysAtRisk, "key")}</b><span>at risk</span></div>
        </div>
        <div className="row card-share">
          <button className="btn btn-ghost btn-sm" onClick={copy}>Copy as text</button>
          <button className="btn btn-ghost btn-sm" onClick={download}>Download card</button>
          <span className="muted">Numbers only. Token counts are estimates (4 characters each).</span>
        </div>
      </section>

      <h2 className="section-title">Servers</h2>
      <div className="table-wrap">
        <table className="xray-table">
          <thead>
            <tr><th>Server</th><th>In</th><th className="num">Calls</th><th className="num">Projects</th><th>Last used</th><th className="num">Tools take</th></tr>
          </thead>
          <tbody>
            {r.servers.map((x) => {
              const c = costs?.[x.id];
              return (
                <tr key={x.id} className={x.calls === 0 ? "unused" : ""}>
                  <td>
                    {x.inHub ? <a className="mono" href={`#/server/${encodeURIComponent(x.id)}`}>{x.name}</a> : <span className="mono">{x.name}</span>}
                    {!x.inHub && <Tag>not in the hub</Tag>}
                  </td>
                  <td className="muted">{x.editors.map(label).join(", ")}</td>
                  <td className="num">{x.calls ? count(x.calls) : <Tag>not used</Tag>}</td>
                  <td className="num">{x.projects || ""}</td>
                  <td>{x.lastUsed ?? ""}</td>
                  <td className="num">
                    {!c ? "" : "tokens" in c
                      ? <span title={some(c.tools, "tool")}>~{count(c.tokens)}</span>
                      : <span className="error-text" title={c.error}>not measured</span>}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {s.unused > 0 && (
        <p className="muted note">
          Switching a server off in the hub stops it being synced. An editor that already has it keeps it, and keeps loading its tools, until you take it out of that editor's file.
        </p>
      )}

      <h2 className="section-title">Keys at risk</h2>
      {r.risks.length === 0 ? <p className="muted">No literal keys found where they could leak.</p> : (
        <ul className="risks">
          {r.risks.map((risk) => (
            <li key={risk.path}>
              <div className="min0">
                <div className="mono wrap">{risk.path}</div>
                <div className="muted">{WHY[risk.kind](risk)}</div>
                <div className="mono wrap keys">{risk.keys.join(", ")}</div>
              </div>
              {risk.kind === "open-file" && (
                <button className="btn btn-ghost btn-sm" disabled={fixing !== null} onClick={() => secure(risk.editor!, risk.path)}>
                  {fixing === risk.path && <Spinner />} Close to other users
                </button>
              )}
              {risk.kind === "project-file" && (
                <button className="btn btn-ghost btn-sm" disabled={fixing !== null} onClick={() => moveProjectKeys(risk.path)}>
                  {fixing === risk.path && <Spinner />} Move keys to .env
                </button>
              )}
              {risk.kind === "hub-file" && (
                <button className="btn btn-ghost btn-sm" disabled={fixing !== null} onClick={() => moveKeys(risk.path)}>
                  {fixing === risk.path && <Spinner />} Move to .env
                </button>
              )}
            </li>
          ))}
        </ul>
      )}

      <h2 className="section-title">Editors</h2>
      <ul className="risks">
        {r.editors.map((e) => (
          <li key={e.name}>
            <div className="min0">
              <div>{e.label} <span className="mono muted wrap">{e.path}</span></div>
              {e.error ? <div className="error-text">{e.error}</div> : (
                <div className="muted">
                  {some(e.servers, "server")}. {e.pending ? `A sync would still change ${e.pending}.` : "Nothing for a sync to change."}
                  {e.unmanaged > 0 && ` ${e.unmanaged} not managed by the hub.`}
                </div>
              )}
            </div>
            {e.pending > 0 && <a className="btn btn-ghost btn-sm" href="#/diff">Review changes</a>}
          </li>
        ))}
      </ul>
    </div>
  );
}
