import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { api, type Comment, type GitHubStatus, type Issue, type ItemState, type PullRequest, type RepoName } from "../api.ts";
import { navigate } from "../router.ts";
import { useToast } from "../toast.tsx";
import { useApi } from "../useApi.ts";
import { ConfirmButton, Empty, Loading, PageHeader, Spinner, Tag } from "../components/ui.tsx";
import { Markdown } from "../components/Markdown.tsx";

type Kind = "issues" | "pulls";
const when = (at: string) => new Date(at).toLocaleDateString([], { day: "numeric", month: "short", year: "numeric" });
const REPO = /^[\w.-]+\/[\w.-]+$/;

const SOURCE: Record<NonNullable<GitHubStatus["source"]>, string> = {
  ".env": "GITHUB_TOKEN in .env",
  environment: "GITHUB_TOKEN in the environment",
  gh: "the GitHub CLI login",
};

/** Run an action with a busy flag; failures become a toast. Returns whether it worked. */
function useAction() {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const run = async (fn: () => Promise<unknown>, done: string | null, failed: string): Promise<boolean> => {
    setBusy(true);
    try {
      await fn();
      if (done) toast.success(done);
      return true;
    } catch (err) {
      toast.error(failed, (err as Error).message);
      return false;
    } finally {
      setBusy(false);
    }
  };
  return { busy, run };
}

function State({ item }: { item: Issue | PullRequest }) {
  const pr = "merged" in item;
  const text = pr && item.merged ? "Merged" : pr && item.draft && item.state === "open" ? "Draft" : item.state === "open" ? "Open" : "Closed";
  return <span className={`gh-state gh-${text.toLowerCase()}`}>{text}</span>;
}

/** Title and body, for a new item or an edit. */
function TextForm({ title: t0 = "", body: b0 = "", submit, onCancel, children, label }: {
  title?: string; body?: string; label: string; children?: ReactNode;
  submit: (title: string, body: string) => Promise<boolean>; onCancel: () => void;
}) {
  const [title, setTitle] = useState(t0);
  const [body, setBody] = useState(b0);
  const [busy, setBusy] = useState(false);
  const save = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    const ok = await submit(title, body);
    setBusy(false);
    if (ok) onCancel();
  };
  return (
    <form className="form gh-form" onSubmit={save}>
      <label className="field"><span>Title</span><input value={title} onChange={(e) => setTitle(e.target.value)} autoFocus /></label>
      {children}
      <label className="field"><span>Description</span><textarea value={body} onChange={(e) => setBody(e.target.value)} rows={6} placeholder="Markdown works here" /></label>
      <div className="form-actions">
        <button type="button" className="btn btn-ghost" onClick={onCancel}>Cancel</button>
        <button className="btn btn-primary" disabled={busy || !title.trim()}>{busy && <Spinner />} {label}</button>
      </div>
    </form>
  );
}

function NewPull({ repo, onDone }: { repo: string; onDone: (created: boolean) => void }) {
  const branches = useApi(() => api.branches(repo), "Couldn't load the branches", [repo]);
  const info = useApi(() => api.repo(repo), "Couldn't load the repo", [repo]);
  const { run } = useAction();
  const [head, setHead] = useState("");
  const [base, setBase] = useState("");
  const [draft, setDraft] = useState(false);
  const names = branches.data ?? [];
  const target = base || info.data?.defaultBranch || "";
  const from = head || names.find((b) => b !== target) || "";
  return (
    <TextForm label="Open pull request" onCancel={() => onDone(false)}
      submit={(title, body) => run(() => api.createPull(repo, { title, body, head: from, base: target, draft }), "Pull request opened", "Couldn't open the pull request")
        .then((ok) => { if (ok) onDone(true); return false; })}>
      <div className="row gh-branches">
        <label className="field"><span>Merge</span>
          <select value={from} onChange={(e) => setHead(e.target.value)} aria-label="Branch to merge">
            {names.map((b) => <option key={b}>{b}</option>)}
          </select>
        </label>
        <span className="muted">into</span>
        <label className="field"><span>Base</span>
          <select value={target} onChange={(e) => setBase(e.target.value)} aria-label="Base branch">
            {names.map((b) => <option key={b}>{b}</option>)}
          </select>
        </label>
        <label className="check"><input type="checkbox" checked={draft} onChange={(e) => setDraft(e.target.checked)} /><span>Draft</span></label>
      </div>
    </TextForm>
  );
}

