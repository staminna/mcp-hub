import { Fragment, useEffect, useLayoutEffect, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode } from "react";
import { api, DEFAULT_CHAT, type Agent, type Attachment, type Chat, type ChatMessage, type KnowledgeDoc, type McpServer } from "../api.ts";
import { useToast } from "../toast.tsx";
import { useApi } from "../useApi.ts";
import { ConfirmButton, Loading, PageHeader, Spinner, Tag, fileSize } from "../components/ui.tsx";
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

/** What an agent can be sent with a message; the server checks again. */
const ATTACHABLE = ".pdf,.docx,.md,.txt,.csv,.json,.png,.jpg,.jpeg,.gif,.webp";

/** The chat a stream event is about, when it says. */
function chatOf(e: unknown): string | undefined {
  try {
    return JSON.parse((e as MessageEvent).data).chat;
  } catch {
    return undefined;
  }
}

/**
 * One chat's messages, kept up to date by the live stream (new ones appended, changed ones
 * replaced). The stream carries every chat: what belongs to another one only tells
 * `listChanged`, so the tabs can show that something is running or waiting there.
 * Null until the chat has loaded.
 */
function useChat(chat: string, listChanged: () => void) {
  const toast = useToast();
  const [loaded, setLoaded] = useState<{ chat: string; messages: ChatMessage[] } | null>(null);
  useEffect(() => {
    let live = true;
    const load = () => api.chat(chat).then((messages) => live && setLoaded({ chat, messages }), (err) => toast.error("Couldn't load the chat", (err as Error).message));
    void load();
    if (typeof EventSource === "undefined") return () => { live = false; };
    const stream = new EventSource("/api/chat/stream");
    // Messages were removed (a chat cleared, a conversation forgotten): read this chat again
    stream.addEventListener("reset", (e) => { if ((chatOf(e) ?? chat) === chat) void load(); });
    // A chat was made or deleted, here or in another window
    stream.addEventListener("chats", () => { listChanged(); });
    stream.onmessage = (e) => {
      const m = JSON.parse(e.data) as ChatMessage;
      // Tasks and requests change what the chats' tabs show
      if (m.kind === "task" || m.kind === "approval") listChanged();
      if ((m.chat ?? DEFAULT_CHAT) !== chat) return;
      setLoaded((was) => {
        const cur = was?.chat === chat ? was.messages : [];
        const at = cur.findIndex((x) => x.id === m.id);
        return { chat, messages: at === -1 ? [...cur, m] : cur.map((x) => (x.id === m.id ? m : x)) };
      });
    };
    return () => { live = false; stream.close(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chat]);
  return loaded?.chat === chat ? loaded.messages : null;
}

/** Files that came with a message, or wait to go with the next one (then each can be taken off). */
function Attachments({ files, onRemove, children }: { files: Attachment[]; onRemove?: (id: string) => void; children?: ReactNode }) {
  return (
    <ul className="attachments" aria-label="Attached files">
      {files.map((f) => (
        <li key={f.id} className="attachment">
          {onRemove ? <span>{f.name}</span> : <a href={`/api/chat/files/${f.id}`} download={f.name}>{f.name}</a>}
          <span className="muted">{fileSize(f.size)}</span>
          {onRemove && <button type="button" className="link-btn" aria-label={`Remove ${f.name}`} onClick={() => onRemove(f.id)}>×</button>}
        </li>
      ))}
      {children}
    </ul>
  );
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
      {(m.kind === "text" || m.kind === "error") && m.text && <div className={`msg-text${m.kind === "error" ? " error-text" : ""}`}>{m.text}</div>}
      {m.attachments && m.attachments.length > 0 && <Attachments files={m.attachments} />}
    </li>
  );
}

function Composer({ agents, chat }: { agents: Agent[]; chat: string }) {
  const toast = useToast();
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [files, setFiles] = useState<Attachment[]>([]);
  const [uploading, setUploading] = useState(0);
  const picker = useRef<HTMLInputElement>(null);
  /** Upload each file as it is picked or pasted; it goes with the next message. */
  const attach = async (picked: FileList | File[]) => {
    for (const file of Array.from(picked)) {
      setUploading((n) => n + 1);
      try {
        const kept = await api.attach(file);
        setFiles((list) => [...list, kept]);
      } catch (err) {
        toast.error(`Couldn't attach ${file.name}`, (err as Error).message);
      } finally {
        setUploading((n) => n - 1);
      }
    }
    if (picker.current) picker.current.value = "";
  };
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
    if ((!text.trim() && files.length === 0) || uploading > 0) return;
    setBusy(true);
    try {
      const { started } = await api.say(text, chat, files.map((f) => f.id));
      edit("", 0);
      setFiles([]);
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
          onPaste={(e) => {
            // A pasted screenshot or file becomes an attachment
            if (e.clipboardData?.files.length) { e.preventDefault(); void attach(e.clipboardData.files); }
          }}
          placeholder={agents.length ? `Message #${chat} — type @ to pick an agent, e.g. @${agents[0].id}` : `Message #${chat}`} />
      </div>
      {(files.length > 0 || uploading > 0) && (
        <Attachments files={files} onRemove={(id) => setFiles((list) => list.filter((f) => f.id !== id))}>
          {uploading > 0 && <li className="attachment muted"><Spinner /> Uploading…</li>}
        </Attachments>
      )}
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
        <input ref={picker} type="file" multiple hidden accept={ATTACHABLE} aria-label="Attach files"
          onChange={(e) => { if (e.target.files) void attach(e.target.files); }} />
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => picker.current?.click()}
          title="PDF, Word, text, data files and pictures. Agents you mention can read them.">Attach</button>
        <button className="btn btn-primary btn-sm" disabled={busy || uploading > 0 || (!text.trim() && files.length === 0)}>{busy && <Spinner />} Send</button>
      </div>
    </form>
  );
}

