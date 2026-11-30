import { describe, it, expect, afterEach, vi } from "vitest";
import { act, screen, waitFor, within } from "@testing-library/react";
import { AuthGate, useAuth } from "./auth.tsx";
import { App } from "./App.tsx";
import { LOGGED_OUT, api } from "./api.ts";
import { People } from "./pages/People.tsx";
import { Team } from "./pages/Team.tsx";
import { installFakeApi } from "./test/fakeApi.ts";
import { renderWithToasts } from "./test/render.tsx";

const Who = () => {
  const { user } = useAuth();
  return <p>Signed in as {user?.username}</p>;
};
const owner = { id: "u1", username: "jo", role: "owner" as const, createdAt: "2026-11-01T00:00:00.000Z" };

afterEach(() => window.history.replaceState(null, "", "/"));

describe("AuthGate", () => {
  it("asks for the owner account when there's none, then lets you in", async () => {
    const st = installFakeApi({ me: { setup: true, user: null }, users: [] });
    const { user } = renderWithToasts(<AuthGate><Who /></AuthGate>);
    expect(await screen.findByText("Create the owner account")).toBeTruthy();
    expect(screen.queryByText("I have an invite")).toBeNull();
    expect(screen.queryByLabelText("Invite code")).toBeNull();
    await user.type(screen.getByLabelText("Username"), "jo");
    await user.type(screen.getByLabelText(/^Password/), "short");
    await user.click(screen.getByText("Create account"));
    expect(await screen.findByRole("alert")).toHaveProperty("textContent", "A password needs at least 10 characters");
    await user.clear(screen.getByLabelText(/^Password/));
    await user.type(screen.getByLabelText(/^Password/), "correct horse battery");
    await user.click(screen.getByText("Create account"));
    expect(await screen.findByText("Signed in as jo")).toBeTruthy();
    expect(st.users[0].role).toBe("owner");
  });

  it("logs in, says when it's wrong, and switches to registering with an invite", async () => {
    installFakeApi({ me: { setup: false, user: null } });
    const { user } = renderWithToasts(<AuthGate><Who /></AuthGate>);
    await user.type(await screen.findByLabelText("Username"), "jo");
    await user.type(screen.getByLabelText(/^Password/), "wrong password");
    await user.click(screen.getByRole("button", { name: "Log in" }));
    expect(await screen.findByText("Wrong username or password")).toBeTruthy();
    await user.click(screen.getByText("I have an invite"));
    expect(screen.getByText("Register with an invite")).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
    await user.click(screen.getByText("I have an account"));
    await user.clear(screen.getByLabelText(/^Password/));
    await user.type(screen.getByLabelText(/^Password/), "correct horse battery");
    await user.click(screen.getByRole("button", { name: "Log in" }));
    expect(await screen.findByText("Signed in as jo")).toBeTruthy();
  });

  it("opens an invite link straight on the register form", async () => {
    window.history.replaceState(null, "", "/?invite=good-invite");
    const st = installFakeApi({ me: { setup: false, user: null } });
    const { user } = renderWithToasts(<AuthGate><Who /></AuthGate>);
    await user.click(await screen.findByText("I have an invite"));
    expect((screen.getByLabelText("Invite code") as HTMLInputElement).value).toBe("good-invite");
    await user.type(screen.getByLabelText("Username"), "ann");
    await user.type(screen.getByLabelText(/^Password/), "a long password");
    await user.click(screen.getByRole("button", { name: "Register" }));
    expect(await screen.findByText("Signed in as ann")).toBeTruthy();
    expect(st.calls.find((c) => c.path === "/api/auth/register")!.body).toEqual({ username: "ann", password: "a long password", invite: "good-invite" });
  });

  it("goes back to the login when the server says the session is gone, and when Meshora can't be reached", async () => {
    const st = installFakeApi();
    renderWithToasts(<AuthGate><Who /></AuthGate>);
    expect(await screen.findByText("Signed in as jo")).toBeTruthy();
    st.fail["GET /api/servers"] = { status: 401, body: JSON.stringify({ error: "Log in first" }) };
    await act(async () => { await api.servers().catch(() => undefined); });
    expect(await screen.findByRole("button", { name: "Log in" })).toBeTruthy();
    // a 401 from the login itself doesn't count as "logged out"
    const spy = vi.fn();
    window.addEventListener(LOGGED_OUT, spy);
    await api.login("x", "y").catch(() => undefined);
    expect(spy).not.toHaveBeenCalled();
    window.removeEventListener(LOGGED_OUT, spy);
  });

  it("says when Meshora can't be reached", async () => {
    const st = installFakeApi();
    st.fail["GET /api/auth/me"] = { status: 500, body: "down" };
    renderWithToasts(<AuthGate><Who /></AuthGate>);
    expect(await screen.findByText("Couldn't reach Meshora: down")).toBeTruthy();
  });

  it("shows who's logged in in the sidebar and logs out", async () => {
    const st = installFakeApi();
    const { user } = renderWithToasts(<AuthGate><App /></AuthGate>);
    const box = (await screen.findByText("jo", { selector: ".sidebar-user a" })).closest("div")!;
    await user.click(within(box).getByText("Log out"));
    expect(await screen.findByRole("button", { name: "Log in" })).toBeTruthy();
    expect(st.calls.some((c) => c.path === "/api/auth/logout")).toBe(true);
  });
});

