import { useEffect, useState, type FormEvent } from "react";
import { api, type DiscoveryResult } from "../api.ts";
import { navigate } from "../router.ts";
import { setPrefill } from "../prefill.ts";
import { useToast } from "../toast.tsx";
import { Empty, Loading, PageHeader, Pager, Spinner } from "../components/ui.tsx";

type Tab = "official" | "npm" | "running";

// The list of public servers is the official MCP Registry; npm is a second place to search
const TABS: [Tab, string][] = [
  ["official", "MCP Registry"],
  ["npm", "Search npm"],
  ["running", "Running on this Mac"],
];

interface Results {
  items: DiscoveryResult[];
  /** The search these came from, so Next and Previous page that search even if the box was edited since. */
  q: string;
  page: number;
  hasNext: boolean;
  summary: string;
  /** MCP Registry only: cursors[i] fetches page i + 1. It pages forward by cursor, so going back needs the ones already seen. */
  cursors: (string | undefined)[];
}

/** A registry entry with neither a package nor a URL can be shown, but not added in one click. */
const canAdd = (r: DiscoveryResult) => r.source !== "official" || !!r.transport;

/** A short name to start from: "@scope/server-github" → "github". */
function shortName(full: string): string {
  const [last, owner] = full.split("/").reverse();
  const short = last.replace(/^(mcp-)?server-/, "").replace(/-mcp(-server)?$/, "");
  // Plenty of registry entries are just "com.acme/mcp": the owner says more than "mcp" does
  return owner && /^(mcp|server|mcp-server)$/.test(short) ? owner.split(".").pop()!.replace(/^@/, "") : short;
}

function addFrom(r: DiscoveryResult) {
  const name = shortName(r.name);
  setPrefill(r.source === "official"
    // The hub already worked out how to launch it (package or URL) and which variables it needs
    ? { name, description: r.description, transport: r.transport, command: r.command, args: r.args, url: r.url, headers: r.headers, env: r.env, targets: "*" }
    : { name, description: r.description, transport: "stdio", command: "npx", args: ["-y", r.name], targets: "*" });
  navigate("#/add");
}

export function Discover() {
  const toast = useToast();
  const [tab, setTab] = useState<Tab>("official");
  const [results, setResults] = useState<Partial<Record<Tab, Results>>>({});
  const [loading, setLoading] = useState(false);
  const [queries, setQueries] = useState({ npm: "mcp-server", official: "" });

  const load = async (t: Tab, q = "", page = 1, cursors: (string | undefined)[] = [undefined]) => {
    setLoading(true);
    try {
      let r: Results;
      if (t === "npm") {
        const p = await api.discoverNpm(q, page);
        const before = (page - 1) * p.pageSize;
        const upTo = before + p.results.length;
        r = { items: p.results, q, page, cursors, hasNext: upTo < p.total, summary: `${before + 1}–${upTo} of ${p.total.toLocaleString("en")}` };
      } else if (t === "official") {
        const p = await api.discoverOfficial(q, cursors[page - 1]);
        r = { items: p.results, q, page, cursors: [...cursors.slice(0, page), p.nextCursor], hasNext: !!p.nextCursor, summary: `Page ${page}` };
      } else {
        r = { items: await api.discoverRunning(), q, page, cursors, hasNext: false, summary: "" };
      }
      setResults((x) => ({ ...x, [t]: r }));
    } catch (err) {
      toast.error("Search failed", (err as Error).message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (tab !== "npm" && !results[tab]) load(tab);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab]);

  const list = results[tab];
  const turn = (by: number) => {
    window.scrollTo(0, 0); // the pager sits under the list; the new page starts at the top
    load(tab, list!.q, list!.page + by, list!.cursors);
  };

  return (
    <div className="page page-wide">
      <PageHeader title="Find servers" subtitle="Pick one to open the Add form with it filled in. Nothing is added until you save." />
      <div className="tabs" role="tablist">
        {TABS.map(([id, label]) => (
          <button key={id} role="tab" aria-selected={tab === id} className={`tab${tab === id ? " active" : ""}`} onClick={() => setTab(id)}>
            {label}
          </button>
        ))}
      </div>

      {(tab === "npm" || tab === "official") && (
        <form className="row search" onSubmit={(e: FormEvent) => {
          e.preventDefault();
          const q = queries[tab].trim();
          // npm needs something to search for; the registry lists everything when the box is empty
          if (q || tab === "official") load(tab, q);
        }}>
          <input type="search" value={queries[tab]} onChange={(e) => setQueries((x) => ({ ...x, [tab]: e.target.value }))}
            aria-label={tab === "npm" ? "Search npm" : "Search the MCP Registry"}
            placeholder={tab === "npm" ? undefined : "Every server, or a name like “github”"} />
          <button className="btn btn-primary" disabled={loading}>{loading && <Spinner />} Search</button>
        </form>
      )}
      {tab === "running" && (
        <div className="row search"><button className="btn btn-ghost" onClick={() => load("running")} disabled={loading}>Scan again</button></div>
      )}

      {loading ? <Loading label="Searching…" /> : !list ? (
        tab === "npm" ? <Empty title="Search npm for MCP servers">Try a service name, like “postgres” or “slack”.</Empty> : null
      ) : list.items.length === 0 ? (
        <Empty title={tab === "running" ? "No MCP processes running" : "Nothing found"} />
      ) : tab === "running" ? (
        <ul className="procs">
          {list.items.map((p, i) => <li key={i} className="mono wrap">{p.description?.replace(/^Running process: /, "")}</li>)}
        </ul>
      ) : (
        <div className="cards">
          {list.items.map((r) => (
            <article key={r.name} className="card">
              <h3 className="mono">{r.name}</h3>
              {r.description && <p>{r.description}</p>}
              <div className="row card-foot">
                {r.source !== "official" ? <a href={`https://www.npmjs.com/package/${r.name}`} target="_blank" rel="noreferrer">npm page</a>
                  : r.link ? <a href={r.link} target="_blank" rel="noreferrer">Project page</a>
                  : <span />}
                {canAdd(r)
                  ? <button className="btn btn-ghost btn-sm" onClick={() => addFrom(r)}>Use this</button>
                  : <span className="muted">Set up by hand</span>}
              </div>
            </article>
          ))}
        </div>
      )}

      {!loading && list && (list.page > 1 || list.hasNext) && (
        <Pager summary={list.summary} onPrev={list.page > 1 ? () => turn(-1) : undefined} onNext={list.hasNext ? () => turn(1) : undefined} />
      )}
    </div>
  );
}