/** The form for a new agent, or for changing one (`agent`). */
function AgentForm({ servers, docs, agent, onDone }: { servers: McpServer[]; docs: KnowledgeDoc[]; agent?: Agent; onDone: (saved: boolean) => void }) {
  const toast = useToast();
  const [name, setName] = useState(agent?.name ?? "");
  const [instructions, setInstructions] = useState(agent?.instructions ?? "");
  const [cwd, setCwd] = useState(agent?.cwd ?? "");
  const [picked, setPicked] = useState<string[]>(agent?.servers ?? []);
  const [knowledge, setKnowledge] = useState<string[]>(agent?.knowledge ?? []);
  const [canDelegate, setCanDelegate] = useState(agent?.canDelegate ?? false);
  const [ownBranch, setOwnBranch] = useState(agent ? agent.ownBranch !== false : true);
  const [taskUsd, setTaskUsd] = useState(String(agent?.budget?.taskUsd ?? ""));
  const [dayUsd, setDayUsd] = useState(String(agent?.budget?.dayUsd ?? ""));
  const limits = useApi(api.limits, "Couldn't load the limits");
  const [busy, setBusy] = useState(false);
  const [drafting, setDrafting] = useState(false);
  const flip = (list: string[], id: string) => (list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);
  const save = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const budget = { ...(Number(taskUsd) > 0 ? { taskUsd: Number(taskUsd) } : {}), ...(Number(dayUsd) > 0 ? { dayUsd: Number(dayUsd) } : {}) };
      const hasBudget = Object.keys(budget).length > 0;
      const fields = { name, instructions, cwd, servers: picked, canDelegate, ownBranch };
      if (agent) {
        await api.updateAgent(agent.id, { ...fields, knowledge, budget: hasBudget ? budget : null });
        toast.success("Agent saved", `@${agent.id}`);
      } else {
        const a = await api.createAgent({ ...fields, ...(hasBudget ? { budget } : {}), ...(knowledge.length ? { knowledge } : {}) });
        toast.success("Agent created", `Mention @${a.id} in #team.`);
      }
      onDone(true);
    } catch (err) {
      toast.error(agent ? "Couldn't save the agent" : "Couldn't create the agent", (err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  /** Claude reads the ticked documents and writes "What it does"; nothing is saved until you save. */
  const draft = async () => {
    setDrafting(true);
    try {
      const d = await api.draftRole({ name, instructions, knowledge });
      setInstructions(d.instructions);
      toast.success("Draft written", `From ${knowledge.length === 1 ? "1 document" : `${knowledge.length} documents`}, for $${d.costUsd.toFixed(2)}. Read it over before you save.`);
    } catch (err) {
      toast.error("Couldn't write the draft", (err as Error).message);
    } finally {
      setDrafting(false);
    }
  };
  return (
    <form className="form agent-form" onSubmit={save} aria-label={agent ? `Change @${agent.id}` : "New agent"}>
      <label className="field"><span>Name</span>
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Researcher" autoFocus />
        {agent && <small>You still mention it as <span className="mono">@{agent.id}</span>.</small>}
      </label>
      <label className="field"><span>What it does</span>
        <textarea value={instructions} onChange={(e) => setInstructions(e.target.value)} rows={agent ? 8 : 4}
          placeholder="You research libraries and summarise what you find, with links." />
      </label>
      <fieldset className="field"><legend>Documents it may read</legend>
        {docs.length === 0 ? <small>No documents yet. Add PDF or Word files on the <a href="#/knowledge">Knowledge</a> page.</small> : (
          <>
            <div className="agent-servers">
              {docs.map((d) => (
                <label key={d.id} className="check"><input type="checkbox" checked={knowledge.includes(d.id)} onChange={() => setKnowledge((k) => flip(k, d.id))} />
                  <span>{d.name}</span>
                </label>
              ))}
            </div>
            <button type="button" className="btn btn-ghost btn-sm" disabled={drafting || knowledge.length === 0} onClick={draft}>
              {drafting && <Spinner />} Write “What it does” from them
            </button>
            <small>It reads the ticked documents when a task needs them. The button has Claude draft the text above from them, for a few cents.</small>
          </>
        )}
      </fieldset>
      <label className="field"><span>Folder</span>
        <input className="mono" value={cwd} onChange={(e) => setCwd(e.target.value)} placeholder="Its own folder in the hub" />
        <small>Where it reads and writes files. Leave empty for a folder of its own.</small>
      </label>
      <fieldset className="field"><legend>Servers it may use</legend>
        {servers.length === 0 && <small>No servers in the hub yet.</small>}
        <div className="agent-servers">
          {servers.map((s) => (
            <label key={s.id} className="check"><input type="checkbox" checked={picked.includes(s.id)} onChange={() => setPicked((p) => flip(p, s.id))} disabled={s.disabled} />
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
        <button className="btn btn-primary" disabled={busy || !name.trim()}>{busy && <Spinner />} {agent ? "Save changes" : "Create agent"}</button>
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

function AgentCard({ a, docs, onChanged, onEdit }: { a: Agent; docs: KnowledgeDoc[]; onChanged: () => void; onEdit: () => void }) {
  const reads = docs.filter((d) => a.knowledge?.includes(d.id));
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
      {reads.length > 0 && <div className="muted agent-role">Reads: {reads.map((d) => d.name).join(", ")}</div>}
      <Caps a={a} onSave={(budget) => run(() => api.updateAgent(a.id, { budget }), "Caps saved")} />
      {a.allowedTools.length > 0 && (
        <div className="muted agent-role">Always allowed: <span className="mono">{a.allowedTools.join(", ")}</span></div>
      )}
      <div className="row">
        <button className="btn btn-ghost btn-sm" aria-label={`Edit @${a.id}`} onClick={onEdit}>Edit</button>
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

/** The small form New chat opens: a name, or none for chat-2, chat-3… */
function NewChat({ onDone }: { onDone: (made?: Chat) => void }) {
  const toast = useToast();
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const create = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      onDone(await api.createChat(name));
    } catch (err) {
      toast.error("Couldn't start the chat", (err as Error).message);
      setBusy(false);
    }
  };
  return (
    <form className="row new-chat" onSubmit={create}>
      <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Name, e.g. research" aria-label="Name of the new chat" maxLength={40} autoFocus />
      <button className="btn btn-primary btn-sm" disabled={busy}>{busy && <Spinner />} Create</button>
      <button type="button" className="btn btn-ghost btn-sm" onClick={() => onDone()}>Cancel</button>
    </form>
  );
}

export function Team() {
  const agents = useApi(api.agents, "Couldn't load agents");
  const servers = useApi(api.servers, "Couldn't load servers");
  const docs = useApi(api.knowledge, "Couldn't load the knowledge base");
  const projects = useApi(api.projects, "Couldn't load the projects");
  const github = useApi(api.githubStatus, "Couldn't reach GitHub");
  const chats = useApi(api.chats, "Couldn't load the chats");
  const [picked, setPicked] = useState(DEFAULT_CHAT);
  // A chat that's gone, deleted here or in another window, falls back to #team
  const chat = chats.data?.some((c) => c.id === picked) ? picked : DEFAULT_CHAT;
  const loaded = useChat(chat, chats.reload);
  const messages = loaded ?? [];
  const toast = useToast();
  /** The agent form: closed, for a new agent, or for the agent with this id. */
  const [form, setForm] = useState<null | "new" | string>(null);
  const [naming, setNaming] = useState(false);
  const end = useRef<HTMLLIElement>(null);
  const count = messages.length;
  const running = messages.filter((m) => m.kind === "task" && m.status === "running").length;

  useEffect(() => { end.current?.scrollIntoView?.({ block: "end" }); }, [count, chat]);
  // An agent's "Working" light follows its tasks
  useEffect(() => {
    if (agents.data) agents.reload();
    // Agents change files and branches: read the project's git state again when work starts or ends
    if (projects.data) projects.reload();
  }, [running]);

  if (!agents.data || !chats.data) return <Loading label="Loading the team…" />;

  const editing = agents.data.find((a) => a.id === form);
  const act = async (fn: () => Promise<unknown>, done: [string, string], failed: string) => {
    try {
      await fn();
      toast.success(...done);
      agents.reload();
      await chats.reload();
    } catch (err) {
      toast.error(failed, (err as Error).message);
    }
  };

  return (
    <div className="page page-full">
      <PageHeader
        title="Team"
        subtitle={<>Claude agents that work in chats with you, starting with <b>#team</b>. Mention one with <code>@</code> to give it a task. Anything that changes something waits for your Allow.</>}
        actions={form === null && <button className="btn btn-primary" onClick={() => setForm("new")}>New agent</button>}
      />
      <div className="team">
        <aside className="team-side">
          {form !== null && (form === "new" || editing) && (
            <AgentForm key={form} servers={servers.data ?? []} docs={docs.data ?? []} agent={editing}
              onDone={(saved) => { setForm(null); if (saved) { agents.reload(); projects.reload(); } }} />
          )}
          <ul className="agents">
            {agents.data.map((a) => <AgentCard key={a.id} a={a} docs={docs.data ?? []} onChanged={agents.reload} onEdit={() => setForm(a.id)} />)}
            {agents.data.length === 0 && form === null && <li className="agent muted">No agents yet. Create one to start.</li>}
          </ul>
        </aside>
        <section className="channel" aria-label={`#${chat}`}>
          <div className="channel-head">
            <div className="chat-tabs" role="tablist" aria-label="Chats">
              {chats.data.map((c) => (
                <button key={c.id} role="tab" aria-selected={c.id === chat} className={`chat-tab${c.id === chat ? " active" : ""}`}
                  title={c.waiting > 0 ? "A request waits for your answer here" : c.running > 0 ? "An agent is working here" : c.name}
                  onClick={() => setPicked(c.id)}>
                  #{c.id}
                  {c.waiting > 0 ? <span className="chat-badge" aria-label={`${c.waiting} waiting for you`}>{c.waiting}</span>
                    : c.running > 0 && <span className="lamp lamp-checking" aria-label="working"><span className="lamp-dot" /></span>}
                </button>
              ))}
            </div>
            <span className="muted">{agents.data.length} {agents.data.length === 1 ? "agent" : "agents"} and you</span>
            <span className="spacer" />
            {naming ? (
              <NewChat onDone={async (made) => {
                setNaming(false);
                if (!made) return;
                await chats.reload();
                setPicked(made.id);
                toast.success("New chat", `#${made.id} starts empty. Agents remember each chat on its own.`);
              }} />
            ) : (
              <>
                <button className="btn btn-ghost btn-sm" onClick={() => setNaming(true)}>New chat</button>
                <ConfirmButton className="btn btn-ghost btn-sm" confirmLabel={`Clear #${chat} and its memories`} label={`Clear #${chat}`}
                  onConfirm={() => act(() => api.clearChat(chat), ["Chat cleared", `Agents start #${chat} without memory of it.`], "Couldn't clear the chat")}>Clear chat</ConfirmButton>
                {chat !== DEFAULT_CHAT && (
                  <ConfirmButton className="btn btn-danger btn-sm" confirmLabel={`Delete #${chat}`} label={`Delete #${chat}`}
                    onConfirm={() => act(() => api.deleteChat(chat), ["Chat deleted", `#${chat}`], "Couldn't delete the chat")}>Delete chat</ConfirmButton>
                )}
              </>
            )}
          </div>
          <ul className="messages">
            <Thread messages={messages} />
            {loaded === null ? <li className="muted msg">Loading…</li> : messages.length === 0 && <li className="muted msg">Nothing here yet.</li>}
            <li ref={end} aria-hidden="true" />
          </ul>
          <Composer key={chat} agents={agents.data} chat={chat} />
        </section>
        {projects.data && <ProjectPanel projects={projects.data} agents={agents.data} messages={messages} github={github.data} />}
      </div>
    </div>
  );
}
