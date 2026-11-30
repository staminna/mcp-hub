import { useState, type FormEvent } from "react";
import { api, type Invite, type User } from "../api.ts";
import { useAuth } from "../auth.tsx";
import { useToast } from "../toast.tsx";
import { useApi } from "../useApi.ts";
import { ConfirmButton, PageHeader, Spinner, Tag } from "../components/ui.tsx";

const ROLE_TEXT = { owner: "Owner", admin: "Admin", member: "Member" } as const;

function Password() {
  const toast = useToast();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [busy, setBusy] = useState(false);
  const save = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await api.changePassword(current, next);
      toast.success("Password changed");
      setCurrent("");
      setNext("");
    } catch (err) {
      toast.error("Couldn't change the password", (err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <form className="row people-password" onSubmit={save}>
      <label className="field"><span>Current password</span><input type="password" value={current} onChange={(e) => setCurrent(e.target.value)} autoComplete="current-password" /></label>
      <label className="field"><span>New password</span><input type="password" value={next} onChange={(e) => setNext(e.target.value)} autoComplete="new-password" /></label>
      <button className="btn btn-sm" disabled={busy || !current || next.length < 10}>{busy && <Spinner />} Change password</button>
    </form>
  );
}

function Invites({ canInviteAdmins }: { canInviteAdmins: boolean }) {
  const toast = useToast();
  const [role, setRole] = useState<"member" | "admin">("member");
  const [made, setMade] = useState<Invite | null>(null);
  const make = async () => {
    try {
      setMade(await api.invite(role));
    } catch (err) {
      toast.error("Couldn't make an invite", (err as Error).message);
    }
  };
  const link = made && `${window.location.origin}/?invite=${encodeURIComponent(made.code)}`;
  return (
    <section className="panel" aria-label="Invite">
      <h2 className="panel-title">Invite someone</h2>
      <p className="muted">An invite works once and for {7} days. It's shown here only now: send it to the person, who opens the link and picks a username and password.</p>
      <div className="row">
        {canInviteAdmins && (
          <select value={role} onChange={(e) => setRole(e.target.value as "member" | "admin")} aria-label="Role" className="people-role">
            <option value="member">as a member</option>
            <option value="admin">as an admin</option>
          </select>
        )}
        <button className="btn btn-primary btn-sm" onClick={make}>Make an invite</button>
      </div>
      {made && link && (
        <div className="people-invite">
          <div className="mono wrap" aria-label="Invite link">{link}</div>
          <div className="row">
            <button className="btn btn-ghost btn-sm" onClick={() => navigator.clipboard?.writeText(link).then(() => toast.success("Link copied"), () => undefined)}>Copy link</button>
            <span className="muted">Code <span className="mono">{made.code}</span> · {ROLE_TEXT[made.role]} · until {new Date(made.expires).toLocaleDateString()}</span>
          </div>
        </div>
      )}
    </section>
  );
}

function Person({ u, me, onChanged }: { u: User; me: User; onChanged: () => void }) {
  const toast = useToast();
  const run = async (fn: () => Promise<unknown>, done: string) => {
    try {
      await fn();
      toast.success(done, u.username);
      onChanged();
    } catch (err) {
      toast.error("Couldn't change it", (err as Error).message);
    }
  };
  const self = u.id === me.id;
  // Admins manage members; the owner manages everyone but themself
  const canManage = !self && u.role !== "owner" && (me.role === "owner" || u.role === "member");
  return (
    <li className={`target${u.disabled ? " off" : ""}`}>
      <div className="target-main">
        <div className="row">
          <span className="target-name">{u.username}</span>
          <Tag>{ROLE_TEXT[u.role]}</Tag>
          {self && <span className="muted">you</span>}
          {u.disabled && <span className="error-text">switched off</span>}
        </div>
        <div className="muted">Since {new Date(u.createdAt).toLocaleDateString()}</div>
      </div>
      {canManage && (
        <div className="row">
          {me.role === "owner" && (
            <button className="btn btn-ghost btn-sm" onClick={() => run(() => api.setUser(u.id, { role: u.role === "admin" ? "member" : "admin" }), u.role === "admin" ? "Now a member" : "Now an admin")}>
              {u.role === "admin" ? "Make member" : "Make admin"}
            </button>
          )}
          <button className="btn btn-ghost btn-sm" onClick={() => run(() => api.setUser(u.id, { disabled: !u.disabled }), u.disabled ? "Switched on" : "Switched off")}>
            {u.disabled ? "Switch on" : "Switch off"}
          </button>
          <ConfirmButton className="btn btn-danger btn-sm" confirmLabel={`Remove ${u.username}`} label={`Remove ${u.username}`}
            onConfirm={() => run(() => api.removeUser(u.id), "Removed")}>Remove</ConfirmButton>
        </div>
      )}
    </li>
  );
}

function Everyone({ me }: { me: User }) {
  const users = useApi(api.users, "Couldn't load the people");
  return (
    <>
      <h2 className="section-title">People</h2>
      <ul className="targets">
        {(users.data ?? []).map((u) => <Person key={u.id} u={u} me={me} onChanged={users.reload} />)}
      </ul>
      <Invites canInviteAdmins={me.role === "owner"} />
    </>
  );
}

export function People() {
  const { user, logout } = useAuth();
  if (!user) {
    return (
      <div className="page">
        <PageHeader title="People" subtitle="No accounts yet: Meshora is open to this machine. Reload the page to create the owner account." />
      </div>
    );
  }
  const admin = user.role === "owner" || user.role === "admin";
  return (
    <div className="page">
      <PageHeader
        title="People"
        subtitle={<>You're logged in as <b>{user.username}</b> ({ROLE_TEXT[user.role]}). {admin ? "Invite people and manage what they can do." : "The owner and admins manage who can log in."}</>}
        actions={<button className="btn btn-ghost" onClick={() => void logout()}>Log out</button>}
      />
      <section className="panel" aria-label="Your account">
        <h2 className="panel-title">Your password</h2>
        <Password />
      </section>
      {admin && <Everyone me={user} />}
    </div>
  );
}
