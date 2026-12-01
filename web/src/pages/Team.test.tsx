import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { Team, dayLabel, mentionAt } from "./Team.tsx";
import { installFakeApi } from "../test/fakeApi.ts";
import { renderWithToasts } from "../test/render.tsx";
import type { Agent, Chat, ChatMessage, KnowledgeDoc } from "../api.ts";

/** A stand-in for the browser's EventSource: tests push messages through `emit`. */
class FakeStream {
  static last: FakeStream | null = null;
  onmessage: ((e: { data: string }) => void) | null = null;
  listeners: Record<string, (e?: { data: string }) => void> = {};
  closed = false;
  addEventListener(type: string, fn: (e?: { data: string }) => void) { this.listeners[type] = fn; }
  /** Messages were removed: in one chat when it's named, as the server does, or without saying where. */
  reset(chat?: string) { act(() => this.listeners.reset?.(chat ? { data: JSON.stringify({ chat }) } : undefined)); }
  /** The list of chats changed. */
  chats() { act(() => { this.listeners.chats?.(); }); }
  constructor(public url: string) { FakeStream.last = this; }
  close() { this.closed = true; }
  emit(m: ChatMessage) { act(() => this.onmessage?.({ data: JSON.stringify(m) })); }
}

const agent = (o: Partial<Agent> & { id: string }): Agent => ({
  name: o.id[0].toUpperCase() + o.id.slice(1), instructions: "", servers: [], cwd: "/w", allowedTools: [], canDelegate: false, ...o,
});
const msg = (o: Partial<ChatMessage> & { id: string }): ChatMessage => ({ at: "2026-11-30T12:00:00.000Z", from: "you", kind: "text", text: "", ...o });
const chat = (o: Partial<Chat> & { id: string }): Chat => ({ name: o.id, running: 0, waiting: 0, ...o });
const doc = (o: Partial<KnowledgeDoc> & { id: string; name: string }): KnowledgeDoc => ({ size: 2048, at: "2026-12-01T10:00:00.000Z", usedBy: [], ...o });
const tab = (id: string) => screen.getByRole("tab", { name: new RegExp(`^#${id}`) });
const sent = (st: ReturnType<typeof installFakeApi>) => st.calls.filter((c) => c.path === "/api/chat" && c.method === "POST").map((c) => c.body);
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
    expect(st.calls.find((c) => c.path === "/api/chat" && c.method === "POST")!.body).toEqual({ text: "@ana hi @bo ", chat: "team" });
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
    // the rest of the page is there; only the thread still waits
    expect(await screen.findByText("Loading…")).toBeTruthy();
    expect(screen.queryByText("Nothing here yet.")).toBeNull();
    await user.type(screen.getByLabelText("Message"), "hello{Enter}");
    expect(await screen.findByText("Couldn't send")).toBeTruthy();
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

  it("starts another chat next to #team and keeps each one's messages apart", async () => {
    const st = installFakeApi({ agents: [agent({ id: "ana" })], chat: [msg({ id: "1", text: "in team" })] });
    const { user } = renderWithToasts(<Team />);
    await screen.findByText("in team");
    expect(tab("team").getAttribute("aria-selected")).toBe("true");

    // changing your mind leaves everything as it was
    await user.click(screen.getByRole("button", { name: "New chat" }));
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByLabelText("Name of the new chat")).toBeNull();
    expect(screen.getAllByRole("tab")).toHaveLength(1);

    await user.click(screen.getByRole("button", { name: "New chat" }));
    await user.type(screen.getByLabelText("Name of the new chat"), "Research{Enter}");
    expect(await screen.findByText("#research starts empty. Agents remember each chat on its own.")).toBeTruthy();
    await waitFor(() => expect(tab("research").getAttribute("aria-selected")).toBe("true"));
    expect(await screen.findByText("Nothing here yet.")).toBeTruthy();
    expect(screen.queryByText("in team")).toBeNull();
    expect(screen.getByRole("region", { name: "#research" })).toBeTruthy();

    const box = screen.getByLabelText("Message") as HTMLTextAreaElement;
    expect(box.placeholder).toContain("Message #research");
    await user.type(box, "@ana dig{Enter}");
    expect(sent(st).at(-1)).toEqual({ text: "@ana dig", chat: "research" });
    // The stream carries every chat: only this one's messages show here
    FakeStream.last!.emit(msg({ id: "9", chat: "research", from: "ana", text: "found it" }));
    FakeStream.last!.emit(msg({ id: "10", text: "team only" }));
    expect(screen.getByText("found it")).toBeTruthy();
    expect(screen.queryByText("team only")).toBeNull();

    await user.click(tab("team"));
    expect(await screen.findByText("in team")).toBeTruthy();
    expect(screen.queryByText("found it")).toBeNull();

    // a name that's taken is refused, and the form stays for another try
    await user.click(screen.getByRole("button", { name: "New chat" }));
    await user.type(screen.getByLabelText("Name of the new chat"), "research{Enter}");
    expect(await screen.findByText("There's already a chat called #research")).toBeTruthy();
    expect(screen.getByLabelText("Name of the new chat")).toBeTruthy();
  });

  it("shows on a chat's tab that something runs or waits there, and follows chats made or deleted elsewhere", async () => {
    const st = installFakeApi({ chats: [chat({ id: "team" }), chat({ id: "research", name: "Research", running: 1 })] });
    const { user } = renderWithToasts(<Team />);
    expect(within(await screen.findByRole("tab", { name: /^#research/ })).getByLabelText("working")).toBeTruthy();

    // a request arrives in the other chat: its tab now asks for you
    st.chats[1] = { ...st.chats[1], waiting: 2 };
    FakeStream.last!.emit(msg({ id: "a1", chat: "research", kind: "approval", status: "pending", from: "ana", tool: "Bash" }));
    expect(await within(tab("research")).findByLabelText("2 waiting for you")).toBeTruthy();
    expect(screen.queryByText("Wants to use")).toBeNull(); // the card itself is in #research

    await user.click(tab("research"));
    await waitFor(() => expect(tab("research").getAttribute("aria-selected")).toBe("true"));
    // deleted in another window while you look at it: back to #team
    st.chats = [st.chats[0]];
    FakeStream.last!.chats();
    await waitFor(() => expect(screen.queryByRole("tab", { name: /^#research/ })).toBeNull());
    expect(tab("team").getAttribute("aria-selected")).toBe("true");
  });

  it("clears a chat after you confirm, and deletes one you made, never #team", async () => {
    const st = installFakeApi({
      agents: [agent({ id: "ana", sessionId: "s" })],
      chats: [chat({ id: "team" }), chat({ id: "research" })],
      chat: [msg({ id: "1", text: "old talk" }), msg({ id: "2", chat: "research", text: "research talk" })],
    });
    const { user } = renderWithToasts(<Team />);
    await screen.findByText("old talk");
    expect(screen.queryByRole("button", { name: "Delete #team" })).toBeNull();

    await user.click(screen.getByRole("button", { name: "Clear #team" }));
    await user.click(screen.getByText("Clear #team and its memories"));
    expect(await screen.findByText("Agents start #team without memory of it.")).toBeTruthy();
    expect(st.chat.map((m) => m.id)).toEqual(["2"]);
    expect(st.agents[0].sessionId).toBeUndefined();
    // the server says which chat was emptied: another chat's reset doesn't touch this thread
    const reads = () => st.calls.filter((c) => c.method === "GET" && c.path === "/api/chat").length;
    const before = reads();
    FakeStream.last!.reset("research");
    expect(reads()).toBe(before);
    FakeStream.last!.reset("team");
    await waitFor(() => expect(screen.queryByText("old talk")).toBeNull());

    st.fail["POST /api/chat/clear"] = { status: 500, body: "nope" };
    await user.click(screen.getByRole("button", { name: "Clear #team" }));
    await user.click(screen.getByText("Clear #team and its memories"));
    expect(await screen.findByText("Couldn't clear the chat")).toBeTruthy();

    await user.click(tab("research"));
    await screen.findByText("research talk");
    await user.click(screen.getByRole("button", { name: "Delete #research" }));
    await user.click(screen.getByText("Delete #research"));
    expect(await screen.findByText("Chat deleted")).toBeTruthy();
    await waitFor(() => expect(tab("team").getAttribute("aria-selected")).toBe("true"));
    expect(st.chats.map((c) => c.id)).toEqual(["team"]);
    expect(st.chat).toEqual([]);
  });

  it("attaches files to a message: picked or pasted, shown before sending, and linked afterwards", async () => {
    const st = installFakeApi({ agents: [agent({ id: "ana" })] });
    const { user } = renderWithToasts(<Team />);
    const box = await screen.findByLabelText("Message");
    const send = screen.getByText("Send") as HTMLButtonElement;
    await user.click(screen.getByRole("button", { name: "Attach" })); // opens the browser's file picker

    // while a file is on its way, nothing can be sent
    let arrived!: () => void;
    st.delay["POST /api/chat/files"] = new Promise<void>((r) => (arrived = r));
    await user.upload(screen.getByLabelText("Attach files"), [new File(["%PDF-1.7"], "Plan.pdf"), new File(["PK"], "Brief.docx")]);
    expect(await screen.findByText("Uploading…")).toBeTruthy();
    expect(send.disabled).toBe(true);
    await user.type(box, "{Enter}");
    expect(sent(st)).toHaveLength(0);
    arrived();
    delete st.delay["POST /api/chat/files"];
    const waiting = await screen.findByRole("list", { name: "Attached files" });
    await waitFor(() => expect(within(waiting).getAllByRole("listitem").map((li) => li.textContent)).toEqual(["Plan.pdf1 KB×", "Brief.docx1 KB×"]));
    expect(st.calls.filter((c) => c.path === "/api/chat/files").map((c) => c.query)).toEqual(["?name=Plan.pdf", "?name=Brief.docx"]);
    expect(send.disabled).toBe(false); // files alone are a message

    // a pasted screenshot is attached too; pasted text is just text
    fireEvent.paste(box, { clipboardData: { files: [new File(["x"], "image.png")] } });
    expect(await within(waiting).findByText("image.png")).toBeTruthy();
    fireEvent.paste(box, { clipboardData: { files: [] } });
    expect(st.attached).toHaveLength(3);

    await user.click(screen.getByRole("button", { name: "Remove Brief.docx" }));
    await user.type(box, "@ana read this{Enter}");
    expect(sent(st).at(-1)).toEqual({ text: "@ana read this", chat: "team", files: ["f1", "f3"] });
    await waitFor(() => expect(screen.queryByRole("list", { name: "Attached files" })).toBeNull());

    // the message that comes back links each file, as a download
    FakeStream.last!.emit(st.chat.at(-1)!);
    const link = screen.getByRole("link", { name: "Plan.pdf" });
    expect([link.getAttribute("href"), link.getAttribute("download")]).toEqual(["/api/chat/files/f1", "Plan.pdf"]);
    expect(screen.queryByRole("button", { name: "Remove Plan.pdf" })).toBeNull();
    // a message that is only files has no empty line of text
    FakeStream.last!.emit(msg({ id: "only", attachments: [{ id: "f9", name: "shot.png", size: 3 * 1024 * 1024 }] }));
    expect(card("shot.png").querySelector(".msg-text")).toBeNull();
    expect(within(card("shot.png")).getByText("3.0 MB")).toBeTruthy();

    st.fail["POST /api/chat/files"] = { status: 415, body: '{"error":".exe files can\'t be added here."}' };
    // (the browser's picker only offers the kinds that can be attached; the server checks again)
    fireEvent.change(screen.getByLabelText("Attach files"), { target: { files: [new File(["MZ"], "tool.exe")] } });
    expect(await screen.findByText("Couldn't attach tool.exe")).toBeTruthy();
    expect(document.querySelector(".composer .attachments")).toBeNull(); // nothing waits to be sent
  });

  it("ticks documents on a new agent and has Claude draft what it does from them", async () => {
    const st = installFakeApi({ knowledge: [doc({ id: "k1", name: "Handbook.pdf" }), doc({ id: "k2", name: "Tone.docx" })] });
    const { user } = renderWithToasts(<Team />);
    await user.click(await screen.findByText("New agent"));
    const draft = screen.getByRole("button", { name: /Write “What it does” from them/ }) as HTMLButtonElement;
    expect(draft.disabled).toBe(true); // nothing ticked yet
    await user.type(screen.getByPlaceholderText("Researcher"), "Support");
    await user.click(screen.getByRole("checkbox", { name: "Handbook.pdf" }));
    await user.click(screen.getByRole("checkbox", { name: "Tone.docx" }));
    await user.click(draft);
    expect(await screen.findByText("From 2 documents, for $0.03. Read it over before you save.")).toBeTruthy();
    const role = screen.getByPlaceholderText(/You research/) as HTMLTextAreaElement;
    expect(role.value).toBe("You work from 2 document(s).");
    expect(st.calls.find((c) => c.path === "/api/agents/draft")!.body).toEqual({ name: "Support", instructions: "", knowledge: ["k1", "k2"] });

    await user.click(screen.getByRole("checkbox", { name: "Tone.docx" }));
    await user.click(draft);
    expect(await screen.findByText("From 1 document, for $0.03. Read it over before you save.")).toBeTruthy();
    st.fail["POST /api/agents/draft"] = { status: 502, body: '{"error":"Claude isn\'t signed in"}' };
    await user.click(draft);
    expect(await screen.findByText("Couldn't write the draft")).toBeTruthy();
    expect(role.value).toBe("You work from 1 document(s)."); // the last draft stays

    await user.click(screen.getByText("Create agent"));
    expect(await screen.findByText("Agent created")).toBeTruthy();
    expect(st.calls.find((c) => c.path === "/api/agents" && c.method === "POST")!.body).toMatchObject({ name: "Support", knowledge: ["k1"] });
    expect(await screen.findByText("Reads: Handbook.pdf")).toBeTruthy();
  });

  it("edits an agent: what it does, its documents and its caps", async () => {
    const st = installFakeApi({
      agents: [agent({ id: "ana", instructions: "Helps", knowledge: ["k1"], servers: ["fetch"], canDelegate: true, ownBranch: false, budget: { taskUsd: 1 } }), agent({ id: "bo" })],
      knowledge: [doc({ id: "k1", name: "Handbook.pdf" }), doc({ id: "k2", name: "Tone.docx" })],
    });
    const { user } = renderWithToasts(<Team />);
    await user.click(await screen.findByRole("button", { name: "Edit @ana" }));
    const form = within(screen.getByRole("form", { name: "Change @ana" }));
    expect(screen.queryByText("New agent")).toBeNull();
    expect((form.getByPlaceholderText("Researcher") as HTMLInputElement).value).toBe("Ana");
    expect(form.getByText("@ana", { selector: "small .mono" })).toBeTruthy();
    expect((form.getByRole("checkbox", { name: "Handbook.pdf" }) as HTMLInputElement).checked).toBe(true);
    expect((form.getByRole("checkbox", { name: "Work on its own branch" }) as HTMLInputElement).checked).toBe(false);

    const role = form.getByPlaceholderText(/You research/);
    await user.clear(role);
    await user.type(role, "Answers customers");
    await user.click(form.getByRole("checkbox", { name: "Tone.docx" }));
    await user.click(form.getByText("Save changes"));
    expect(await screen.findByText("Agent saved")).toBeTruthy();
    expect(st.calls.find((c) => c.path === "/api/agents/ana" && c.method === "PUT")!.body).toEqual({
      name: "Ana", instructions: "Answers customers", cwd: "/w", servers: ["fetch"], canDelegate: true, ownBranch: false, knowledge: ["k1", "k2"], budget: { taskUsd: 1 },
    });
    await waitFor(() => expect(screen.queryByRole("form")).toBeNull());
    expect(await screen.findByText("Reads: Handbook.pdf, Tone.docx")).toBeTruthy();

    // no caps and no documents left: both are cleared, not kept
    await user.click(screen.getByRole("button", { name: "Edit @bo" }));
    await user.click(screen.getByText("Save changes"));
    await waitFor(() => expect(st.calls.find((c) => c.path === "/api/agents/bo" && c.method === "PUT")!.body).toMatchObject({ knowledge: [], budget: null }));

    await waitFor(() => expect(screen.queryByRole("form")).toBeNull());
    await user.click(screen.getByRole("button", { name: "Edit @ana" }));
    st.fail["PUT /api/agents/ana"] = { status: 500, body: "nope" };
    await user.click(screen.getByText("Save changes"));
    expect(await screen.findByText("Couldn't save the agent")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("form")).toBeNull();
    expect(screen.getByText("New agent")).toBeTruthy();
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
