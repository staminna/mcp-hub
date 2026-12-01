import { describe, it, expect, afterEach } from "vitest";
import { screen, within, waitFor } from "@testing-library/react";
import { GitHub } from "./GitHub.tsx";
import { installFakeApi } from "../test/fakeApi.ts";
import { renderWithToasts } from "../test/render.tsx";
import type { Issue, Project, PullRequest } from "../api.ts";

const issue = (o: Partial<Issue> & { number: number }): Issue => ({
  title: `Issue ${o.number}`, body: "", state: "open", author: "ana", labels: [], comments: 0,
  createdAt: "2026-11-01T00:00:00Z", updatedAt: "2026-11-02T00:00:00Z", url: "", ...o,
});
const pr = (o: Partial<PullRequest> & { number: number }): PullRequest => ({ ...issue(o), draft: false, merged: false, head: "feat/x", base: "main", ...o });
const project = (repo?: string): Project => ({
  path: `/w/${repo ?? "none"}`, shortPath: "~/w", name: "w", agents: [], hub: false,
  git: { branch: "main", branches: ["main"], changes: 0, ahead: 0, behind: 0, ...(repo ? { repo } : {}) },
});
const connected = { github: { connected: true, login: "octo", source: "gh" as const } };
const row = (title: string) => screen.getByText(title).closest("li")!;

afterEach(() => { window.location.hash = ""; });