describe("People", () => {
  it("changes your password", async () => {
    installFakeApi();
    const { user } = renderWithToasts(<AuthGate><People /></AuthGate>);
    await user.type(await screen.findByLabelText("Current password"), "wrong one");
    await user.type(screen.getByLabelText("New password"), "a new long one");
    await user.click(screen.getByText("Change password"));
    expect(await screen.findByText("Couldn't change the password")).toBeTruthy();
    await user.clear(screen.getByLabelText("Current password"));
    await user.type(screen.getByLabelText("Current password"), "correct horse battery");
    await user.click(screen.getByText("Change password"));
    expect(await screen.findByText("Password changed")).toBeTruthy();
    expect((screen.getByLabelText("Current password") as HTMLInputElement).value).toBe("");
  });

  it("lets the owner invite, promote, switch off and remove people", async () => {
    const st = installFakeApi({ users: [owner, { id: "u2", username: "ann", role: "admin", createdAt: "2026-11-02T00:00:00.000Z" }, { id: "u3", username: "bob", role: "member", createdAt: "2026-11-03T00:00:00.000Z", disabled: true }] });
    const { user } = renderWithToasts(<AuthGate><People /></AuthGate>);
    const row = async (name: string) => (await screen.findByText(name, { selector: ".target-name" })).closest("li")!;
    expect(within(await row("jo")).getByText("you")).toBeTruthy();
    expect(within(await row("jo")).queryByText("Remove")).toBeNull();
    expect(within(await row("bob")).getByText("switched off")).toBeTruthy();

    await user.selectOptions(screen.getByLabelText("Role"), "admin");
    await user.click(screen.getByText("Make an invite"));
    expect(await screen.findByText(/\?invite=abc123/)).toBeTruthy();
    expect(st.calls.find((c) => c.path === "/api/auth/invites")!.body).toEqual({ role: "admin" });
    await user.click(screen.getByText("Copy link"));
    expect(await screen.findByText("Link copied")).toBeTruthy();
    expect(await navigator.clipboard.readText()).toMatch(/\?invite=abc123$/);

    await user.click(within(await row("ann")).getByText("Make member"));
    expect(await screen.findByText("Now a member")).toBeTruthy();
    await user.click(within(await row("bob")).getByText("Make admin"));
    await waitFor(() => expect(st.users.find((u) => u.id === "u3")!.role).toBe("admin"));
    await user.click(within(await row("bob")).getByText("Switch on"));
    expect(await screen.findByText("Switched on")).toBeTruthy();
    await user.click(within(await row("bob")).getByText("Switch off"));
    expect(await screen.findByText("Switched off")).toBeTruthy();
    await user.click(within(await row("bob")).getByLabelText("Remove bob"));
    await user.click(screen.getByText("Remove bob"));
    await waitFor(() => expect(st.users.map((u) => u.username)).toEqual(["jo", "ann"]));
    st.fail["PUT /api/auth/users/u2"] = { status: 400, body: JSON.stringify({ error: "nope" }) };
    await user.click(within(await row("ann")).getByText("Make admin"));
    expect(await screen.findByText("Couldn't change it")).toBeTruthy();
    st.fail["POST /api/auth/invites"] = { status: 403, body: JSON.stringify({ error: "no" }) };
    await user.click(screen.getByText("Make an invite"));
    expect(await screen.findByText("Couldn't make an invite")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Log out" }));
    expect(await screen.findByRole("button", { name: "Log in" })).toBeTruthy();
  });

  it("an admin manages members only and can't invite admins; a member sees only their password", async () => {
    const ann = { id: "u2", username: "ann", role: "admin" as const, createdAt: "2026-11-02T00:00:00.000Z" };
    installFakeApi({ me: { setup: false, user: ann }, users: [owner, ann, { id: "u4", username: "cy", role: "admin", createdAt: "x" }, { id: "u3", username: "bob", role: "member", createdAt: "x" }] });
    const { unmount } = renderWithToasts(<AuthGate><People /></AuthGate>);
    const row = async (name: string) => (await screen.findByText(name, { selector: ".target-name" })).closest("li")!;
    expect(within(await row("bob")).getByText("Switch off")).toBeTruthy();
    expect(within(await row("bob")).queryByText("Make admin")).toBeNull();
    expect(within(await row("cy")).queryByText("Switch off")).toBeNull();
    expect(screen.queryByLabelText("Role")).toBeNull();
    unmount();
    installFakeApi({ me: { setup: false, user: { id: "u3", username: "bob", role: "member", createdAt: "x" } } });
    renderWithToasts(<AuthGate><People /></AuthGate>);
    expect(await screen.findByText(/The owner and admins manage who can log in/)).toBeTruthy();
    expect(screen.queryByText("Invite someone")).toBeNull();
  });

  it("says Meshora is open when there are no accounts", () => {
    installFakeApi();
    renderWithToasts(<People />);
    expect(screen.getByText(/No accounts yet/)).toBeTruthy();
  });
});

describe("names in #team", () => {
  it("shows You for your messages, the username for others', and who answered an approval", async () => {
    vi.stubGlobal("EventSource", undefined);
    installFakeApi({
      chat: [
        { id: "1", at: "2026-11-30T10:00:00.000Z", from: "you", author: "jo", kind: "text", text: "mine" },
        { id: "2", at: "2026-11-30T10:01:00.000Z", from: "you", author: "ann", kind: "text", text: "hers" },
        { id: "3", at: "2026-11-30T10:02:00.000Z", from: "dev", kind: "approval", tool: "Bash", status: "allowed", decidedBy: "ann", text: "" },
        { id: "4", at: "2026-11-30T10:03:00.000Z", from: "dev", kind: "approval", tool: "Edit", status: "denied", decidedBy: "jo", text: "" },
      ],
    });
    renderWithToasts(<AuthGate><Team /></AuthGate>);
    const who = (text: string) => screen.getByText(text).closest("li")!.querySelector(".msg-who")!.textContent;
    await screen.findByText("hers");
    expect(who("mine")).toBe("You");
    expect(who("hers")).toBe("ann");
    expect(screen.getByText("· answered by ann")).toBeTruthy();
    expect(screen.getByText("· answered by you")).toBeTruthy();
    vi.unstubAllGlobals();
  });
});
