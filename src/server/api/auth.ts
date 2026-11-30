import { Router, type Request, type Response, type NextFunction, type RequestHandler } from "express";
import { route } from "../route.js";
import {
  SESSION_DAYS, changePassword, clearFailures, createInvite, failedLogin, listUsers, login, logout, needsSetup,
  register, removeUser, sessionUser, tooManyTries, updateUser, type PublicUser,
} from "../../auth/users.js";

export const COOKIE = "meshora_session";

/** The session token from the Cookie header (no cookie library needed for one cookie). */
export function sessionToken(req: Request): string | undefined {
  for (const part of (req.headers.cookie ?? "").split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === COOKIE) return decodeURIComponent(v.join("="));
  }
  return undefined;
}

/** HttpOnly: page scripts can't read it. SameSite=Strict: other sites' requests don't carry it. */
function setCookie(req: Request, res: Response, token: string): void {
  const secure = req.secure || req.headers["x-forwarded-proto"] === "https" ? "; Secure" : "";
  res.setHeader("Set-Cookie", `${COOKIE}=${encodeURIComponent(token)}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${SESSION_DAYS * 86_400}${secure}`);
}
const clearCookie = (res: Response) => res.setHeader("Set-Cookie", `${COOKIE}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0`);

/** Who is logged in, for the routes after this one. */
export const currentUser = (res: Response): PublicUser | undefined => res.locals.user;

/**
 * Once the owner account exists, every /api route needs a valid session. Before that the
 * dashboard is open (this machine only, as before), so a fresh install still works.
 */
export function requireLogin(): RequestHandler {
  return (req: Request, res: Response, next: NextFunction) => {
    void (async () => {
      const user = await sessionUser(sessionToken(req));
      if (user) res.locals.user = user;
      if (user || (await needsSetup())) return next();
      res.status(401).json({ error: "Log in first" });
    })().catch(next);
  };
}

const isAdmin = (u?: PublicUser) => u?.role === "owner" || u?.role === "admin";
const errorOf = (err: unknown) => ({ error: (err as Error).message });

export const authRouter = Router();

// Who you are, and whether the owner account still has to be made
authRouter.get("/me", route(async (req, res) => {
  res.json({ setup: await needsSetup(), user: await sessionUser(sessionToken(req)) });
}));

// The first account becomes the owner; after that an invite is needed. You're logged in after.
authRouter.post("/register", route(async (req, res) => {
  try {
    const { username, password, invite } = req.body ?? {};
    const user = await register(username, password, invite);
    const session = (await login(user.username, password))!;
    setCookie(req, res, session.token);
    res.status(201).json({ user: session.user });
  } catch (err) {
    res.status(400).json(errorOf(err));
  }
}));

authRouter.post("/login", route(async (req, res) => {
  const username = String(req.body?.username ?? "").trim().toLowerCase();
  const key = `${req.ip}|${username}`;
  if (tooManyTries(key)) return res.status(429).json({ error: "Too many tries. Wait 15 minutes and try again." });
  const session = await login(username, String(req.body?.password ?? ""));
  if (!session) {
    failedLogin(key);
    return res.status(401).json({ error: "Wrong username or password" });
  }
  clearFailures(key);
  setCookie(req, res, session.token);
  res.json({ user: session.user });
}));

authRouter.post("/logout", route(async (req, res) => {
  await logout(sessionToken(req));
  clearCookie(res);
  res.json({ ok: true });
}));

/** The routes below need a logged-in user; some need an admin or the owner. */
const signedIn = (admin = false): RequestHandler => (req, res, next) => {
  void (async () => {
    const user = await sessionUser(sessionToken(req));
    if (!user) return res.status(401).json({ error: "Log in first" });
    if (admin && !isAdmin(user)) return res.status(403).json({ error: "Only the owner or an admin can do this" });
    res.locals.user = user;
    next();
  })().catch(next);
};

authRouter.post("/password", signedIn(), route(async (req, res) => {
  try {
    await changePassword(currentUser(res)!.id, req.body?.current, req.body?.next);
    res.json({ ok: true });
  } catch (err) {
    res.status(400).json(errorOf(err));
  }
}));

authRouter.get("/users", signedIn(true), route(async (_req, res) => {
  res.json(await listUsers());
}));

// A one-time code someone uses to register; it's shown here once and never stored as text
authRouter.post("/invites", signedIn(true), route(async (req, res) => {
  const role = req.body?.role === "admin" ? "admin" : "member";
  if (role === "admin" && currentUser(res)!.role !== "owner") return res.status(403).json({ error: "Only the owner invites admins" });
  res.status(201).json(await createInvite(currentUser(res)!, role));
}));

authRouter.put("/users/:id", signedIn(true), route(async (req, res) => {
  try {
    const patch: { role?: "admin" | "member"; disabled?: boolean } = {};
    if (req.body?.role !== undefined) patch.role = req.body.role;
    if (req.body?.disabled !== undefined) patch.disabled = req.body.disabled === true;
    res.json(await updateUser(currentUser(res)!, req.params.id, patch));
  } catch (err) {
    res.status(400).json(errorOf(err));
  }
}));

authRouter.delete("/users/:id", signedIn(true), route(async (req, res) => {
  try {
    await removeUser(currentUser(res)!, req.params.id);
    res.status(204).end();
  } catch (err) {
    res.status(400).json(errorOf(err));
  }
}));
