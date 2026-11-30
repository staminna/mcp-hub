import { readFile, mkdir } from "fs/promises";
import { existsSync } from "fs";
import { dirname, join } from "path";
import { createHash, randomBytes, randomUUID, scrypt as scryptCb, timingSafeEqual } from "crypto";
import { HUB_HOME } from "../config/defaults.js";
import { writeFilePrivate } from "../fs/private.js";

/**
 * People who may use the dashboard. Passwords are scrypt hashes; sessions and invites are
 * stored as SHA-256 hashes of their tokens, so the file alone can't be used to log in.
 * The file is gitignored and written readable by you only.
 */
export const ACCOUNTS_PATH = join(HUB_HOME, "accounts.json");

export type Role = "owner" | "admin" | "member";
export const ROLES: Role[] = ["owner", "admin", "member"];

export interface User {
  id: string;
  username: string;
  role: Role;
  createdAt: string;
  disabled?: boolean;
  /** "salt:hash", both hex. */
  password: string;
}
/** What the page may see of a user. */
export type PublicUser = Omit<User, "password">;

interface Session { hash: string; userId: string; expires: string }
interface Invite { hash: string; role: Exclude<Role, "owner">; by: string; expires: string; used?: string }
interface Accounts { users: User[]; sessions: Session[]; invites: Invite[] }

export const SESSION_DAYS = 30;
export const INVITE_DAYS = 7;
export const MIN_PASSWORD = 10;

const sha = (s: string) => createHash("sha256").update(s).digest("hex");
const scrypt = (password: string, salt: Buffer) =>
  new Promise<Buffer>((resolve, reject) => scryptCb(password, salt, 64, { N: 16384, r: 8, p: 1 }, (err, key) => (err ? reject(err) : resolve(key))));
const days = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString();
export const publicUser = ({ password: _p, ...u }: User): PublicUser => u;

let cache: Accounts | null = null;
let writing: Promise<void> = Promise.resolve();

async function load(): Promise<Accounts> {
  if (cache) return cache;
  let a: Accounts = { users: [], sessions: [], invites: [] };
  if (existsSync(ACCOUNTS_PATH)) {
    const raw = JSON.parse(await readFile(ACCOUNTS_PATH, "utf-8"));
    a = { users: raw.users ?? [], sessions: raw.sessions ?? [], invites: raw.invites ?? [] };
  }
  cache = a;
  return a;
}

function save(): Promise<void> {
  const now = new Date().toISOString();
  const a = cache!;
  // Drop what has expired on the way out
  a.sessions = a.sessions.filter((s) => s.expires > now);
  a.invites = a.invites.filter((i) => i.expires > now && !i.used);
  const text = JSON.stringify(a, null, 2) + "\n";
  writing = writing.then(async () => {
    await mkdir(dirname(ACCOUNTS_PATH), { recursive: true });
    await writeFilePrivate(ACCOUNTS_PATH, text);
  });
  return writing;
}

/** Tests only: read the file again next time. */
export function forgetAccounts(): void {
  cache = null;
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  return `${salt.toString("hex")}:${(await scrypt(password, salt)).toString("hex")}`;
}

export async function checkPassword(password: string, stored: string): Promise<boolean> {
  const [salt, hash] = stored.split(":");
  if (!salt || !hash) return false;
  const key = await scrypt(password, Buffer.from(salt, "hex"));
  const want = Buffer.from(hash, "hex");
  return want.length === key.length && timingSafeEqual(want, key);
}

/** True until the first account (the owner) exists; until then the dashboard is open, as before. */
export async function needsSetup(): Promise<boolean> {
  return (await load()).users.length === 0;
}

export async function listUsers(): Promise<PublicUser[]> {
  return (await load()).users.map(publicUser);
}

const USERNAME = /^[a-z0-9][a-z0-9._-]{1,31}$/;

function checkNew(a: Accounts, username: string, password: string): void {
  if (!USERNAME.test(username)) throw new Error("A username is 2 to 32 lowercase letters, numbers, dots, dashes or underscores");
  if (username === "you") throw new Error('"you" is reserved');
  if (a.users.some((u) => u.username === username)) throw new Error(`The username ${username} is taken`);
  if (password.length < MIN_PASSWORD) throw new Error(`A password needs at least ${MIN_PASSWORD} characters`);
}

/**
 * Register. With no users yet, this makes the owner and needs no invite. After that it
 * needs an unused, unexpired invite, which gives the role it was made for.
 */
export async function register(usernameIn: string, password: string, invite?: string): Promise<PublicUser> {
  const a = await load();
  const username = String(usernameIn ?? "").trim().toLowerCase();
  let role: Role = "owner";
  let inv: Invite | undefined;
  if (a.users.length > 0) {
    const now = new Date().toISOString();
    inv = a.invites.find((i) => i.hash === sha(String(invite ?? "").trim()) && !i.used && i.expires > now);
    if (!inv) throw new Error("You need a valid invite to register. Ask the owner or an admin for one.");
    role = inv.role;
  }
  checkNew(a, username, String(password ?? ""));
  const user: User = { id: randomUUID(), username, role, createdAt: new Date().toISOString(), password: await hashPassword(password) };
  a.users.push(user);
  if (inv) inv.used = user.id;
  await save();
  return publicUser(user);
}

