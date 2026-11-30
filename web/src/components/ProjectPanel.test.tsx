import { describe, it, expect } from "vitest";
import { screen, within } from "@testing-library/react";
import { ProjectPanel, ago, tokens, usd } from "./ProjectPanel.tsx";
import { installFakeApi } from "../test/fakeApi.ts";
import { renderWithToasts } from "../test/render.tsx";
import type { Agent, ChatMessage, Project, PullRequest } from "../api.ts";

const agent = (o: Partial<Agent> & { id: string }): Agent => ({ name: o.id, instructions: "", servers: [], cwd: "/w/app", allowedTools: [], canDelegate: false, ...o });
const msg = (o: Partial<ChatMessage> & { id: string }): ChatMessage => ({ at: "2026-11-30T12:00:00.000Z", from: "ana", kind: "text", text: "", ...o });
const app: Project = {
  path: "/w/app", shortPath: "~/w/app", name: "app", agents: ["ana", "bo"], hub: false,
  git: { branch: "feat/x", branches: ["feat/x", "main"], changes: 2, upstream: "origin/feat/x", ahead: 1, behind: 3, repo: "acme/app",
    lastCommit: { hash: "abc1234", subject: "Add search", when: new Date(Date.now() - 5 * 60_000).toISOString() } },
};
const hub: Project = { path: "/hub", shortPath: "/hub", name: "hub", agents: [], hub: true, git: null };
const pull: PullRequest = { number: 4, title: "Search page", body: "", state: "open", author: "bo", labels: [], comments: 0, createdAt: "", updatedAt: "", url: "", draft: false, merged: false, head: "feat/x", base: "main" };

