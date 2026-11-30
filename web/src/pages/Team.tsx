import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { api, type Agent, type ChatMessage, type McpServer } from "../api.ts";
import { useToast } from "../toast.tsx";
import { useApi } from "../useApi.ts";
import { ConfirmButton, Loading, PageHeader, Spinner, Tag } from "../components/ui.tsx";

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

/** Messages from the server, kept up to date by the live stream (new ones appended, changed ones replaced). */
function useChat() {
  const toast = useToast();
  const [messages, setMessages] = useState<ChatMessage[] | null>(null);
  useEffect(() => {
    let live = true;
    api.chat().then((m) => live && setMessages(m), (err) => toast.error("Couldn't load the chat", (err as Error).message));
    if (typeof EventSource === "undefined") return () => { live = false; };
    const stream = new EventSource("/api/chat/stream");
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
        <span className="msg-who">{who(m.from)}</span>
        <span className="muted">{time(m.at)}</span>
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
          <div>Wants to use <span className="mono">{m.tool}</span></div>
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
  const send = async (e?: FormEvent) => {
    e?.preventDefault();
    if (!text.trim()) return;
    setBusy(true);
    try {
      const { started } = await api.say(text);
      setText("");
      if (started.length === 0 && agents.length > 0) toast.success("Sent", "Mention an agent with @ to give it a task.");
    } catch (err) {
      toast.error("Couldn't send", (err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      void send();
    }
  };
  return (
    <form className="composer" onSubmit={send}>
      <textarea value={text} onChange={(e) => setText(e.target.value)} onKeyDown={onKey} rows={2} aria-label="Message"
        placeholder={agents.length ? `Message #team — @${agents[0].id} to give it a task` : "Message #team"} />
      <div className="row composer-foot">
        <span className="muted">Mention:</span>
        {agents.map((a) => (
          <button key={a.id} type="button" className="chip" onClick={() => setText((t) => `${t}${t && !t.endsWith(" ") ? " " : ""}@${a.id} `)}>@{a.id}</button>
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
  const [busy, setBusy] = useState(false);
  const toggle = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));
  const save = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const a = await api.createAgent({ name, instructions, cwd, servers: picked, canDelegate });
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
      <div className="form-actions">
        <button type="button" className="btn btn-ghost" onClick={() => onDone(false)}>Cancel</button>
        <button className="btn btn-primary" disabled={busy || !name.trim()}>{busy && <Spinner />} Create agent</button>
      </div>
    </form>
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
      </div>
      {a.allowedTools.length > 0 && (
        <div className="muted agent-role">Always allowed: <span className="mono">{a.allowedTools.join(", ")}</span></div>
      )}
      <div className="row">
        {a.allowedTools.length > 0 && (
          <button className="btn btn-ghost btn-sm" onClick={() => run(() => api.updateAgent(a.id, { allowedTools: [] }), "Will ask again for every tool")}>Ask again</button>
        )}
        {a.sessionId && (
          <button className="btn btn-ghost btn-sm" onClick={() => run(() => api.updateAgent(a.id, { resetMemory: true }), "Conversation forgotten")}>Forget conversation</button>
        )}
        <ConfirmButton className="btn btn-danger btn-sm" confirmLabel={`Remove @${a.id}`} label={`Remove @${a.id}`}
          onConfirm={() => run(() => api.deleteAgent(a.id), "Removed")}>Remove</ConfirmButton>
      </div>
    </li>
  );
}

export function Team() {
  const agents = useApi(api.agents, "Couldn't load agents");
  const servers = useApi(api.servers, "Couldn't load servers");
  const messages = useChat();
  const [adding, setAdding] = useState(false);
  const end = useRef<HTMLLIElement>(null);
  const count = messages?.length ?? 0;
  const running = messages?.filter((m) => m.kind === "task" && m.status === "running").length ?? 0;

  useEffect(() => { end.current?.scrollIntoView?.({ block: "end" }); }, [count]);
  // An agent's "Working" light follows its tasks
  useEffect(() => { if (agents.data) agents.reload(); }, [running]);

  if (!agents.data || !messages) return <Loading label="Loading the team…" />;

  return (
    <div className="page page-wide">
      <PageHeader
        title="Team"
        subtitle={<>Claude agents that work in <b>#team</b> with you. Mention one with <code>@</code> to give it a task. Anything that changes something waits for your Allow.</>}
        actions={!adding && <button className="btn btn-primary" onClick={() => setAdding(true)}>New agent</button>}
      />
      <div className="team">
        <aside className="team-side">
          {adding && <AgentForm servers={servers.data ?? []} onDone={(created) => { setAdding(false); if (created) agents.reload(); }} />}
          <ul className="agents">
            {agents.data.map((a) => <AgentCard key={a.id} a={a} onChanged={agents.reload} />)}
            {agents.data.length === 0 && !adding && <li className="agent muted">No agents yet. Create one to start.</li>}
          </ul>
        </aside>
        <section className="channel" aria-label="#team">
          <div className="channel-head"><b>#team</b><span className="muted">{agents.data.length} {agents.data.length === 1 ? "agent" : "agents"} and you</span></div>
          <ul className="messages">
            {messages.map((m) => <Message key={m.id} m={m} />)}
            {messages.length === 0 && <li className="muted msg">Nothing here yet.</li>}
            <li ref={end} aria-hidden="true" />
          </ul>
          <Composer agents={agents.data} />
        </section>
      </div>
    </div>
  );
}