/** A new invite code, shown once. Only its hash is kept. */
export async function createInvite(by: PublicUser, role: Exclude<Role, "owner"> = "member"): Promise<{ code: string; expires: string; role: Role }> {
  const a = await load();
  const code = randomBytes(12).toString("base64url");
  const invite: Invite = { hash: sha(code), role: role === "admin" ? "admin" : "member", by: by.id, expires: days(INVITE_DAYS) };
  a.invites.push(invite);
  await save();
  return { code, expires: invite.expires, role: invite.role };
}

/** Check a username and password; on success a new session token (for the cookie). */
export async function login(usernameIn: string, password: string): Promise<{ token: string; user: PublicUser } | null> {
  const a = await load();
  const user = a.users.find((u) => u.username === String(usernameIn ?? "").trim().toLowerCase());
  // Hash even for an unknown name, so the answer takes as long either way
  const ok = await checkPassword(String(password ?? ""), user?.password ?? "00:00");
  if (!user || !ok || user.disabled) return null;
  const token = randomBytes(32).toString("base64url");
  a.sessions.push({ hash: sha(token), userId: user.id, expires: days(SESSION_DAYS) });
  await save();
  return { token, user: publicUser(user) };
}

/** The user a session token belongs to, if it's valid and the user still may log in. */
export async function sessionUser(token: string | undefined): Promise<PublicUser | null> {
  if (!token) return null;
  const a = await load();
  const s = a.sessions.find((x) => x.hash === sha(token));
  if (!s || s.expires <= new Date().toISOString()) return null;
  const user = a.users.find((u) => u.id === s.userId);
  return user && !user.disabled ? publicUser(user) : null;
}

export async function logout(token: string | undefined): Promise<void> {
  if (!token) return;
  const a = await load();
  a.sessions = a.sessions.filter((s) => s.hash !== sha(token));
  await save();
}

export async function changePassword(userId: string, current: string, next: string): Promise<void> {
  const a = await load();
  const user = a.users.find((u) => u.id === userId);
  if (!user || !(await checkPassword(String(current ?? ""), user.password))) throw new Error("The current password is wrong");
  if (String(next ?? "").length < MIN_PASSWORD) throw new Error(`A password needs at least ${MIN_PASSWORD} characters`);
  user.password = await hashPassword(next);
  await save();
}

/**
 * Change someone's role or switch them off. Nobody changes the owner, and only the owner
 * makes or unmakes admins. Switching someone off ends their sessions.
 */
export async function updateUser(actor: PublicUser, id: string, patch: { role?: Role; disabled?: boolean }): Promise<PublicUser> {
  const a = await load();
  const user = a.users.find((u) => u.id === id);
  if (!user) throw new Error("No such user");
  if (user.role === "owner") throw new Error("The owner can't be changed");
  if (user.id === actor.id) throw new Error("You can't change your own role or switch yourself off");
  if (patch.role !== undefined) {
    if (patch.role !== "admin" && patch.role !== "member") throw new Error("The role is admin or member");
    if (actor.role !== "owner" && (patch.role === "admin" || user.role === "admin")) throw new Error("Only the owner makes or unmakes admins");
    user.role = patch.role;
  }
  if (patch.disabled !== undefined) {
    if (actor.role !== "owner" && user.role === "admin") throw new Error("Only the owner switches admins off");
    user.disabled = patch.disabled === true;
    if (user.disabled) a.sessions = a.sessions.filter((s) => s.userId !== user.id);
  }
  await save();
  return publicUser(user);
}

export async function removeUser(actor: PublicUser, id: string): Promise<void> {
  const a = await load();
  const user = a.users.find((u) => u.id === id);
  if (!user) throw new Error("No such user");
  if (user.role === "owner") throw new Error("The owner can't be removed");
  if (user.id === actor.id) throw new Error("You can't remove yourself");
  if (actor.role !== "owner" && user.role === "admin") throw new Error("Only the owner removes admins");
  a.users = a.users.filter((u) => u.id !== id);
  a.sessions = a.sessions.filter((s) => s.userId !== id);
  await save();
}

/** Failed logins per username and address: after 5 in 15 minutes, wait. In memory only. */
const failures = new Map<string, number[]>();
export const LOGIN_LIMIT = { tries: 5, windowMs: 15 * 60_000 };
export function tooManyTries(key: string, now = Date.now()): boolean {
  const recent = (failures.get(key) ?? []).filter((t) => now - t < LOGIN_LIMIT.windowMs);
  failures.set(key, recent);
  return recent.length >= LOGIN_LIMIT.tries;
}
export function failedLogin(key: string, now = Date.now()): void {
  failures.set(key, [...(failures.get(key) ?? []), now]);
}
export function clearFailures(key?: string): void {
  if (key) failures.delete(key);
  else failures.clear();
}