describe("GitHub", () => {
  it("explains how to connect when there's no token", async () => {
    installFakeApi({ github: { connected: false, source: "environment", error: "GitHub: Bad credentials" }, projects: [project("acme/app")] });
    renderWithToasts(<GitHub />);
    expect(await screen.findByText("Connect GitHub first")).toBeTruthy();
    expect(screen.getByText(/Bad credentials/)).toBeTruthy();
    expect(screen.queryByRole("tab")).toBeNull();
  });

  it("asks for a repo when no project has one, and opens one you type", async () => {
    installFakeApi({ ...connected, projects: [project()] });
    const { user } = renderWithToasts(<GitHub />);
    expect(await screen.findByText("No GitHub repo yet")).toBeTruthy();
    expect(screen.getByText(/through the GitHub CLI login/)).toBeTruthy();
    const open = screen.getByText("Open") as HTMLButtonElement;
    await user.type(screen.getByLabelText("Repository"), "not a repo");
    expect(open.disabled).toBe(true);
    await user.clear(screen.getByLabelText("Repository"));
    await user.type(screen.getByLabelText("Repository"), "acme/other{Enter}");
    expect(window.location.hash).toBe("#/github/acme/other");
  });

  it("lists issues, filters by state, creates, edits, comments, closes, reopens and deletes", async () => {
    const st = installFakeApi({
      ...connected, projects: [project("acme/app"), project("acme/app")],
      issues: [issue({ number: 1, title: "Login breaks", body: "**Steps**", labels: ["bug"], comments: 1 }), issue({ number: 2, title: "Old one", state: "closed" })],
      comments: { 1: [{ id: 1, author: "bo", body: "Same here", createdAt: "2026-11-03T00:00:00Z" }] },
    });
    const { user } = renderWithToasts(<GitHub />);
    expect(await screen.findByText("Login breaks")).toBeTruthy();
    expect(screen.queryByText("Old one")).toBeNull();
    expect(within(screen.getByLabelText("Your repositories")).getAllByRole("option")).toHaveLength(1);
    expect(screen.getByText("github.com/acme/app ↗")).toBeTruthy();

    await user.selectOptions(screen.getByLabelText("Show"), "closed");
    expect(await screen.findByText("Old one")).toBeTruthy();
    await user.selectOptions(screen.getByLabelText("Show"), "all");
    await screen.findByText("Login breaks");
    await user.click(screen.getByText("Refresh"));

    // create
    await user.click(screen.getByText("New issue"));
    await user.click(screen.getByText("Cancel"));
    await user.click(screen.getByText("New issue"));
    await user.type(screen.getByLabelText("Title"), "Add dark mode");
    await user.type(screen.getByLabelText("Description"), "Please");
    await user.click(screen.getByText("Create issue"));
    expect(await screen.findByText("Issue created")).toBeTruthy();
    expect(await screen.findByText("Add dark mode")).toBeTruthy();

    // open one: body, comments, comment
    await user.click(screen.getByText("Login breaks"));
    expect(await screen.findByText("Same here")).toBeTruthy();
    expect(screen.getByText("Steps")).toBeTruthy();
    await user.type(screen.getByLabelText("Comment"), "On it");
    await user.click(screen.getByText("Comment"));
    await waitFor(() => expect(st.comments[1]).toHaveLength(2));

    // edit
    await user.click(screen.getByText("Edit"));
    await user.clear(screen.getByLabelText("Title"));
    await user.type(screen.getByLabelText("Title"), "Login breaks on Safari");
    await user.click(screen.getByText("Save"));
    expect(await screen.findByText("Saved")).toBeTruthy();
    expect(st.issues.find((i) => i.number === 1)!.title).toBe("Login breaks on Safari");

    // close, reopen
    await user.click(await screen.findByText("Close issue"));
    expect(await screen.findByText("Closed", { selector: ".toast-title" })).toBeTruthy();
    expect(st.issues.find((i) => i.number === 1)!.state).toBe("closed");
    await user.click(await screen.findByText("Reopen"));
    expect(await screen.findByText("Reopened")).toBeTruthy();

    // delete, after confirming
    await user.click(screen.getByLabelText("Delete issue #1"));
    await user.click(screen.getByText("Delete #1 for good"));
    expect(await screen.findByText("Issue deleted")).toBeTruthy();
    expect(st.issues.some((i) => i.number === 1)).toBe(false);
  });

  it("reports failures", async () => {
    const st = installFakeApi({ ...connected, issues: [issue({ number: 1, title: "One" })] });
    st.fail["POST /api/github/repos/acme/app/issues"] = { status: 422, body: JSON.stringify({ error: "GitHub: Validation Failed" }) };
    st.fail["PATCH /api/github/repos/acme/app/issues/1"] = { status: 403, body: JSON.stringify({ error: "GitHub: Forbidden" }) };
    const { user } = renderWithToasts(<GitHub repo="acme/app" />);
    await user.click(await screen.findByText("New issue"));
    await user.type(screen.getByLabelText("Title"), "x");
    await user.click(screen.getByText("Create issue"));
    expect(await screen.findByText("Couldn't create the issue")).toBeTruthy();
    expect(screen.getByLabelText("Title")).toBeTruthy(); // form stays open
    await user.click(screen.getByText("Cancel"));
    await user.click(screen.getByText("One"));
    await user.click(await screen.findByText("Close issue"));
    expect(await screen.findByText("Couldn't change the issue")).toBeTruthy();
    st.fail["GET /api/github/repos/acme/app/issues"] = { status: 500, body: JSON.stringify({ error: "GitHub down" }) };
    await user.click(screen.getByText("Refresh"));
    expect(await screen.findAllByText("GitHub down")).toBeTruthy();
  });

  it("lists pull requests, opens one, merges it and opens a new one", async () => {
    const st = installFakeApi({
      ...connected,
      pulls: [pr({ number: 7, title: "Add search", additions: 10, deletions: 2, changedFiles: 3, mergeable: true }), pr({ number: 8, title: "WIP thing", draft: true, mergeable: null }), pr({ number: 9, title: "Shipped", state: "closed", merged: true })],
    });
    const { user } = renderWithToasts(<GitHub repo="acme/app" />);
    await user.click(await screen.findByRole("tab", { name: "Pull requests" }));
    expect(await screen.findByText("Add search")).toBeTruthy();
    expect(within(row("WIP thing")).getByText("Draft")).toBeTruthy();

    await user.click(screen.getByText("WIP thing"));
    expect(await screen.findByText("Checking whether it can merge…")).toBeTruthy();
    expect((screen.getByText("Merge") as HTMLButtonElement).disabled).toBe(true);

    await user.click(screen.getByText("Add search"));
    expect(await screen.findByText("Can merge")).toBeTruthy();
    expect(screen.getByText("+10")).toBeTruthy();
    expect(screen.getByText("No description.")).toBeTruthy();
    await user.selectOptions(screen.getByLabelText("How to merge"), "rebase");
    await user.click(screen.getByText("Merge"));
    await user.click(screen.getByText("Merge into main"));
    expect(await screen.findByText("Merged")).toBeTruthy();
    expect(st.calls.find((c) => c.path.endsWith("/merge"))!.body).toEqual({ method: "rebase" });

    await user.click(screen.getByText("New pull request"));
    expect(await screen.findByLabelText("Branch to merge")).toBeTruthy();
    await waitFor(() => expect((screen.getByLabelText("Branch to merge") as HTMLSelectElement).value).toBe("feat/x"));
    await user.selectOptions(screen.getByLabelText("Base branch"), "main");
    await user.selectOptions(screen.getByLabelText("Branch to merge"), "feat/x");
    await user.click(screen.getByRole("checkbox", { name: "Draft" }));
    await user.type(screen.getByLabelText("Title"), "Faster search");
    await user.click(screen.getByText("Open pull request"));
    expect(await screen.findByText("Pull request opened")).toBeTruthy();
    expect(st.pulls[0]).toMatchObject({ title: "Faster search", head: "feat/x", base: "main", draft: true });

    await user.selectOptions(screen.getByLabelText("Show"), "closed");
    await user.click(await screen.findByText("Shipped"));
    expect(await screen.findAllByText("Merged")).toBeTruthy();
    expect(screen.queryByText("Reopen")).toBeNull();
  });

  it("shows when a pull request has conflicts, and a merged one can't be merged again", async () => {
    installFakeApi({ ...connected, pulls: [pr({ number: 3, title: "Conflicted", mergeable: false })] });
    const { user } = renderWithToasts(<GitHub repo="acme/app" />);
    await user.click(await screen.findByRole("tab", { name: "Pull requests" }));
    await user.click(await screen.findByText("Conflicted"));
    expect(await screen.findByText("Has conflicts")).toBeTruthy();
    await user.click(screen.getByText("Close pull request"));
    expect(await screen.findByText("Closed", { selector: ".toast-title" })).toBeTruthy();
  });

  it("offers every repo of the account after the projects' own, and opens the one you pick", async () => {
    installFakeApi({
      ...connected, projects: [project("acme/app")],
      myRepos: [{ fullName: "acme/app", private: false }, { fullName: "octo/secret", private: true }, { fullName: "octo/site", private: false }],
    });
    const { user } = renderWithToasts(<GitHub />);
    const list = await screen.findByLabelText("Your repositories");
    await waitFor(() => expect(within(list).getAllByRole("option")).toHaveLength(3));
    expect(within(list).getByRole("group", { name: "Your projects" })).toBeTruthy();
    expect(within(list).getByRole("group", { name: "On GitHub" })).toBeTruthy();
    expect(within(list).getByText("octo/secret (private)")).toBeTruthy();
    // the box you type in suggests the same repos
    expect(document.querySelectorAll("#gh-repos option")).toHaveLength(3);
    await user.selectOptions(list, "octo/site");
    expect(window.location.hash).toBe("#/github/octo/site");
  });

  it("lets you pick one of your repos when no project has a remote, and says when GitHub won't list them", async () => {
    installFakeApi({ ...connected, projects: [project()], myRepos: [{ fullName: "octo/site", private: false }] });
    const first = renderWithToasts(<GitHub />);
    expect(await screen.findByText(/Pick one of your repositories above/)).toBeTruthy();
    expect(within(screen.getByLabelText("Your repositories")).getByText("Pick a repo")).toBeTruthy();
    first.unmount();

    installFakeApi({ ...connected, projects: [project("acme/app")], fail: { "GET /api/github/repos": { status: 403, body: '{"error":"GitHub: API rate limit exceeded"}' } } });
    renderWithToasts(<GitHub />);
    expect(await screen.findByText("Couldn't list your repositories", { selector: ".toast-title" })).toBeTruthy();
    expect(within(screen.getByLabelText("Your repositories")).getAllByRole("option")).toHaveLength(1);
  });

  it("switches repo from the list and says when a list is empty", async () => {
    installFakeApi({ ...connected, projects: [project("acme/app"), project("acme/web")] });
    const { user } = renderWithToasts(<GitHub repo="other/one" />);
    expect(await screen.findByText("Nothing open yet.")).toBeTruthy();
    expect(within(screen.getByLabelText("Your repositories")).getByText("Other repo")).toBeTruthy();
    await user.selectOptions(screen.getByLabelText("Your repositories"), "acme/web");
    expect(window.location.hash).toBe("#/github/acme/web");
    await user.selectOptions(screen.getByLabelText("Show"), "all");
    expect(await screen.findByText("Nothing here yet.")).toBeTruthy();
  });
});
