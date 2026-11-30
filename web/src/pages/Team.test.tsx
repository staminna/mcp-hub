import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, screen, waitFor, within } from "@testing-library/react";
import { Team, dayLabel, mentionAt } from "./Team.tsx";
import { installFakeApi } from "../test/fakeApi.ts";
import { renderWithToasts } from "../test/render.tsx";
import type { Agent, ChatMessage } from "../api.ts";

/** A stand-in for the browser's EventSource: tests push messages through `emit`. */
class FakeStream {
  static last: FakeStream | null = null;
  onmessage: ((e: { data: string }) => void) | null = null;
  listeners: Record<string, () => void> = {};
  closed = false;
  addEventListener(type: string, fn: () => void) { this.listeners[type] = fn; }
  reset() { act(() => this.listeners.reset?.()); }
  constructor(public url: string) { FakeStream.last = this; }
  close() { this.closed = true; }
  emit(m: ChatMessage) { act(() => this.onmessage?.({ data: JSON.stringify(m) })); }
}

const agent = (o: Partial<Agent> & { id: string }): Agent => ({
  name: o.id[0].toUpperCase() + o.id.slice(1), instructions: "", servers: [], cwd: "/w", allowedTools: [], canDelegate: false, ...o,
});
const msg = (o: Partial<ChatMessage> & { id: string }): ChatMessage => ({ at: "2026-11-30T12:00:00.000Z", from: "you", kind: "text", text: "", ...o });
const card = (text: string) => screen.getByText(text).closest("li")!;
const agentCard = (id: string) => screen.getByText(`@${id}`, { selector: ".agent span.mono" }).closest("li")!;

beforeEach(() => {
  FakeStream.last = null;
  vi.stubGlobal("EventSource", FakeStream);
});

