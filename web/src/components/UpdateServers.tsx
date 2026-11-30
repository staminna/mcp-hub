import { useState } from "react";
import { api, type UpdateEvent, type UpdateItem } from "../api.ts";
import { useToast } from "../toast.tsx";
import { Spinner } from "./ui.tsx";

const what = (i: UpdateItem) =>
  i.action === "repin" ? `${i.current} → ${i.latest}, pinned in the hub` : `${i.current} → ${i.latest}, from the ${i.action === "clear-npx-cache" ? "npx" : "uvx"} cache`;

type Step = { ok: boolean; message: string };

/**
 * "Update servers": checks npm and PyPI, shows what has a newer version, and on confirm
 * updates them one by one with a progress bar. Running copies are stopped so the editors
 * start the new version.
 */
export function UpdateServers({ onDone }: { onDone?: () => void }) {
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<UpdateItem[] | null>(null);
  const [steps, setSteps] = useState<Record<string, Step>>({});
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [result, setResult] = useState<Extract<UpdateEvent, { type: "done" }> | null>(null);

  const check = async () => {
    setOpen(true);
    setItems(null);
    setSteps({});
    setProgress(null);
    setResult(null);
    try {
      setItems((await api.checkUpdates()).filter((i) => i.action));
    } catch (err) {
      setOpen(false);
      toast.error("Couldn't check for updates", (err as Error).message);
    }
  };

  const run = async (todo: UpdateItem[]) => {
    setProgress({ done: 0, total: todo.length });
    try {
      await api.runUpdates(todo.map((i) => i.id), (e) => {
        if (e.type === "start") setProgress({ done: 0, total: e.total });
        else if (e.type === "step") {
          setSteps((s) => ({ ...s, [e.id]: { ok: e.ok, message: e.message } }));
          setProgress((p) => ({ done: e.index, total: p!.total }));
        } else {
          setResult(e);
          onDone?.(); // pins may have changed: the page shows them again
        }
      });
    } catch (err) {
      toast.error("The update stopped", (err as Error).message);
      setProgress(null);
    }
  };

  const busy = progress !== null && result === null;
  const stopping = items?.reduce((n, i) => n + i.running, 0) ?? 0;

  return (
    <>
      <button className="btn btn-ghost" onClick={check} disabled={open}>Update servers</button>
      {open && (
        <div className="overlay" role="dialog" aria-label="Update servers">
          <div className="dialog">
            <h2>Update servers</h2>
            {!items ? (
              <p className="muted row"><Spinner /> Checking npm, PyPI and what's running…</p>
            ) : items.length === 0 ? (
              <p>Everything is up to date.</p>
            ) : (
              <>
                {!progress && (
                  <p className="muted">
                    {items.length} with a newer version. Updating stops {stopping} running {stopping === 1 ? "copy" : "copies"}; your editors
                    start them again with the new version (if one doesn't, reconnect it there).
                  </p>
                )}
                {progress && (
                  <div className="progress-line">
                    <progress value={progress.done} max={progress.total} aria-label="Progress" />
                    <span className="muted">{progress.done} of {progress.total}</span>
                  </div>
                )}
                <ul className="update-list">
                  {items.map((i) => {
                    const step = steps[i.id];
                    return (
                      <li key={i.id}>
                        <span className={step ? (step.ok ? "ok" : "bad") : "muted"}>{step ? (step.ok ? "✓" : "✗") : "↑"}</span>
                        <span className="mono">{i.name}</span>
                        <span className={step && !step.ok ? "error-text" : "muted"}>{step ? step.message : what(i)}</span>
                      </li>
                    );
                  })}
                </ul>
                {result && (
                  <p>
                    {result.updated} updated, {result.failed} failed, {result.stopped} stopped{result.synced ? ", editors synced" : ""}.
                  </p>
                )}
              </>
            )}
            <div className="row dialog-actions">
              {items && items.length > 0 && !progress && (
                <button className="btn btn-primary" onClick={() => run(items)}>Update {items.length} {items.length === 1 ? "server" : "servers"}</button>
              )}
              <button className="btn btn-ghost" onClick={() => setOpen(false)} disabled={busy}>{result || !items?.length ? "Close" : "Cancel"}</button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