function Detail({ repo, kind, item, onChanged }: { repo: string; kind: Kind; item: Issue | PullRequest; onChanged: () => void }) {
  const { busy, run } = useAction();
  const comments = useApi(() => api.comments(repo, item.number), "Couldn't load the comments", [repo, item.number]);
  const pr = useApi(() => (kind === "pulls" ? api.pull(repo, item.number) : Promise.resolve(null)), "Couldn't load the pull request", [repo, item.number, kind]);
  const [editing, setEditing] = useState(false);
  const [reply, setReply] = useState("");
  const [method, setMethod] = useState<"merge" | "squash" | "rebase">("squash");
  const p = pr.data;
  const update = kind === "pulls" ? api.updatePull : api.updateIssue;
  const what = kind === "pulls" ? "pull request" : "issue";

  if (editing) {
    return (
      <TextForm title={item.title} body={item.body} label="Save" onCancel={() => setEditing(false)}
        submit={(title, body) => run(() => update(repo, item.number, { title, body }), "Saved", `Couldn't save the ${what}`).then((ok) => { if (ok) onChanged(); return ok; })} />
    );
  }
  const send = async (e: FormEvent) => {
    e.preventDefault();
    if (await run(() => api.comment(repo, item.number, reply), null, "Couldn't comment")) {
      setReply("");
      comments.reload();
      onChanged();
    }
  };
  const setState = (state: "open" | "closed") =>
    run(() => update(repo, item.number, { state }), state === "closed" ? "Closed" : "Reopened", `Couldn't change the ${what}`).then((ok) => ok && onChanged());

  return (
    <div className="gh-detail">
      {p && (
        <div className="row muted gh-pr-line">
          <span className="mono">{p.head}</span> → <span className="mono">{p.base}</span>
          {p.changedFiles !== undefined && <span>{p.changedFiles} files, <span className="ok-text">+{p.additions}</span> <span className="error-text">−{p.deletions}</span></span>}
          {p.state === "open" && <span>{p.mergeable === false ? "Has conflicts" : p.mergeable ? "Can merge" : "Checking whether it can merge…"}</span>}
        </div>
      )}
      {item.body ? <Markdown source={item.body} /> : <p className="muted">No description.</p>}
      <ul className="gh-comments">
        {(comments.data ?? []).map((c: Comment) => (
          <li key={c.id}><div className="muted"><b>@{c.author}</b> · {when(c.createdAt)}</div><Markdown source={c.body} /></li>
        ))}
      </ul>
      <form className="gh-reply" onSubmit={send}>
        <textarea value={reply} onChange={(e) => setReply(e.target.value)} rows={2} aria-label="Comment" placeholder="Leave a comment" />
        <button className="btn btn-sm" disabled={busy || !reply.trim()}>Comment</button>
      </form>
      <div className="row">
        <button className="btn btn-ghost btn-sm" onClick={() => setEditing(true)}>Edit</button>
        {!("merged" in item && item.merged) && (item.state === "open"
          ? <button className="btn btn-ghost btn-sm" disabled={busy} onClick={() => setState("closed")}>Close {what}</button>
          : <button className="btn btn-ghost btn-sm" disabled={busy} onClick={() => setState("open")}>Reopen</button>)}
        {p && p.state === "open" && !p.merged && (
          <>
            <span className="spacer" />
            <select className="gh-method" value={method} onChange={(e) => setMethod(e.target.value as typeof method)} aria-label="How to merge">
              <option value="squash">Squash and merge</option>
              <option value="merge">Create a merge commit</option>
              <option value="rebase">Rebase and merge</option>
            </select>
            <ConfirmButton className="btn btn-primary btn-sm" confirmLabel={`Merge into ${p.base}`} disabled={busy || p.draft}
              onConfirm={() => run(() => api.merge(repo, item.number, method), "Merged", "Couldn't merge").then((ok) => ok && onChanged())}>Merge</ConfirmButton>
          </>
        )}
        {kind === "issues" && (
          <>
            <span className="spacer" />
            <ConfirmButton className="btn btn-danger btn-sm" confirmLabel={`Delete #${item.number} for good`} label={`Delete issue #${item.number}`}
              onConfirm={() => run(() => api.deleteIssue(repo, item.number), "Issue deleted", "Couldn't delete the issue").then((ok) => ok && onChanged())}>Delete</ConfirmButton>
          </>
        )}
      </div>
    </div>
  );
}

