import { describe, it, expect, vi } from "vitest";
import { screen, waitFor } from "@testing-library/react";
import { Xray } from "./Xray.tsx";
import { installFakeApi } from "../test/fakeApi.ts";
import { renderWithToasts } from "../test/render.tsx";

const figures = () => [...document.querySelectorAll(".xray-card .figures > div")].map((d) => d.textContent);
const row = (name: string) => screen.getByText(name, { selector: ".mono" }).closest("tr")!;
const item = (text: string) => screen.getByText(text).closest("li")!;

describe("X-ray", () => {
  it("shows what the editors have, what was used, the keys at risk and each editor", async () => {
    installFakeApi();
    renderWithToasts(<Xray />);
    expect(screen.getByText("Reading editors and sessions…")).toBeTruthy();
    expect(await screen.findByText(/from 1,234 Claude Code sessions in the last 30 days/)).toBeTruthy();
    expect(figures()).toEqual([
      "3 serversin 2 editors",
      "1 of 3used in the last 30 days",
      "?tokens in every conversation: not measured yet",
      "4 keysat risk",
    ]);

    // a used hub server links to its page; an unused one from an editor is marked as such
    expect(row("fetch").textContent).toBe("fetchClaude Code, Cursor1,40022026-11-27");
    expect(row("fetch").querySelector("a")!.getAttribute("href")).toBe("#/server/fetch");
    expect(row("Theirs").textContent).toBe("Theirsnot in the hubCursornot used");
    expect(row("Theirs").className).toBe("unused");
    expect(row("Theirs").querySelector("a")).toBeNull();
    expect(screen.getByText(/An editor that already has it keeps it/)).toBeTruthy();

    expect(item("~/work/repo/.mcp.json").textContent).toContain("Git tracks this file, so the keys travel with the repo.");
    expect(item("~/work/repo/.mcp.json").textContent).toContain("a: env.A_TOKEN, a: env.B_TOKEN");
    expect(item("~/work/repo/.mcp.json").querySelector("button")!.textContent).toBe(" Move keys to .env");
    expect(item("~/hub/mcp-hub.json").textContent).toContain("keys belong in .env");

    expect(screen.getByText("Claude Code", { selector: "li div" }).closest("li")!.textContent).toBe("Claude Code ~/.claude.json1 server. Nothing for a sync to change.");
    const cursor = screen.getByText("Cursor", { selector: "li div" }).closest("li")!;
    expect(cursor.textContent).toContain("3 servers. A sync would still change 2. 1 not managed by the hub.");
    expect(cursor.querySelector("a")!.getAttribute("href")).toBe("#/diff");
  });

  it("measures what each server's tools take when asked", async () => {
    let release = () => {};
    const st = installFakeApi({ delay: { "POST /api/xray/cost": new Promise<void>((r) => { release = r; }) } });
    const { user } = renderWithToasts(<Xray />);
    await user.click(await screen.findByText("Measure cost"));
    expect(screen.getByText("Starting each server to read its tools…")).toBeTruthy();
    release();
    expect(await screen.findByText("Measure again")).toBeTruthy();
    expect(figures()[2]).toBe("~31,700tokens in every conversation, ~30,500 for servers not used");
    expect(row("fetch").textContent).toMatch(/~1,200$/);
    expect(screen.getByTitle("40 tools").textContent).toBe("~30,500");
    expect(screen.getByTitle("Timeout").textContent).toBe("not measured");
    expect(st.calls.filter((c) => c.path === "/api/xray/cost")).toHaveLength(1);
  });

  it("says so when measuring fails", async () => {
    installFakeApi({ fail: { "POST /api/xray/cost": { status: 500, body: '{"error":"spawn failed"}' } } });
    const { user } = renderWithToasts(<Xray />);
    await user.click(await screen.findByText("Measure cost"));
    expect(await screen.findByText("Couldn't measure")).toBeTruthy();
    expect(screen.getByText("spawn failed")).toBeTruthy();
    expect((screen.getByText("Measure cost") as HTMLButtonElement).disabled).toBe(false);
  });

  it("fixes what the hub can fix safely, then reads the machine again", async () => {
    const st = installFakeApi();
    const { user } = renderWithToasts(<Xray />);
    await user.click(await screen.findByText("Close to other users"));
    expect(await screen.findByText("~/.cursor/mcp.json can now be read only by you.")).toBeTruthy();
    await waitFor(() => expect(screen.queryByText("Close to other users")).toBeNull());
    expect(st.calls).toContainEqual({ method: "POST", path: "/api/xray/secure-file", body: { editor: "cursor" } });

    await user.click(screen.getByText("Move to .env"));
    expect(await screen.findByText("Moved to .env: GH_GITHUB_TOKEN")).toBeTruthy();
    await waitFor(() => expect(screen.queryByText("Move to .env")).toBeNull());
    expect(figures()[3]).toBe("2 keysat risk"); // the project file is left for you
    expect(st.calls.filter((c) => c.path === "/api/xray")).toHaveLength(3);
  });

  it("moves a project file's keys to its .env, and says to replace keys git already has", async () => {
    const st = installFakeApi();
    const { user } = renderWithToasts(<Xray />);
    await user.click(await screen.findByText("Move keys to .env"));
    expect(await screen.findByText(/^Moved A_A_TOKEN, A_B_TOKEN to ~\/work\/repo\/\.env\. Claude Code fills \$\{VAR\}.*Git still has the old values in its history/)).toBeTruthy();
    await waitFor(() => expect(screen.queryByText("Move keys to .env")).toBeNull());
    expect(st.calls).toContainEqual({ method: "POST", path: "/api/xray/move-project-keys", body: { path: "~/work/repo/.mcp.json" } });
  });

  it("says nothing about history for a file git doesn't track", async () => {
    const st = installFakeApi();
    st.xray = { ...st.xray, risks: [{ kind: "project-file", path: "~/p/.mcp.json", keys: ["a: env.T"], tracked: false }] };
    const handler = (fetch as unknown as { getMockImplementation: () => (i: RequestInfo, init?: RequestInit) => Promise<Response> }).getMockImplementation();
    (fetch as unknown as { mockImplementation: (f: unknown) => void }).mockImplementation(async (input: RequestInfo, init?: RequestInit) =>
      String(input) === "/api/xray/move-project-keys"
        ? new Response(JSON.stringify({ moved: ["A_T"], envPath: "~/p/.env", tracked: false, note: "Note." }), { headers: { "Content-Type": "application/json" } })
        : handler(input, init));
    const { user } = renderWithToasts(<Xray />);
    await user.click(await screen.findByText("Move keys to .env"));
    expect(await screen.findByText("Moved A_T to ~/p/.env. Note.")).toBeTruthy();
  });

  it("keeps the finding when a fix fails", async () => {
    installFakeApi({ fail: { "POST /api/xray/secure-file": { status: 400, body: '{"error":"That editor has no config file here"}' } } });
    const { user } = renderWithToasts(<Xray />);
    await user.click(await screen.findByText("Close to other users"));
    expect(await screen.findByText("Couldn't fix it")).toBeTruthy();
    expect(screen.getByText("That editor has no config file here")).toBeTruthy();
    expect((screen.getByText("Close to other users") as HTMLButtonElement).disabled).toBe(false);
  });

  it("copies the numbers as one line, and saves the card as a picture", async () => {
    installFakeApi();
    const { user } = renderWithToasts(<Xray />);
    await user.click(await screen.findByText("Copy as text"));
    expect(await navigator.clipboard.readText()).toBe("My MCP setup: 3 servers in 2 editors, 1 used in the last 30 days. Measured with MCP Hub.");
    expect(await screen.findByText("Numbers only: no server names, paths or keys.")).toBeTruthy();

    // jsdom can't draw: without a canvas the download fails, and the page says so instead of doing nothing
    vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: vi.fn(() => "blob:card"), revokeObjectURL: vi.fn() }));
    vi.stubGlobal("Image", class { onerror?: () => void; set src(_u: string) { queueMicrotask(() => this.onerror!()); } });
    await user.click(screen.getByText("Download card"));
    expect(await screen.findByText("Couldn't save the card")).toBeTruthy();
    expect(URL.createObjectURL).toHaveBeenCalledOnce();
  });

  it("copes with a clean machine, an unreadable editor file and servers that are all used", async () => {
    const st = installFakeApi();
    st.xray = {
      ...st.xray,
      servers: [st.xray.servers[0]],
      risks: [{ kind: "project-file", path: "~/work/plain/.mcp.json", keys: ["b: env.B_TOKEN"], tracked: false }],
      editors: [{ name: "claude-code", label: "Claude Code", path: "~/.claude.json", servers: 0, pending: 0, unmanaged: 0, error: "~/.claude.json isn't valid JSON, so it wasn't changed" }],
    };
    const { unmount } = renderWithToasts(<Xray />);
    expect(await screen.findByText("~/.claude.json isn't valid JSON, so it wasn't changed")).toBeTruthy();
    expect(item("~/work/plain/.mcp.json").textContent).toContain("easy to commit by accident");
    expect(screen.queryByText(/An editor that already has it keeps it/)).toBeNull(); // nothing unused
    unmount();

    st.xray = { ...st.xray, risks: [] };
    renderWithToasts(<Xray />);
    expect(await screen.findByText("No literal keys found where they could leak.")).toBeTruthy();
    expect(figures()[3]).toBe("0 keysat risk");
  });

  it("points to Find servers when no editor has any server", async () => {
    const st = installFakeApi();
    st.xray = { days: 30, sessions: 0, servers: [], editors: [], risks: [] };
    renderWithToasts(<Xray />);
    expect(await screen.findByText("No MCP servers in any editor on this Mac")).toBeTruthy();
    expect(screen.getByText("Find servers").getAttribute("href")).toBe("#/discover");
  });
});
