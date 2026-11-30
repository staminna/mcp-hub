import { Fragment, useEffect, useLayoutEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { api, type Agent, type ChatMessage, type McpServer } from "../api.ts";
import { useToast } from "../toast.tsx";
import { useApi } from "../useApi.ts";
import { ConfirmButton, Loading, PageHeader, Spinner, Tag } from "../components/ui.tsx";
import { ProjectPanel } from "../components/ProjectPanel.tsx";
import { useAuth } from "../auth.tsx";

const STATUS_TEXT: Record<NonNullable<ChatMessage["status"]>, { text: string; cls: string }> = {
  running: { text: "Working", cls: "lamp-checking" },
  done: { text: "Done", cls: "lamp-healthy" },
  failed: { text: "Failed", cls: "lamp-unhealthy" },
  stopped: { text: "Stopped", cls: "lamp-unknown" },
  pending: { text: "Waiting for you", cls: "lamp-checking" },
  allowed: { text: "Allowed", cls: "lamp-healthy" },
  denied: { text: "Denied", cls: "lamp-unhealthy" },
};

const who = (from: string) => (from === "you" ? "You" : `@${from}`);
const time = (at: string) => new Date(at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
const fullDate = (at: string) => new Date(at).toLocaleString([], { dateStyle: "full", timeStyle: "short" });
const dayKey = (at: string) => new Date(at).toDateString();

/** "Today", "Yesterday", or the date, for the line that starts each day in the thread. */
export function dayLabel(at: string, now = new Date()): string {
  const d = new Date(at);
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (d.toDateString() === now.toDateString()) return "Today";
  if (d.toDateString() === yesterday.toDateString()) return "Yesterday";
  return d.toLocaleDateString([], { weekday: "long", day: "numeric", month: "long", year: "numeric" });
}

/** The agent whose @id is being typed just before the caret, e.g. "@an" → "an". Null when not in a mention. */
export function mentionAt(text: string, caret: number): string | null {
  const m = text.slice(0, caret).match(/(?:^|\s)@([a-z0-9-]*)$/i);
  return m ? m[1].toLowerCase() : null;
}

/** Messages from the server, kept up to date by the live stream (new ones appended, changed ones replaced). */
function useChat() {
  const toast = useToast();
  const [messages, setMessages] = useState<ChatMessage[] | null>(null);
  useEffect(() => {
    let live = true;
    const load = () => api.chat().then((m) => live && setMessages(m), (err) => toast.error("Couldn't load the chat", (err as Error).message));
    void load();
    if (typeof EventSource === "undefined") return () => { live = false; };
    const stream = new EventSource("/api/chat/stream");
    // Messages were removed (New chat, Forget conversation): read the channel again
    stream.addEventListener("reset", () => void load());
    stream.onmessage = (e) => {
      const m = JSON.parse(e.data) as ChatMessage;
      setMessages((list) => {
        const cur = list ?? [];
        const i = cur.findIndex((x) => x.id === m.id);
        return i === -1 ? [...cur, m] : cur.map((x) => (x.id === m.id ? m : x));
      });
    };
    return () => { live = false; stream.close(); };
  }, []);
  return messages;
}

function Status({ status }: { status: NonNullable<ChatMessage["status"]> }) {
  const s = STATUS_TEXT[status];
  return <span className={`lamp ${s.cls}`}><span className="lamp-dot" /><span className="lamp-text">{s.text}</span></span>;
}

function Message({ m }: { m: ChatMessage }) {
  const toast = useToast();
  const { user } = useAuth();
  // A person's message: "You" for your own, their username for someone else's
  const name = m.from === "you" && m.author && m.author !== user?.username ? m.author : who(m.from);
  const [busy, setBusy] = useState(false);
  const act = async (fn: () => Promise<unknown>, what: string) => {
    setBusy(true);
    try {
      await fn();
    } catch (err) {
      toast.error(`Couldn't ${what}`, (err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <li className={`msg msg-${m.kind}${m.from === "you" ? " msg-you" : ""}`}>
      <div className="msg-head">
        <span className="msg-who">{name}</span>
        <time className="muted" dateTime={m.at} title={fullDate(m.at)}>{time(m.at)}</time>
        {m.status && <Status status={m.status} />}
      </div>
      {m.kind === "task" && (
        <div className="msg-task">
          <div className="muted">Task{m.by && m.by !== "you" ? <> from {who(m.by)}</> : null}</div>
          <div className="msg-text">{m.text}</div>
          {m.status === "running" && (
            <button className="btn btn-ghost btn-sm" disabled={busy} onClick={() => act(() => api.stopTask(m.id), "stop the task")}>
              {busy && <Spinner />} Stop
            </button>
          )}
        </div>
      )}
      {m.kind === "approval" && (
        <div className="msg-approval">
          <div>Wants to use <span className="mono">{m.tool}</span>{m.decidedBy && m.status !== "pending" && <span className="muted"> · answered by {m.decidedBy === user?.username ? "you" : m.decidedBy}</span>}</div>
          {m.input && <pre className="msg-input">{m.input}</pre>}
          {m.status === "pending" && (
            <div className="row">
              <button className="btn btn-primary btn-sm" disabled={busy} onClick={() => act(() => api.decide(m.id, "allow"), "allow it")}>Allow</button>
              {m.tool !== "mcp__team__create_agent" && (
                <button className="btn btn-ghost btn-sm" disabled={busy} onClick={() => act(() => api.decide(m.id, "always"), "allow it")}>
                  Always allow for {who(m.from)}
                </button>
              )}
              <button className="btn btn-danger btn-sm" disabled={busy} onClick={() => act(() => api.decide(m.id, "deny"), "deny it")}>Deny</button>
            </div>
          )}
        </div>
      )}
      {(m.kind === "text" || m.kind === "error") && <div className={`msg-text${m.kind === "error" ? " error-text" : ""}`}>{m.text}</div>}
    </li>
  );
}

function Composer({ agents }: { agents: Agent[] }) {
  const toast = useToast();
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [caret, setCaret] = useState(0);
  const [pick, setPick] = useState(0);
  const [closed, setClosed] = useState(false);
  const box = useRef<HTMLTextAreaElement>(null);
  // After a completion, put the caret right after the inserted "@id " once React has rendered it
  const [moveTo, setMoveTo] = useState<number | null>(null);
  useLayoutEffect(() => {
    if (moveTo === null || !box.current) return;
    box.current.focus();
    box.current.setSelectionRange(moveTo, moveTo);
    setMoveTo(null);
  }, [moveTo]);

  const typing = closed ? null : mentionAt(text, caret);
  const suggestions = typing === null ? [] : agents.filter((a) => a.id.startsWith(typing) || a.name.toLowerCase().startsWith(typing));
  const active = Math.min(pick, Math.max(suggestions.length - 1, 0));

  const edit = (value: string, at: number) => {
    setText(value);
    setCaret(at);
    setPick(0);
    setClosed(false);
  };
  /** Replace the "@an" being typed with "@ana ". */
  const complete = (a: Agent) => {
    const start = caret - (typing?.length ?? 0) - 1;
    const value = `${text.slice(0, start)}@${a.id} ${text.slice(caret)}`;
    const at = start + a.id.length + 2;
    edit(value, at);
    setMoveTo(at);
  };
  const send = async (e?: FormEvent) => {
    e?.preventDefault();
    if (!text.trim()) return;
    setBusy(true);
    try {
      const { started } = await api.say(text);
      edit("", 0);
      if (started.length === 0 && agents.length > 0) toast.success("Sent", "Mention an agent with @ to give it a task.");
    } catch (err) {
      toast.error("Couldn't send", (err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (suggestions.length > 0) {
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        const step = e.key === "ArrowDown" ? 1 : -1;
        setPick((active + step + suggestions.length) % suggestions.length);
        return;
      }
      if (e.key === "Enter" || e.key === "Tab") {
        e.preventDefault();
        complete(suggestions[active]);
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        setClosed(true);
        return;
      }
    }
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      void send();
    }
  };
  return (
    <form className="composer" onSubmit={send}>
      <div className="composer-box">
        {suggestions.length > 0 && (
          <ul className="suggest" role="listbox" aria-label="Agents">
            {suggestions.map((a, i) => (
              <li key={a.id} role="option" aria-selected={i === active} className={i === active ? "active" : undefined}
                onMouseDown={(e) => { e.preventDefault(); complete(a); }}>
                <span className="mono">@{a.id}</span> <span className="muted">{a.name}</span>
              </li>
            ))}
          </ul>
        )}
        <textarea ref={box} value={text} rows={2} aria-label="Message" aria-autocomplete="list"
          onChange={(e) => edit(e.target.value, e.target.selectionStart ?? e.target.value.length)}
          onSelect={(e) => setCaret(e.currentTarget.selectionStart ?? 0)}
          onKeyDown={onKey}
          placeholder={agents.length ? `Message #team — type @ to pick an agent, e.g. @${agents[0].id}` : "Message #team"} />
      </div>
      <div className="row composer-foot">
        <span className="muted">Mention:</span>
        {agents.map((a) => (
          <button key={a.id} type="button" className="chip" onClick={() => {
            const value = `${text}${text && !text.endsWith(" ") ? " " : ""}@${a.id} `;
            edit(value, value.length);
            setClosed(true);
          }}>@{a.id}</button>
        ))}
        <span className="spacer" />
        <button className="btn btn-primary btn-sm" disabled={busy || !text.trim()}>{busy && <Spinner />} Send</button>
      </div>
    </form>
  );
}

function AgentForm({ servers, onDone }: { servers: McpServer[]; onDone: (created: boolean) => void }) {
  const toast = useToast();
  const [name, setName] = useState("");
  const [instructions, setInstructions] = useState("");
  const [cwd, setCwd] = useState("");
  const [picked, setPicked] = useState<string[]>([]);
  const [canDelegate, setCanDelegate] = useState(false);
  const [ownBranch, setOwnBranch] = useState(true);
  const [taskUsd, setTaskUsd] = useState("");
  const [dayUsd, setDayUsd] = useState("");
  const limits = useApi(api.limits, "Couldn't load the limits");
  const [busy, setBusy] = useState(false);
  const toggle = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));
  const save = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const budget = { ...(Number(taskUsd) > 0 ? { taskUsd: Number(taskUsd) } : {}), ...(Number(dayUsd) > 0 ? { dayUsd: Number(dayUsd) } : {}) };
      const a = await api.createAgent({ name, instructions, cwd, servers: picked, canDelegate, ownBranch, ...(Object.keys(budget).length ? { budget } : {}) });
      toast.success("Agent created", `Mention @${a.id} in #team.`);
      onDone(true);
    } catch (err) {
      toast.error("Couldn't create the agent", (err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <form className="form agent-form" onSubmit={save}>
      <label className="field"><span>Name</span>
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Researcher" autoFocus />
      </label>
      <label className="field"><span>What it does</span>
        <textarea value={instructions} onChange={(e) => setInstructions(e.target.value)} rows={4}
          placeholder="You research libraries and summarise what you find, with links." />
      </label>
      <label className="field"><span>Folder</span>
        <input className="mono" value={cwd} onChange={(e) => setCwd(e.target.value)} placeholder="Its own folder in the hub" />
        <small>Where it reads and writes files. Leave empty for a folder of its own.</small>
      </label>
      <fieldset className="field"><legend>Servers it may use</legend>
        {servers.length === 0 && <small>No servers in the hub yet.</small>}
        <div className="agent-servers">
          {servers.map((s) => (
            <label key={s.id} className="check"><input type="checkbox" checked={picked.includes(s.id)} onChange={() => toggle(s.id)} disabled={s.disabled} />
              <span className="mono">{s.id}</span>{s.disabled && <span className="muted"> (off)</span>}
            </label>
          ))}
        </div>
      </fieldset>
      <label className="check"><input type="checkbox" checked={canDelegate} onChange={(e) => setCanDelegate(e.target.checked)} />
        <span>May hand tasks to other agents</span>
      </label>
      <label className="check"><input type="checkbox" checked={ownBranch} onChange={(e) => setOwnBranch(e.target.checked)} />
        <span>Work on its own branch</span>
      </label>
      <small className="muted">In a git repo it gets its own worktree on <span className="mono">meshora/&lt;name&gt;</span>, so it never edits your checkout or another agent's files.</small>
      <div className="row agent-caps">
        <label className="field"><span>Cap per task ($)</span>
          <input type="number" min="0" step="0.5" value={taskUsd} onChange={(e) => setTaskUsd(e.target.value)} placeholder={limits.data ? String(limits.data.taskUsd) : ""} />
        </label>
        <label className="field"><span>Cap per day ($)</span>
          <input type="number" min="0" step="1" value={dayUsd} onChange={(e) => setDayUsd(e.target.value)} placeholder={limits.data ? String(limits.data.dayUsd) : ""} />
        </label>
      </div>
      <div className="form-actions">
        <button type="button" className="btn btn-ghost" onClick={() => onDone(false)}>Cancel</button>
        <button className="btn btn-primary" disabled={busy || !name.trim()}>{busy && <Spinner />} Create agent</button>
      </div>
    </form>
  );
}

/** "$0.40 of $10.00 today · $2.00 a task", with an inline editor for its own caps. */
function Caps({ a, onSave }: { a: Agent; onSave: (budget: Agent["budget"] | null) => void }) {
  const [editing, setEditing] = useState(false);
  const [task, setTask] = useState(String(a.budget?.taskUsd ?? ""));
  const [day, setDay] = useState(String(a.budget?.dayUsd ?? ""));
  if (!a.caps) return null;
  const spent = a.spentToday ?? 0;
  const over = spent >= a.caps.dayUsd;
  if (editing) {
    const save = () => {
      const b = { ...(Number(task) > 0 ? { taskUsd: Number(task) } : {}), ...(Number(day) > 0 ? { dayUsd: Number(day) } : {}) };
      onSave(Object.keys(b).length ? b : null);
      setEditing(false);
    };
    return (
      <div className="row agent-caps">
        <label className="field"><span>Per task ($)</span><input type="number" min="0" step="0.5" value={task} onChange={(e) => setTask(e.target.value)} placeholder={String(a.caps.taskUsd)} /></label>
        <label className="field"><span>Per day ($)</span><input type="number" min="0" step="1" value={day} onChange={(e) => setDay(e.target.value)} placeholder={String(a.caps.dayUsd)} /></label>
        <button className="btn btn-primary btn-sm" onClick={save}>Save</button>
        <button className="btn btn-ghost btn-sm" onClick={() => setEditing(false)}>Cancel</button>
      </div>
    );
  }
  return (
    <div className={`agent-role ${over ? "error-text" : "muted"}`}>
      ${spent.toFixed(2)} of ${a.caps.dayUsd.toFixed(2)} today · ${a.caps.taskUsd.toFixed(2)} a task{over && " · daily cap reached"}{" "}
      <button className="link-btn" onClick={() => setEditing(true)}>Change caps</button>
    </div>
  );
}

function AgentCard({ a, onChanged }: { a: Agent; onChanged: () => void }) {
  const toast = useToast();
  const run = async (fn: () => Promise<unknown>, done: string) => {
    try {
      await fn();
      toast.success(done, `@${a.id}`);
      onChanged();
    } catch (err) {
      toast.error("Couldn't change the agent", (err as Error).message);
    }
  };
  return (
    <li className="agent">
      <div className="row">
        <span className="agent-name">{a.name}</span>
        <span className="mono muted">@{a.id}</span>
        {a.running && <span className="lamp lamp-checking"><span className="lamp-dot" /><span className="lamp-text">Working</span></span>}
      </div>
      {a.instructions && <div className="muted agent-role">{a.instructions}</div>}
      <div className="row">
        {a.servers.map((s) => <Tag key={s}>{s}</Tag>)}
        {a.canDelegate && <Tag>delegates</Tag>}
        {a.ownBranch !== false && <span title="Works in its own git worktree"><Tag>meshora/{a.id}</Tag></span>}
      </div>
      <Caps a={a} onSave={(budget) => run(() => api.updateAgent(a.id, { budget }), "Caps saved")} />
      {a.allowedTools.length > 0 && (
        <div className="muted agent-role">Always allowed: <span className="mono">{a.allowedTools.join(", ")}</span></div>
      )}
      <div className="row">
        {a.allowedTools.length > 0 && (
          <button className="btn btn-ghost btn-sm" onClick={() => run(() => api.updateAgent(a.id, { allowedTools: [] }), "Will ask again for every tool")}>Ask again</button>
        )}
        <ConfirmButton className="btn btn-ghost btn-sm" confirmLabel="Delete its messages and memory" label={`Forget the conversation with @${a.id}`}
          onConfirm={() => run(() => api.forgetAgent(a.id), "Conversation forgotten")}>Forget conversation</ConfirmButton>
        <ConfirmButton className="btn btn-danger btn-sm" confirmLabel={`Remove @${a.id}`} label={`Remove @${a.id}`}
          onConfirm={() => run(() => api.deleteAgent(a.id), "Removed")}>Remove</ConfirmButton>
      </div>
    </li>
  );
}

/** Messages with a line at the start of each day, so the thread shows dates and not only times. */
function Thread({ messages }: { messages: ChatMessage[] }) {
  return (
    <>
      {messages.map((m, i) => (
        <Fragment key={m.id}>
          {(i === 0 || dayKey(messages[i - 1].at) !== dayKey(m.at)) && (
            <li className="day" role="separator"><time dateTime={m.at}>{dayLabel(m.at)}</time></li>
          )}
          <Message m={m} />
        </Fragment>
      ))}
    </>
  );
}

export function Team() {
  const agents = useApi(api.agents, "Couldn't load agents");
  const servers = useApi(api.servers, "Couldn't load servers");
  const projects = useApi(api.projects, "Couldn't load the projects");
  const github = useApi(api.githubStatus, "Couldn't reach GitHub");
  const messages = useChat();
  const toast = useToast();
  const [adding, setAdding] = useState(false);
  const end = useRef<HTMLLIElement>(null);
  const count = messages?.length ?? 0;
  const running = messages?.filter((m) => m.kind === "task" && m.status === "running").length ?? 0;

  useEffect(() => { end.current?.scrollIntoView?.({ block: "end" }); }, [count]);
  // An agent's "Working" light follows its tasks
  useEffect(() => {
    if (agents.data) agents.reload();
    // Agents change files and branches: read the project's git state again when work starts or ends
    if (projects.data) projects.reload();
  }, [running]);

  if (!agents.data || !messages) return <Loading label="Loading the team…" />;

  return (
    <div className="page page-full">
      <PageHeader
        title="Team"
        subtitle={<>Claude agents that work in <b>#team</b> with you. Mention one with <code>@</code> to give it a task. Anything that changes something waits for your Allow.</>}
        actions={!adding && <button className="btn btn-primary" onClick={() => setAdding(true)}>New agent</button>}
      />
      <div className="team">
        <aside className="team-side">
          {adding && <AgentForm servers={servers.data ?? []} onDone={(created) => { setAdding(false); if (created) { agents.reload(); projects.reload(); } }} />}
          <ul className="agents">
            {agents.data.map((a) => <AgentCard key={a.id} a={a} onChanged={agents.reload} />)}
            {agents.data.length === 0 && !adding && <li className="agent muted">No agents yet. Create one to start.</li>}
          </ul>
        </aside>
        <section className="channel" aria-label="#team">
          <div className="channel-head">
            <b>#team</b><span className="muted">{agents.data.length} {agents.data.length === 1 ? "agent" : "agents"} and you</span>
            <span className="spacer" />
            <ConfirmButton className="btn btn-ghost btn-sm" confirmLabel="Clear #team and memories" label="New chat"
              onConfirm={async () => {
                try {
                  await api.newChat();
                  toast.success("New chat", "Agents start without memory of the old one.");
                  agents.reload();
                } catch (err) {
                  toast.error("Couldn't start a new chat", (err as Error).message);
                }
              }}>New chat</ConfirmButton>
          </div>
          <ul className="messages">
            <Thread messages={messages} />
            {messages.length === 0 && <li className="muted msg">Nothing here yet.</li>}
            <li ref={end} aria-hidden="true" />
          </ul>
          <Composer agents={agents.data} />
        </section>
        {projects.data && <ProjectPanel projects={projects.data} agents={agents.data} messages={messages} github={github.data} />}
      </div>
    </div>
  );
}