describe("ProjectPanel", () => {
  it("shows the repo, what's in progress, tokens and status of the project the agents work in", async () => {
    installFakeApi({ pulls: [pull], issues: [{ ...pull, number: 5, title: "Bug" }] });
    const agents = [
      agent({ id: "ana", sessionId: "s", running: true, usage: { tasks: 3, inputTokens: 150_000, outputTokens: 2_400, costUsd: 0.4321, context: 23_800 } }),
      agent({ id: "bo", usage: { tasks: 1, inputTokens: 500, outputTokens: 20, costUsd: 0.004, context: 0 } }),
    ];
    const messages = [
      msg({ id: "1", kind: "task", status: "running", text: "build the search page" }),
      msg({ id: "2", kind: "approval", status: "pending", from: "bo" }),
      msg({ id: "3", kind: "task", status: "done", text: "old one" }),
    ];
    renderWithToasts(<ProjectPanel projects={[hub, app]} agents={agents} messages={messages} github={{ connected: true, login: "octo" }} />);
    expect((screen.getByLabelText("Project") as HTMLSelectElement).value).toBe("/w/app");
    expect(screen.getByText("~/w/app")).toBeTruthy();
    expect(screen.getByText("2 changed files")).toBeTruthy();
    expect(screen.getByText("· 1 to push")).toBeTruthy();
    expect(screen.getByText("· 3 to pull")).toBeTruthy();
    expect(screen.getByText("· 5 minutes ago")).toBeTruthy();
    expect(within(screen.getByLabelText("Branches")).getAllByText(/feat\/x|main/)).toHaveLength(2);
    expect(screen.getByText("build the search page")).toBeTruthy();
    expect(screen.queryByText("old one")).toBeNull();
    expect(screen.getByText("1 request waits for your Allow.")).toBeTruthy();
    expect(await screen.findByText("1 open pull request")).toBeTruthy();
    expect(screen.getByText("1 open issue")).toBeTruthy();
    expect(screen.getByText("Search page")).toBeTruthy();
    const table = screen.getByRole("table");
    expect(within(table).getByText("24k")).toBeTruthy();
    expect(within(table).getByText("152k")).toBeTruthy();
    expect(within(table).getByText("$0.43")).toBeTruthy();
    expect(within(table).getByText("<$0.01")).toBeTruthy();
    expect(within(table).getByText("$0.44")).toBeTruthy(); // total
    expect(within(table).getByText("· fresh")).toBeTruthy();
    expect(screen.getByText("@octo")).toBeTruthy();
    expect(screen.getByText("2 here · 1 working in all")).toBeTruthy();
  });

  it("switches project, and says what isn't there", async () => {
    const st = installFakeApi();
    st.fail["GET /api/github/repos/acme/app/pulls"] = { status: 500, body: JSON.stringify({ error: "GitHub down" }) };
    const { user } = renderWithToasts(
      <ProjectPanel projects={[hub, { ...app, git: { ...app.git!, changes: 1, ahead: 0, behind: 0, upstream: undefined, branches: ["feat/x"] } }]} agents={[agent({ id: "ana" })]} messages={[]} github={{ connected: true, login: "o" }} />,
    );
    expect(await screen.findByText("GitHub down")).toBeTruthy();
    expect(screen.getByText("1 changed file")).toBeTruthy();
    expect(screen.queryByLabelText("Branches")).toBeNull();
    expect(screen.getByText("No agent is working here.")).toBeTruthy();
    expect(within(screen.getByRole("table")).getAllByText("—")).toHaveLength(3);
    await user.selectOptions(screen.getByLabelText("Project"), "/hub");
    expect(screen.getByText("Not a git repository.")).toBeTruthy();
    expect(screen.getByText("No agent works in this folder.")).toBeTruthy();
    expect(screen.getByText("hub (Meshora)")).toBeTruthy();
  });

  it("works with one project, without GitHub, and with nothing at all", () => {
    installFakeApi();
    const clean: Project = { ...app, agents: [], git: { ...app.git!, changes: 0, ahead: 0, behind: 0, lastCommit: undefined, repo: undefined } };
    const { unmount } = renderWithToasts(<ProjectPanel projects={[clean]} agents={[]} messages={[]} github={{ connected: false }} />);
    expect(screen.getByText("app")).toBeTruthy();
    expect(screen.getByText("Clean")).toBeTruthy();
    expect(screen.getByText("Not connected")).toBeTruthy();
    unmount();
    renderWithToasts(<ProjectPanel projects={[{ ...app, git: { ...app.git!, repo: "acme/app" } }]} agents={[]} messages={[]} github={null} />);
    expect(screen.getByText("…")).toBeTruthy();
    expect(screen.queryByText("Asking GitHub…")).toBeNull();
    const { container } = renderWithToasts(<ProjectPanel projects={[]} agents={[]} messages={[]} github={null} />);
    expect(container.querySelector(".proj")).toBeNull();
  });

  it("lists each agent's own branch with what it has done", () => {
    installFakeApi();
    const withBranches: Project = { ...app, agentBranches: [
      { agent: "ana", branch: "meshora/ana", changes: 0, ahead: 0 },
      { agent: "bo", branch: "meshora/bo", changes: 1, ahead: 3 },
    ] };
    renderWithToasts(<ProjectPanel projects={[withBranches]} agents={[]} messages={[]} github={{ connected: false }} />);
    const list = screen.getByLabelText("Agents' branches");
    expect(within(list).getByText("nothing committed yet")).toBeTruthy();
    expect(within(list).getByText("3 commits ahead · 1 changed file")).toBeTruthy();
  });

  it("formats tokens, money and times", () => {
    expect([tokens(999), tokens(1234), tokens(45_600), tokens(2_500_000)]).toEqual(["999", "1.2k", "46k", "2.5M"]);
    expect([usd(0), usd(0.004), usd(1.5)]).toEqual(["$0.00", "<$0.01", "$1.50"]);
    const now = Date.parse("2026-11-30T12:00:00Z");
    expect(ago("2026-11-30T11:59:50Z", now)).toBe("just now");
    expect(ago("2026-11-29T12:00:00Z", now)).toBe("yesterday");
    expect(ago("2026-10-01T12:00:00Z", now)).toBe("2 months ago");
  });
});