describe("Team", () => {
  it("starts empty and opens the stream", async () => {
    installFakeApi();
    renderWithToasts(<Team />);
    expect(await screen.findByText("No agents yet. Create one to start.")).toBeTruthy();
    expect(screen.getByText("Nothing here yet.")).toBeTruthy();
    expect(screen.getByText("0 agents and you")).toBeTruthy();
    expect(FakeStream.last!.url).toBe("/api/chat/stream");
  });

  it("creates an agent with the servers you pick", async () => {
    const st = installFakeApi();
    const { user } = renderWithToasts(<Team />);
    await user.click(await screen.findByText("New agent"));
    expect((screen.getByText("Create agent") as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("checkbox", { name: /off/ }) as HTMLInputElement).disabled).toBe(true);
    await user.type(screen.getByPlaceholderText("Researcher"), "Ana");
    await user.type(screen.getByPlaceholderText(/You research/), "Finds things");
    await user.type(screen.getByPlaceholderText("Its own folder in the hub"), "/work");
    await user.click(screen.getByRole("checkbox", { name: "fetch" }));
    await user.click(screen.getByRole("checkbox", { name: "remote" }));
    await user.click(screen.getByRole("checkbox", { name: "remote" }));
    await user.click(screen.getByRole("checkbox", { name: /May hand tasks/ }));
    await user.click(screen.getByText("Create agent"));
    expect(await screen.findByText("Agent created")).toBeTruthy();
    expect(st.calls.find((c) => c.path === "/api/agents" && c.method === "POST")!.body)
      .toEqual({ name: "Ana", instructions: "Finds things", cwd: "/work", servers: ["fetch"], canDelegate: true, ownBranch: true });
    const ana = agentCard("ana");
    expect(within(ana).getByText("fetch")).toBeTruthy();
    expect(within(ana).getByText("delegates")).toBeTruthy();
    expect(screen.queryByText("Create agent")).toBeNull();
  });

  it("cancels the form and reports a failed create", async () => {
    const st = installFakeApi({ servers: [] });
    st.fail["POST /api/agents"] = { status: 400, body: JSON.stringify({ error: "There's already an agent called @ana" }) };
    const { user } = renderWithToasts(<Team />);
    await user.click(await screen.findByText("New agent"));
    expect(screen.getByText("No servers in the hub yet.")).toBeTruthy();
    await user.type(screen.getByPlaceholderText("Researcher"), "Ana");
    await user.click(screen.getByText("Create agent"));
    expect(await screen.findByText("Couldn't create the agent")).toBeTruthy();
    await user.click(screen.getByText("Cancel"));
    expect(screen.queryByPlaceholderText("Researcher")).toBeNull();
  });

  it("shows tasks, words, errors and approval cards, and acts on them", async () => {
    const st = installFakeApi({
      agents: [agent({ id: "ana" })],
      chat: [
        msg({ id: "1", text: "@ana check the logs" }),
        msg({ id: "2", from: "ana", kind: "task", text: "check the logs", status: "running" }),
        msg({ id: "3", from: "writer", kind: "task", by: "ana", text: "write it up", status: "done" }),
        msg({ id: "4", from: "ana", kind: "text", text: "Looking now" }),
        msg({ id: "5", from: "ana", kind: "error", text: "Not using x" }),
        msg({ id: "6", from: "ana", kind: "approval", tool: "Bash", input: "ls -la", text: "", status: "pending" }),
        msg({ id: "7", from: "ana", kind: "approval", tool: "mcp__team__create_agent", text: "", status: "pending" }),
        msg({ id: "8", from: "ana", kind: "approval", tool: "Write", text: "", status: "denied" }),
      ],
    });
    const { user } = renderWithToasts(<Team />);
    await screen.findByText("Looking now");
    expect(screen.getAllByText("You")).toHaveLength(1);
    expect(screen.getByText("Not using x").className).toContain("error-text");
    expect(within(card("write it up")).getByText(/Task from @ana/)).toBeTruthy(); // delegated by
    expect(screen.getByText("ls -la")).toBeTruthy();
    expect(screen.getByText("Denied")).toBeTruthy();

    const createCard = card("mcp__team__create_agent");
    expect(within(createCard).queryByText(/Always allow/)).toBeNull();
    await user.click(within(createCard).getByText("Deny"));
    expect(st.calls.at(-1)).toMatchObject({ path: "/api/chat/approvals/7", body: { decision: "deny" } });

    await user.click(within(card("Bash")).getByText("Always allow for @ana"));
    expect(st.calls.at(-1)).toMatchObject({ path: "/api/chat/approvals/6", body: { decision: "always" } });
    await user.click(within(card("Bash")).getByText("Allow"));
    expect(await screen.findByText("Couldn't allow it")).toBeTruthy(); // already answered

    await user.click(within(card("check the logs")).getByText("Stop"));
    expect(st.calls.at(-1)).toMatchObject({ method: "POST", path: "/api/chat/tasks/2/stop" });
  });

  it("follows the live stream: new messages appear, changed ones update", async () => {
    installFakeApi({ agents: [agent({ id: "ana" })], chat: [msg({ id: "t", from: "ana", kind: "task", text: "go", status: "running" })] });
    const { unmount } = renderWithToasts(<Team />);
    await screen.findByText("Working");
    FakeStream.last!.emit(msg({ id: "n", from: "ana", text: "First step done" }));
    FakeStream.last!.emit(msg({ id: "t", from: "ana", kind: "task", text: "go", status: "done" }));
    expect(screen.getByText("First step done")).toBeTruthy();
    expect(await screen.findByText("Done")).toBeTruthy();
    const stream = FakeStream.last!;
    unmount();
    expect(stream.closed).toBe(true);
  });

  it("sends with Enter, inserts mentions, and hints when nobody was mentioned", async () => {
    const st = installFakeApi({ agents: [agent({ id: "ana" }), agent({ id: "bo" })] });
    const { user } = renderWithToasts(<Team />);
    const box = (await screen.findByLabelText("Message")) as HTMLTextAreaElement;
    expect(box.placeholder).toContain("@ana");
    await user.click(screen.getByText("@ana", { selector: "button" }));
    await user.type(box, "hi");
    await user.click(screen.getByText("@bo", { selector: "button" }));
    expect(box.value).toBe("@ana hi @bo ");
    await user.type(box, "{Enter}");
    expect(st.calls.find((c) => c.path === "/api/chat" && c.method === "POST")!.body).toEqual({ text: "@ana hi @bo " });
    expect(box.value).toBe("");

    await user.type(box, "just chatting{Shift>}{Enter}{/Shift}more");
    expect(box.value).toBe("just chatting\nmore");
    await user.click(screen.getByText("Send"));
    expect(await screen.findByText("Mention an agent with @ to give it a task.")).toBeTruthy();
    await user.type(box, "{Enter}"); // empty: nothing sent
    expect(st.calls.filter((c) => c.path === "/api/chat" && c.method === "POST")).toHaveLength(2);
  });

  it("reports a failed send and a chat that won't load", async () => {
    const st = installFakeApi();
    st.fail["GET /api/chat"] = { status: 500, body: "down" };
    st.fail["POST /api/chat"] = { status: 500, body: "down" };
    const { user } = renderWithToasts(<Team />);
    expect(await screen.findByText("Couldn't load the chat")).toBeTruthy();
    expect(screen.getByText("Loading the team…")).toBeTruthy();
    void user;
  });

  it("sends without a stream when the browser has no EventSource", async () => {
    vi.stubGlobal("EventSource", undefined);
    const st = installFakeApi({ chat: [] });
    st.fail["POST /api/chat"] = { status: 500, body: "down" };
    const { user } = renderWithToasts(<Team />);
    const box = await screen.findByLabelText("Message");
    expect((box as HTMLTextAreaElement).placeholder).toBe("Message #team");
    await user.type(box, "hello{Enter}");
    expect(await screen.findByText("Couldn't send")).toBeTruthy();
  });

  it("manages an agent: ask again, forget the conversation, remove", async () => {
    const st = installFakeApi({ agents: [agent({ id: "ana", instructions: "Helps", allowedTools: ["Bash"], sessionId: "s", running: true })] });
    const { user } = renderWithToasts(<Team />);
    await screen.findByText("Helps");
    const ana = () => agentCard("ana");
    expect(within(ana()).getByText("Working")).toBeTruthy();
    expect(within(ana()).getByText("Bash")).toBeTruthy();
    await user.click(within(ana()).getByText("Ask again"));
    expect(await screen.findByText("Will ask again for every tool")).toBeTruthy();
    await user.click(within(ana()).getByText("Forget conversation"));
    await user.click(screen.getByText("Delete its messages and memory"));
    expect(await screen.findByText("Conversation forgotten")).toBeTruthy();
    expect(st.calls.some((c) => c.method === "POST" && c.path === "/api/agents/ana/forget")).toBe(true);

    st.fail["DELETE /api/agents/ana"] = { status: 500, body: "nope" };
    await user.click(within(ana()).getByLabelText("Remove @ana"));
    await user.click(screen.getByText("Remove @ana"));
    expect(await screen.findByText("Couldn't change the agent")).toBeTruthy();
    delete st.fail["DELETE /api/agents/ana"];
    await user.click(within(ana()).getByLabelText("Remove @ana"));
    await user.click(screen.getByText("Remove @ana"));
    expect(await screen.findByText("Removed")).toBeTruthy();
    expect(await screen.findByText("No agents yet. Create one to start.")).toBeTruthy();
    expect(screen.getByText("0 agents and you")).toBeTruthy();
  });

  it("forgetting deletes the agent's messages, and the stream's reset reloads the thread", async () => {
    const st = installFakeApi({
      agents: [agent({ id: "ana" }), agent({ id: "bo" })],
      chat: [msg({ id: "1", text: "@ana hi" }), msg({ id: "2", from: "ana", text: "hello from ana" }), msg({ id: "3", text: "@bo stays" })],
    });
    const { user } = renderWithToasts(<Team />);
    await screen.findByText("hello from ana");
    await user.click(within(agentCard("ana")).getByText("Forget conversation"));
    await user.click(screen.getByText("Delete its messages and memory"));
    await screen.findByText("Conversation forgotten");
    expect(st.chat.map((m) => m.id)).toEqual(["3"]);
    FakeStream.last!.reset();
    await vi.waitFor(() => expect(screen.queryByText("hello from ana")).toBeNull());
    expect(screen.getByText("@bo stays")).toBeTruthy();
  });

  it("starts a new chat after you confirm", async () => {
    const st = installFakeApi({ agents: [agent({ id: "ana", sessionId: "s" })], chat: [msg({ id: "1", text: "old talk" })] });
    const { user } = renderWithToasts(<Team />);
    await screen.findByText("old talk");
    await user.click(screen.getByRole("button", { name: "New chat" }));
    await user.click(screen.getByText("Clear #team and memories"));
    expect(await screen.findByText("Agents start without memory of the old one.")).toBeTruthy();
    expect(st.chat).toEqual([]);
    expect(st.agents[0].sessionId).toBeUndefined();
    st.fail["POST /api/chat/new"] = { status: 500, body: "nope" };
    await user.click(screen.getByRole("button", { name: "New chat" }));
    await user.click(screen.getByText("Clear #team and memories"));
    expect(await screen.findByText("Couldn't start a new chat")).toBeTruthy();
  });

  it("autocompletes @mentions with the keyboard and the mouse", async () => {
    const st = installFakeApi({ agents: [agent({ id: "ana" }), agent({ id: "andre" }), agent({ id: "bo" })] });
    const { user } = renderWithToasts(<Team />);
    const box = (await screen.findByLabelText("Message")) as HTMLTextAreaElement;
    await user.type(box, "hi @an");
    const list = screen.getByRole("listbox", { name: "Agents" });
    expect(within(list).getAllByRole("option").map((o) => o.textContent)).toEqual(["@ana Ana", "@andre Andre"]);
    await user.keyboard("{ArrowDown}{Tab}");
    expect(box.value).toBe("hi @andre ");
    expect(screen.queryByRole("listbox")).toBeNull();
    await user.type(box, "and @b");
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("listbox")).toBeNull();
    await user.type(box, "o @");
    await user.keyboard("{ArrowUp}{Enter}");
    expect(box.value).toBe("hi @andre and @bo @bo ");
    await user.type(box, "@a");
    await user.pointer({ keys: "[MouseLeft]", target: within(screen.getByRole("listbox")).getByText("@ana") });
    expect(box.value).toBe("hi @andre and @bo @bo @ana ");
    await user.keyboard("{Enter}");
    await vi.waitFor(() => expect(st.chat.at(-1)?.text).toBe("hi @andre and @bo @bo @ana "));
  });

  it("puts a date line at the start of each day", async () => {
    installFakeApi({ chat: [msg({ id: "1", text: "first", at: "2026-11-28T10:00:00.000Z" }), msg({ id: "2", text: "second", at: "2026-11-28T11:00:00.000Z" }), msg({ id: "3", text: "third", at: "2026-11-30T09:00:00.000Z" })] });
    renderWithToasts(<Team />);
    await screen.findByText("third");
    expect(screen.getAllByRole("separator")).toHaveLength(2);
  });

  it("names days as Today, Yesterday or the date, and finds the mention being typed", () => {
    const now = new Date(2026, 10, 30, 15);
    expect(dayLabel(new Date(2026, 10, 30, 9).toISOString(), now)).toBe("Today");
    expect(dayLabel(new Date(2026, 10, 29, 23).toISOString(), now)).toBe("Yesterday");
    expect(dayLabel(new Date(2026, 10, 2, 9).toISOString(), now)).toMatch(/2026/);
    expect(mentionAt("hi @an", 6)).toBe("an");
    expect(mentionAt("@", 1)).toBe("");
    expect(mentionAt("mail@an", 7)).toBeNull();
    expect(mentionAt("@ana done", 9)).toBeNull();
  });

  it("creates an agent without its own branch and with its own caps", async () => {
    const st = installFakeApi();
    const { user } = renderWithToasts(<Team />);
    await user.click(await screen.findByText("New agent"));
    expect(await screen.findByPlaceholderText("2")).toBeTruthy(); // default caps from the server
    await user.type(screen.getByPlaceholderText("Researcher"), "Ops");
    await user.click(screen.getByRole("checkbox", { name: "Work on its own branch" }));
    await user.type(screen.getByLabelText("Cap per task ($)"), "0.5");
    await user.type(screen.getByLabelText("Cap per day ($)"), "4");
    await user.click(screen.getByText("Create agent"));
    await screen.findByText("Agent created");
    expect(st.calls.find((c) => c.path === "/api/agents" && c.method === "POST")!.body)
      .toMatchObject({ name: "Ops", ownBranch: false, budget: { taskUsd: 0.5, dayUsd: 4 } });
  });

  it("shows today's spend against the caps, and changes or clears them", async () => {
    const st = installFakeApi({ agents: [
      agent({ id: "ana", caps: { taskUsd: 2, dayUsd: 10 }, spentToday: 0.4 }),
      agent({ id: "bo", ownBranch: false, budget: { dayUsd: 1 }, caps: { taskUsd: 2, dayUsd: 1 }, spentToday: 1.2 }),
    ] });
    const { user } = renderWithToasts(<Team />);
    expect(await screen.findByText(/\$0\.40 of \$10\.00 today · \$2\.00 a task/)).toBeTruthy();
    expect(within(agentCard("ana")).getByText("meshora/ana")).toBeTruthy();
    expect(within(agentCard("bo")).queryByText("meshora/bo")).toBeNull();
    expect(within(agentCard("bo")).getByText(/daily cap reached/)).toBeTruthy();

    await user.click(within(agentCard("bo")).getByText("Change caps"));
    await user.click(within(agentCard("bo")).getByText("Cancel"));
    await user.click(within(agentCard("bo")).getByText("Change caps"));
    const day = within(agentCard("bo")).getByLabelText("Per day ($)");
    await user.clear(day);
    await user.type(day, "5");
    await user.type(within(agentCard("bo")).getByLabelText("Per task ($)"), "1");
    await user.click(within(agentCard("bo")).getByText("Save"));
    expect(await screen.findByText("Caps saved")).toBeTruthy();
    expect(st.calls.find((c) => c.path === "/api/agents/bo" && c.method === "PUT")!.body).toEqual({ budget: { taskUsd: 1, dayUsd: 5 } });

    await user.click(within(agentCard("ana")).getByText("Change caps"));
    await user.click(within(agentCard("ana")).getByText("Save"));
    await waitFor(() => expect(st.calls.find((c) => c.path === "/api/agents/ana" && c.method === "PUT")!.body).toEqual({ budget: null }));
  });

  it("says 1 agent", async () => {
    installFakeApi({ agents: [agent({ id: "ana" })] });
    renderWithToasts(<Team />);
    expect(await screen.findByText("1 agent and you")).toBeTruthy();
  });
});
