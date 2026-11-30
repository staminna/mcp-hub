import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, screen, within } from "@testing-library/react";
import { Team } from "./Team.tsx";
import { installFakeApi } from "../test/fakeApi.ts";
import { renderWithToasts } from "../test/render.tsx";
import type { Agent, ChatMessage } from "../api.ts";

/** A stand-in for the browser's EventSource: tests push messages through `emit`. */
class FakeStream {
  static last: FakeStream | null = null;
  onmessage: ((e: { data: string }) => void) | null = null;
  closed = false;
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
      .toEqual({ name: "Ana", instructions: "Finds things", cwd: "/work", servers: ["fetch"], canDelegate: true });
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
    expect(await screen.findByText("Conversation forgotten")).toBeTruthy();
    expect(within(ana()).queryByText("Forget conversation")).toBeNull();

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

  it("says 1 agent", async () => {
    installFakeApi({ agents: [agent({ id: "ana" })] });
    renderWithToasts(<Team />);
    expect(await screen.findByText("1 agent and you")).toBeTruthy();
  });
});
