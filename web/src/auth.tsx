import { createContext, useContext, useEffect, useState, type FormEvent, type ReactNode } from "react";
import { api, LOGGED_OUT, type Me, type User } from "./api.ts";
import { Loading, Spinner } from "./components/ui.tsx";

interface Auth { user: User | null; logout: () => Promise<void> }
const AuthContext = createContext<Auth>({ user: null, logout: async () => undefined });

/** The logged-in person (null while no account exists yet), and a way to log out. */
export const useAuth = () => useContext(AuthContext);

type Screen = "login" | "register";

/** Owner setup, login and register forms. */
function Gate({ setup, onIn }: { setup: boolean; onIn: (u: User) => void }) {
  const [screen, setScreen] = useState<Screen>(setup ? "register" : "login");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [invite, setInvite] = useState(() => new URLSearchParams(window.location.search).get("invite") ?? "");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const registering = setup || screen === "register";

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const { user } = registering ? await api.register(username, password, setup ? undefined : invite) : await api.login(username, password);
      onIn(user);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="gate">
      <form className="form gate-form" onSubmit={submit}>
        <div className="brand gate-brand"><span className="brand-mark" aria-hidden="true"><i /><i /><i /><i /></span>Meshora</div>
        <h1>{setup ? "Create the owner account" : registering ? "Register with an invite" : "Log in"}</h1>
        {setup && <p className="muted">The first account owns this Meshora. From now on, everyone logs in; others join with an invite you make on the People page.</p>}
        <label className="field"><span>Username</span>
          <input value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="username" autoFocus />
        </label>
        <label className="field"><span>Password</span>
          <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete={registering ? "new-password" : "current-password"} />
          {registering && <small>At least 10 characters.</small>}
        </label>
        {registering && !setup && (
          <label className="field"><span>Invite code</span>
            <input className="mono" value={invite} onChange={(e) => setInvite(e.target.value)} autoComplete="off" />
          </label>
        )}
        {error && <p className="form-problem" role="alert">{error}</p>}
        <div className="form-actions">
          {!setup && (
            <button type="button" className="btn btn-ghost" onClick={() => { setScreen(registering ? "login" : "register"); setError(null); }}>
              {registering ? "I have an account" : "I have an invite"}
            </button>
          )}
          <button className="btn btn-primary" disabled={busy || !username.trim() || !password}>
            {busy && <Spinner />} {setup ? "Create account" : registering ? "Register" : "Log in"}
          </button>
        </div>
      </form>
    </div>
  );
}

/**
 * Shows the app only to someone logged in, once an account exists. Before the first
 * account, it asks for the owner account.
 */
export function AuthGate({ children }: { children: ReactNode }) {
  const [me, setMe] = useState<Me | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api.me().then(setMe, (err) => setError((err as Error).message));
    const out = () => setMe((m) => (m ? { ...m, user: null } : m));
    window.addEventListener(LOGGED_OUT, out);
    return () => window.removeEventListener(LOGGED_OUT, out);
  }, []);

  if (error) return <div className="gate"><p className="error-text">Couldn't reach Meshora: {error}</p></div>;
  if (!me) return <Loading label="Opening Meshora…" />;
  if (!me.user) return <Gate setup={me.setup} onIn={(user) => setMe({ setup: false, user })} />;
  const logout = async () => {
    await api.logout().catch(() => undefined);
    setMe({ setup: false, user: null });
  };
  return <AuthContext.Provider value={{ user: me.user, logout }}>{children}</AuthContext.Provider>;
}