function Items({ repo, kind }: { repo: string; kind: Kind }) {
  const [state, setState] = useState<ItemState>("open");
  const [open, setOpen] = useState<number | null>(null);
  const [adding, setAdding] = useState(false);
  const { run } = useAction();
  const list = useApi<(Issue | PullRequest)[]>(() => (kind === "pulls" ? api.pulls(repo, state) : api.issues(repo, state)), `Couldn't load the ${kind === "pulls" ? "pull requests" : "issues"}`, [repo, kind, state]);
  useEffect(() => { setOpen(null); setAdding(false); }, [repo, kind]);

  return (
    <>
      <div className="row gh-toolbar">
        <select value={state} onChange={(e) => setState(e.target.value as ItemState)} aria-label="Show">
          <option value="open">Open</option><option value="closed">Closed</option><option value="all">All</option>
        </select>
        <button className="btn btn-ghost btn-sm" onClick={() => list.reload()}>Refresh</button>
        <span className="spacer" />
        {!adding && <button className="btn btn-primary btn-sm" onClick={() => setAdding(true)}>{kind === "pulls" ? "New pull request" : "New issue"}</button>}
      </div>
      {adding && (kind === "pulls"
        ? <NewPull repo={repo} onDone={(created) => { setAdding(false); if (created) list.reload(); }} />
        : <TextForm label="Create issue" onCancel={() => setAdding(false)}
            submit={(title, body) => run(() => api.createIssue(repo, { title, body }), "Issue created", "Couldn't create the issue").then((ok) => { if (ok) list.reload(); return ok; })} />)}
      {!list.data && !list.error && <Loading label="Asking GitHub…" />}
      {list.error && <p className="error-text">{list.error}</p>}
      {list.data && (
        <ul className="gh-list">
          {list.data.length === 0 && <li className="muted gh-item">Nothing {state === "all" ? "here" : state} yet.</li>}
          {list.data.map((item) => (
            <li key={item.number} className={`gh-item${open === item.number ? " open" : ""}`}>
              <button className="gh-row" aria-expanded={open === item.number} onClick={() => setOpen(open === item.number ? null : item.number)}>
                <State item={item} />
                <span className="gh-title">{item.title}</span>
                <span className="muted mono">#{item.number}</span>
                {item.labels.map((l) => <Tag key={l}>{l}</Tag>)}
                <span className="spacer" />
                <span className="muted gh-meta">@{item.author} · {when(item.updatedAt)}{item.comments > 0 && <> · {item.comments} 💬</>}</span>
              </button>
              {open === item.number && <Detail repo={repo} kind={kind} item={item} onChanged={() => list.reload()} />}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

export function GitHub({ repo: fromRoute }: { repo?: string }) {
  const toast = useToast();
  const status = useApi(api.githubStatus, "Couldn't reach GitHub");
  const projects = useApi(api.projects, "Couldn't load the projects");
  const [kind, setKind] = useState<Kind>("issues");
  const [typed, setTyped] = useState("");
  const [mine, setMine] = useState<RepoName[]>([]);
  const signedIn = Boolean(status.data?.connected);
  // Every repo the account can reach, asked for once GitHub says who is signed in
  useEffect(() => {
    if (!signedIn) return;
    api.myRepos().then(setMine, (err: Error) => toast.error("Couldn't list your repositories", err.message));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signedIn]);
  const known = [...new Set((projects.data ?? []).map((p) => p.git?.repo).filter((r): r is string => Boolean(r)))];
  const others = mine.filter((r) => !known.includes(r.fullName));
  const listed = [...known, ...others.map((r) => r.fullName)];
  const repo = fromRoute ?? known[0];
  const option = (name: string, isPrivate = false) => <option key={name} value={name}>{name}{isPrivate ? " (private)" : ""}</option>;

  if (!status.data || !projects.data) return <Loading label="Connecting to GitHub…" />;
  const s = status.data;

  return (
    <div className="page page-wide">
      <PageHeader title="GitHub"
        subtitle={s.connected
          ? <>Issues and pull requests of your projects and of every repo your account can reach, signed in as <b>@{s.login}</b> through {SOURCE[s.source!]}. Writes go to GitHub straight away.</>
          : <>Not connected. Add <code>GITHUB_TOKEN</code> on the Secrets page, or run <code>gh auth login</code>, then reload.{s.error && <> ({s.error})</>}</>} />
      <form className="row gh-repo" onSubmit={(e) => { e.preventDefault(); if (REPO.test(typed.trim())) navigate(`/github/${typed.trim()}`); }}>
        {listed.length > 0 && (
          <select value={listed.includes(repo ?? "") ? repo : ""} onChange={(e) => navigate(`/github/${e.target.value}`)} aria-label="Your repositories">
            {!listed.includes(repo ?? "") && <option value="">{repo ? "Other repo" : "Pick a repo"}</option>}
            {known.length > 0 && others.length > 0 ? <optgroup label="Your projects">{known.map((r) => option(r))}</optgroup> : known.map((r) => option(r))}
            {others.length > 0 && <optgroup label="On GitHub">{others.map((r) => option(r.fullName, r.private))}</optgroup>}
          </select>
        )}
        <input className="mono" value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="owner/repo" aria-label="Repository" list="gh-repos" />
        <datalist id="gh-repos">{listed.map((r) => <option key={r} value={r} />)}</datalist>
        <button className="btn btn-ghost btn-sm" disabled={!REPO.test(typed.trim())}>Open</button>
        {repo && <a className="muted" href={`https://github.com/${repo}`} target="_blank" rel="noreferrer">github.com/{repo} ↗</a>}
      </form>
      {!s.connected ? (
        <Empty title="Connect GitHub first">
          Meshora uses <code>GITHUB_TOKEN</code> from <code>.env</code> (set it on the <a href="#/secrets">Secrets</a> page), or your
          GitHub CLI login if you've run <code>gh auth login</code>. The token stays on this machine; the page never sees it.
        </Empty>
      ) : !repo ? (
        <Empty title="No GitHub repo yet">None of your projects has a GitHub remote. {mine.length > 0 ? "Pick one of your repositories above, or type one as owner/name." : "Type a repo as owner/name above."}</Empty>
      ) : (
        <>
          <div className="tabs" role="tablist">
            <button role="tab" aria-selected={kind === "issues"} className={`tab${kind === "issues" ? " active" : ""}`} onClick={() => setKind("issues")}>Issues</button>
            <button role="tab" aria-selected={kind === "pulls"} className={`tab${kind === "pulls" ? " active" : ""}`} onClick={() => setKind("pulls")}>Pull requests</button>
          </div>
          <Items key={`${repo}-${kind}`} repo={repo} kind={kind} />
        </>
      )}
    </div>
  );
}
