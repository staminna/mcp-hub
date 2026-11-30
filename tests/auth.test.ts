import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import { type Server } from "http";
import { statSync } from "fs";
import { createServer } from "../src/server/index.js";
import {
  ACCOUNTS_PATH, LOGIN_LIMIT, checkPassword, clearFailures, createInvite, failedLogin, forgetAccounts, hashPassword,
  login, needsSetup, register, removeUser, sessionUser, tooManyTries, updateUser,
} from "../src/auth/users.js";
import { CHAT_PATH, forgetChat, readChat } from "../src/agents/chat.js";
import { read, remove, write } from "./helpers.js";

const PW = "correct horse battery";

beforeEach(() => {
  remove(ACCOUNTS_PATH);
  forgetAccounts();
  clearFailures();
});

describe("accounts", () => {
  it("hashes passwords with a salt and checks them", async () => {
    const h = await hashPassword(PW);
    expect(h).not.toContain(PW);
    expect(h).not.toBe(await hashPassword(PW));
    expect(await checkPassword(PW, h)).toBe(true);
    expect(await checkPassword("wrong one!!", h)).toBe(false);
    expect(await checkPassword(PW, "nosalt")).toBe(false);
    expect(await checkPassword(PW, "00:00")).toBe(false);
  });

  it("makes the first account the owner; after that only with an invite, once", async () => {
    expect(await needsSetup()).toBe(true);
    const owner = await register(" Jo ", PW);
    expect(owner).toMatchObject({ username: "jo", role: "owner" });
    expect(owner).not.toHaveProperty("password");
    expect(await needsSetup()).toBe(false);
    await expect(register("ann", PW)).rejects.toThrow(/valid invite/);
    await expect(register("ann", PW, "made-up")).rejects.toThrow(/valid invite/);
    const inv = await createInvite(owner, "admin");
    expect(inv.role).toBe("admin");
    expect(read(ACCOUNTS_PATH)).not.toContain(inv.code); // only its hash is kept
    expect(await register("ann", PW, inv.code)).toMatchObject({ role: "admin" });
    await expect(register("bob", PW, inv.code)).rejects.toThrow(/valid invite/); // used
    expect((statSync(ACCOUNTS_PATH).mode & 0o777).toString(8)).toBe("600");
  });

  it("refuses bad usernames, taken ones and short passwords", async () => {
    await expect(register("x", PW)).rejects.toThrow(/2 to 32/);
    await expect(register("you", PW)).rejects.toThrow(/reserved/);
    await expect(register("jo", "short")).rejects.toThrow(/at least 10/);
    const owner = await register("jo", PW);
    const inv = await createInvite(owner);
    await expect(register("JO", PW, inv.code)).rejects.toThrow(/taken/);
    await expect(register(undefined as any, undefined as any, inv.code)).rejects.toThrow(/2 to 32/);
  });

  it("logs in, checks sessions, and expired invites and sessions don't work", async () => {
    const owner = await register("jo", PW);
    expect(await login("jo", "nope nope nope")).toBeNull();
    expect(await login("nobody", PW)).toBeNull();
    expect(await login(undefined as any, undefined as any)).toBeNull();
    const s = (await login("JO", PW))!;
    expect(s.user.id).toBe(owner.id);
    expect(await sessionUser(s.token)).toMatchObject({ username: "jo" });
    expect(await sessionUser(undefined)).toBeNull();
    expect(await sessionUser("forged")).toBeNull();
    expect(read(ACCOUNTS_PATH)).not.toContain(s.token);
    // expire everything by editing the file
    const inv = await createInvite(owner);
    const raw = JSON.parse(read(ACCOUNTS_PATH));
    for (const x of [...raw.sessions, ...raw.invites]) x.expires = "2000-01-01T00:00:00.000Z";
    write(ACCOUNTS_PATH, raw);
    forgetAccounts();
    expect(await sessionUser(s.token)).toBeNull();
    await expect(register("ann", PW, inv.code)).rejects.toThrow(/valid invite/);
  });

  it("reads an accounts file with missing parts", async () => {
    write(ACCOUNTS_PATH, {});
    expect(await needsSetup()).toBe(true);
  });

  it("guards roles: the owner can't be changed, admins can't touch admins, nobody changes themselves", async () => {
    const owner = await register("jo", PW);
    const admin = await register("ann", PW, (await createInvite(owner, "admin")).code);
    const member = await register("bob", PW, (await createInvite(owner)).code);
    const other = await register("cy", PW, (await createInvite(admin)).code);
    await expect(updateUser(admin, owner.id, { role: "member" })).rejects.toThrow(/owner can't be changed/);
    await expect(updateUser(admin, admin.id, { disabled: true })).rejects.toThrow(/yourself/);
    await expect(updateUser(admin, member.id, { role: "admin" })).rejects.toThrow(/Only the owner/);
    await expect(updateUser(owner, member.id, { role: "owner" as any })).rejects.toThrow(/admin or member/);
    await expect(updateUser(owner, "ghost", {})).rejects.toThrow(/No such user/);
    expect(await updateUser(owner, member.id, { role: "admin" })).toMatchObject({ role: "admin" });
    await expect(updateUser(admin, member.id, { disabled: true })).rejects.toThrow(/Only the owner switches admins off/);
    // switching someone off ends their sessions and stops new logins
    const s = (await login("cy", PW))!;
    expect(await updateUser(admin, other.id, { disabled: true })).toMatchObject({ disabled: true });
    expect(await sessionUser(s.token)).toBeNull();
    expect(await login("cy", PW)).toBeNull();
    expect(await updateUser(admin, other.id, { disabled: false })).toMatchObject({ disabled: false });
    // removing
    await expect(removeUser(admin, owner.id)).rejects.toThrow(/owner can't be removed/);
    await expect(removeUser(admin, admin.id)).rejects.toThrow(/yourself/);
    await expect(removeUser(admin, member.id)).rejects.toThrow(/Only the owner removes admins/);
    await expect(removeUser(owner, "ghost")).rejects.toThrow(/No such user/);
    await removeUser(admin, other.id);
    await removeUser(owner, member.id);
    expect(await login("bob", PW)).toBeNull();
  });

  it("slows down guessing: 5 failures in 15 minutes", () => {
    const t = 1_000_000;
    for (let i = 0; i < LOGIN_LIMIT.tries; i++) failedLogin("k", t);
    expect(tooManyTries("k", t + 1)).toBe(true);
    expect(tooManyTries("k", t + LOGIN_LIMIT.windowMs + 1)).toBe(false);
    failedLogin("k2");
    clearFailures("k2");
    expect(tooManyTries("k2")).toBe(false);
  });
});

describe("accounts API", () => {
  let srv: Server;
  let base = "";
  /** A tiny browser: keeps the session cookie it's given. */
  function client() {
    let cookie = "";
    return async (method: string, path: string, body?: unknown) => {
      const res = await fetch(base + path, {
        method,
        headers: { ...(body === undefined ? {} : { "Content-Type": "application/json" }), ...(cookie ? { Cookie: cookie } : {}) },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      const set = res.headers.get("set-cookie");
      if (set) cookie = set.split(";")[0].endsWith("=") ? "" : set.split(";")[0];
      const text = await res.text();
      let json: any;
      try { json = JSON.parse(text); } catch { /* a page, not JSON */ }
      return { status: res.status, json, setCookie: set };
    };
  }
  beforeAll(async () => {
    srv = createServer().listen(0);
    await new Promise((r) => srv.once("listening", r));
    const a = srv.address();
    base = `http://127.0.0.1:${typeof a === "object" && a ? a.port : 0}`;
  });
  afterAll(() => srv.close());

  it("is open until the owner exists, then everything needs a login", async () => {
    const me = client();
    expect((await me("GET", "/api/auth/me")).json).toEqual({ setup: true, user: null });
    expect((await me("GET", "/api/servers")).status).toBe(200); // open, as before
    const reg = await me("POST", "/api/auth/register", { username: "jo", password: PW });
    expect(reg.status).toBe(201);
    expect(reg.setCookie).toMatch(/^meshora_session=.+; HttpOnly; SameSite=Strict; Path=\/; Max-Age=2592000$/);
    expect((await me("GET", "/api/auth/me")).json).toMatchObject({ setup: false, user: { username: "jo", role: "owner" } });
    expect((await me("GET", "/api/servers")).status).toBe(200);

    const stranger = client();
    expect((await stranger("GET", "/api/servers")).json).toEqual({ error: "Log in first" });
    expect((await stranger("GET", "/api/chat")).status).toBe(401);
    expect((await stranger("GET", "/api/auth/me")).json).toEqual({ setup: false, user: null });
    expect((await stranger("POST", "/api/auth/register", { username: "x2", password: PW })).json.error).toMatch(/valid invite/);
    expect((await stranger("GET", "/")).status).toBe(200); // the page itself loads, to show the login
  });

  it("logs in and out, marks the cookie Secure behind https, and limits guessing", async () => {
    const me = client();
    await me("POST", "/api/auth/register", { username: "jo", password: PW });
    await me("POST", "/api/auth/logout");
    expect((await me("GET", "/api/servers")).status).toBe(401);
    expect((await me("POST", "/api/auth/logout")).status).toBe(200);
    expect((await me("POST", "/api/auth/login", { username: "jo", password: "wrong password" })).json).toEqual({ error: "Wrong username or password" });
    const ok = await me("POST", "/api/auth/login", { username: "jo", password: PW });
    expect(ok.json.user.username).toBe("jo");
    expect((await me("GET", "/api/servers")).status).toBe(200);
    const https = await fetch(base + "/api/auth/login", { method: "POST", headers: { "Content-Type": "application/json", "X-Forwarded-Proto": "https" }, body: JSON.stringify({ username: "jo", password: PW }) });
    expect(https.headers.get("set-cookie")).toMatch(/; Secure$/);
    const guesser = client();
    for (let i = 0; i < 5; i++) await guesser("POST", "/api/auth/login", { username: "jo", password: `guess number ${i}` });
    expect((await guesser("POST", "/api/auth/login", { username: "jo", password: PW })).status).toBe(429);
    expect((await guesser("POST", "/api/auth/login", {})).status).toBe(401); // another name isn't blocked
  });

  it("changes passwords, invites people, and manages them as owner or admin", async () => {
    const jo = client();
    await jo("POST", "/api/auth/register", { username: "jo", password: PW });
    expect((await jo("POST", "/api/auth/password", { current: "wrong", next: "new password 123" })).json.error).toMatch(/current password is wrong/);
    expect((await jo("POST", "/api/auth/password", { current: PW, next: "short" })).json.error).toMatch(/at least 10/);
    expect((await jo("POST", "/api/auth/password", { current: PW, next: "new password 123" })).json).toEqual({ ok: true });

    const invite = (await jo("POST", "/api/auth/invites", { role: "admin" })).json;
    expect(invite).toMatchObject({ role: "admin", code: expect.any(String) });
    const ann = client();
    expect((await ann("POST", "/api/auth/register", { username: "ann", password: PW, invite: invite.code })).json.user.role).toBe("admin");
    expect((await ann("POST", "/api/auth/invites", { role: "admin" })).status).toBe(403);
    const memberCode = (await ann("POST", "/api/auth/invites", {})).json.code;
    const bob = client();
    await bob("POST", "/api/auth/register", { username: "bob", password: PW, invite: memberCode });
    expect((await bob("GET", "/api/auth/users")).status).toBe(403);
    expect((await client()("GET", "/api/auth/users")).status).toBe(401);
    expect((await client()("POST", "/api/auth/password", {})).status).toBe(401);

    const users = (await ann("GET", "/api/auth/users")).json;
    expect(users.map((u: any) => u.username)).toEqual(["jo", "ann", "bob"]);
    expect(JSON.stringify(users)).not.toContain("password");
    const bobId = users[2].id;
    expect((await ann("PUT", `/api/auth/users/${bobId}`, { disabled: true })).json.disabled).toBe(true);
    expect((await bob("GET", "/api/servers")).status).toBe(401);
    expect((await ann("PUT", `/api/auth/users/${bobId}`, { role: "admin" })).json.error).toMatch(/Only the owner/);
    expect((await jo("PUT", `/api/auth/users/${bobId}`, { role: "admin", disabled: false })).json).toMatchObject({ role: "admin", disabled: false });
    expect((await ann("DELETE", `/api/auth/users/${users[0].id}`)).json.error).toMatch(/owner can't be removed/);
    expect((await jo("DELETE", `/api/auth/users/${bobId}`)).status).toBe(204);
  });

  it("puts the author's name on messages and approvals", async () => {
    remove(CHAT_PATH);
    forgetChat();
    const jo = client();
    await jo("POST", "/api/auth/register", { username: "jo", password: PW });
    await jo("POST", "/api/chat", { text: "hello team" });
    expect((await readChat()).at(-1)).toMatchObject({ from: "you", author: "jo", text: "hello team" });
  });
});
