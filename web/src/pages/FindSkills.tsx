import { useEffect, useState } from "react";
import { api, type RepoSkill } from "../api.ts";
import { useToast } from "../toast.tsx";
import { useApi } from "../useApi.ts";
import { Empty, Loading, PageHeader, Pager, Spinner, Tag } from "../components/ui.tsx";

/** Cards per page: a repo can hold hundreds of skills. */
export const PAGE_SIZE = 60;

/** What's known about one repo's skills: still loading, the list, or why it couldn't be read. */
type Listing = "loading" | RepoSkill[] | { error: string };

const size = (bytes: number) =>
  bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`;

const githubPath = (s: RepoSkill) =>
  `https://github.com/${s.repo}/tree/HEAD/${s.dir.split("/").map(encodeURIComponent).join("/")}`;

export function FindSkills() {
  const toast = useToast();
  const repos = useApi(api.skillRepos, "Couldn't load the skill repos");
  const [picked, setPicked] = useState<string | null>(null);
  const [lists, setLists] = useState<Record<string, Listing>>({});
  const [filter, setFilter] = useState("");
  const [installing, setInstalling] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const [url, setUrl] = useState("");
  const [adding, setAdding] = useState(false);
  const [importing, setImporting] = useState(false);

  const current = picked ?? repos.data?.[0]?.repo;

  const load = (repo: string) => {
    setLists((x) => ({ ...x, [repo]: "loading" }));
    api.repoSkills(repo).then(
      (list) => setLists((x) => ({ ...x, [repo]: list })),
      (err: Error) => setLists((x) => ({ ...x, [repo]: { error: err.message } })),
    );
  };

  // Each repo is read the first time its tab is opened
  useEffect(() => {
    if (current && !lists[current]) load(current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current]);

  const install = async (s: RepoSkill) => {
    setInstalling(s.id);
    try {
      const done = await api.installSkill(s.repo, s.id);
      setLists((x) => ({ ...x, [s.repo]: (x[s.repo] as RepoSkill[]).map((k) => (k.id === s.id ? { ...k, installed: true } : k)) }));
      toast.success("Installed", `${s.id}: ${done.files} files in ${done.path}`);
    } catch (err) {
      toast.error("Couldn't install", (err as Error).message);
    } finally {
      setInstalling(null);
    }
  };

  // Check the repo on GitHub, add it as a tab and open it
  const addRepo = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!url.trim()) return;
    setAdding(true);
    try {
      const added = await api.addSkillRepo(url);
      repos.setData((list) => [...(list ?? []), added]);
      setUrl("");
      setPicked(added.repo); setFilter(""); setPage(1);
      toast.success("Repo added", `${added.repo} is now on the list`);
    } catch (err) {
      toast.error("Couldn't add the repo", (err as Error).message);
    } finally {
      setAdding(false);
    }
  };

  // Install the one skill a link points at; its repo becomes a tab if it wasn't one
  const importFromLink = async () => {
    setImporting(true);
    try {
      const done = await api.importSkill(url);
      setUrl("");
      toast.success("Skill imported", `${done.id}: ${done.files} files in ${done.path}`);
      await repos.reload();
      // Show it, marked as installed, in its repo's tab
      setPicked(done.repo); setFilter(done.id); setPage(1);
      load(done.repo);
    } catch (err) {
      toast.error("Couldn't import the skill", (err as Error).message);
      // Its repo may have joined the list all the same
      void repos.reload();
    } finally {
      setImporting(false);
    }
  };

  const removeRepo = async (repo: string) => {
    if (!window.confirm(`Take ${repo} off the list? Skills you installed from it stay in ~/.claude/skills.`)) return;
    try {
      await api.removeSkillRepo(repo);
      repos.setData((list) => (list ?? []).filter((r) => r.repo !== repo));
      setPicked(null); setFilter(""); setPage(1);
      toast.success("Repo removed", repo);
    } catch (err) {
      toast.error("Couldn't remove the repo", (err as Error).message);
    }
  };

  if (!repos.data) return <Loading label="Loading…" />;

  const repo = repos.data.find((r) => r.repo === current);
  const list = current ? lists[current] : undefined;
  const q = filter.trim().toLowerCase();
  const matching = Array.isArray(list) ? list.filter((s) => !q || `${s.id} ${s.name} ${s.description}`.toLowerCase().includes(q)) : [];
  const pages = Math.max(1, Math.ceil(matching.length / PAGE_SIZE));
  const shown = Math.min(page, pages);
  const visible = matching.slice((shown - 1) * PAGE_SIZE, shown * PAGE_SIZE);
  const turn = (by: number) => { window.scrollTo(0, 0); setPage(shown + by); };

  return (
    <div className="page page-wide">
      <PageHeader title="Find skills"
        subtitle="Skills from public GitHub repos. Install copies a skill's folder into ~/.claude/skills and never replaces one you already have. A skill can bring scripts, so read it before you use it." />
      <form className="row search" onSubmit={addRepo}>
        <input type="url" placeholder="A GitHub link: a repo to add, or one skill's folder to import" value={url} onChange={(e) => setUrl(e.target.value)}
          aria-label="GitHub address of a repo or a skill" disabled={adding || importing} />
        <button type="submit" className="btn btn-ghost" disabled={adding || importing || !url.trim()}>{adding && <Spinner />} Add repo</button>
        <button type="button" className="btn btn-primary" disabled={adding || importing || !url.trim()} onClick={importFromLink}
          title="Installs the skill the link points at, e.g. github.com/owner/name/tree/main/skills/pdf">{importing && <Spinner />} Import skill</button>
      </form>
      <div className="tabs" role="tablist">
        {repos.data.map((r) => (
          <button key={r.repo} role="tab" aria-selected={r.repo === current} className={`tab${r.repo === current ? " active" : ""}`}
            onClick={() => { setPicked(r.repo); setFilter(""); setPage(1); }}>
            {r.label}
          </button>
        ))}
      </div>

      {repo && (
        <p className="muted repo-line">
          {repo.description} <a href={`https://github.com/${repo.repo}`} target="_blank" rel="noreferrer">{repo.repo} on GitHub</a>
          {repo.custom && <> · <button className="btn btn-ghost btn-sm" onClick={() => removeRepo(repo.repo)}>Remove from list</button></>}
        </p>
      )}

      {!repo ? <Empty title="No skill repos are set up" /> : !list || list === "loading" ? <Loading label="Reading the repo… A large one takes a few seconds the first time." /> : !Array.isArray(list) ? (
        <Empty title="Couldn't read this repo" action={<button className="btn btn-ghost" onClick={() => load(repo.repo)}>Try again</button>}>{list.error}</Empty>
      ) : list.length === 0 ? (
        <Empty title="This repo has no skills" />
      ) : (
        <>
          <div className="row search">
            <input type="search" placeholder={`Filter ${list.length} skills`} value={filter} onChange={(e) => { setFilter(e.target.value); setPage(1); }} aria-label="Filter skills" />
          </div>
          {matching.length === 0 && <p className="muted">No skill matches “{filter.trim()}”.</p>}
          <div className="cards">
            {visible.map((s) => (
              <article key={s.id} className="card">
                <h3 className="mono">{s.id}</h3>
                <p className="clamp" title={s.description}>{s.description || "No description."}</p>
                <div className="row card-foot">
                  <span>
                    <a href={githubPath(s)} target="_blank" rel="noreferrer">View on GitHub</a>
                    <span className="muted" title={`${s.files} files`}> · {size(s.bytes)}</span>
                  </span>
                  {s.installed ? <Tag>Installed</Tag> : (
                    <button className="btn btn-ghost btn-sm" aria-label={`Install ${s.id}`} disabled={installing !== null} onClick={() => install(s)}>
                      {installing === s.id && <Spinner />} Install
                    </button>
                  )}
                </div>
              </article>
            ))}
          </div>
          {pages > 1 && (
            <Pager summary={`${(shown - 1) * PAGE_SIZE + 1}–${(shown - 1) * PAGE_SIZE + visible.length} of ${matching.length}`}
              onPrev={shown > 1 ? () => turn(-1) : undefined} onNext={shown < pages ? () => turn(1) : undefined} />
          )}
        </>
      )}
    </div>
  );
}
