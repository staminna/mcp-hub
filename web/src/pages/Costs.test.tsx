import { describe, it, expect } from "vitest";
import { screen, within, waitFor } from "@testing-library/react";
import { Costs } from "./Costs.tsx";
import { installFakeApi } from "../test/fakeApi.ts";
import { renderWithToasts } from "../test/render.tsx";
import type { CostReport } from "../api.ts";

const sum = (tasks: number, costUsd: number, inputTokens = 10_000, outputTokens = 1_000) => ({ tasks, inputTokens, outputTokens, costUsd });
const days = (n: number, cost = 0.2) => Array.from({ length: n }, (_, i) => ({ day: `2026-11-${String(24 + i).padStart(2, "0")}`, costUsd: i === 0 ? 0 : cost, tokens: 100 }));
const report = (o: Partial<CostReport> = {}): CostReport => ({
  from: "2026-11-24T00:00:00.000Z", to: "2026-12-01T00:00:00.000Z", days: 7,
  total: sum(3, 1.5, 150_000, 12_000), previous: sum(2, 1),
  byAgent: [{ agent: "dev", ...sum(2, 1.2) }, { agent: "ana", ...sum(1, 0.3) }],
  byProject: [{ project: "/u/code/web", name: "web", shortPath: "~/code/web", agents: ["dev", "ana"], ...sum(3, 1.5) }],
  byDay: days(7), since: "2026-11-01T10:00:00.000Z", ...o,
});

describe("Costs", () => {
  it("shows the totals, the change, per day, per agent and per project", async () => {
    installFakeApi({ report: report() });
    renderWithToasts(<Costs />);
    expect(within(await screen.findByLabelText("Summary")).getByText("$1.50")).toBeTruthy();
    expect(screen.getByText(/in the last 7 days, \+50% on the 7 days before/)).toBeTruthy();
    expect(screen.getByText("162k")).toBeTruthy();
    expect(screen.getByText("tasks by 2 agents")).toBeTruthy();
    expect(screen.getByText("$0.50")).toBeTruthy(); // per task
    expect(screen.getByText(/Counted since/)).toBeTruthy();
    expect(within(screen.getByLabelText("Cost per day")).getAllByTitle(/2026-11-/)).toHaveLength(7);
    const agents = screen.getAllByRole("table")[0];
    expect(within(agents).getByText("@dev")).toBeTruthy();
    expect(within(agents).getByText("80%")).toBeTruthy();
    const projects = screen.getAllByRole("table")[1];
    expect(within(projects).getByText("~/code/web")).toBeTruthy();
    expect(within(projects).getByText("@dev, @ana")).toBeTruthy();
  });

  it("switches period, and says when nothing was spent", async () => {
    const st = installFakeApi({ report: report({ total: sum(1, 0.4), previous: sum(1, 0.8), byDay: days(30, 0), byAgent: [{ agent: "a", ...sum(1, 0) }] }) });
    const { user } = renderWithToasts(<Costs />);
    expect(await screen.findByText(/−50% on the 7 days before/)).toBeTruthy();
    expect(screen.getByText("task by 1 agent")).toBeTruthy();
    await user.click(screen.getByRole("tab", { name: "30 days" }));
    await waitFor(() => expect(st.calls.some((c) => c.path === "/api/report" && c.query === "?days=30")).toBe(true));
    expect(await screen.findByText(/in the last 30 days/)).toBeTruthy();
    expect(screen.queryByText(/^Mon|^Tue/)).toBeNull(); // no day names beyond a week
    st.report = report({ total: sum(0, 0), previous: sum(0, 0), byAgent: [], byProject: [], byDay: [], since: undefined });
    await user.click(screen.getByRole("tab", { name: "90 days" }));
    expect(await screen.findByText(/No agent tasks in the last 90 days/)).toBeTruthy();
    expect(screen.queryByLabelText("Cost per day")).toBeNull();
    expect(screen.getByText("—")).toBeTruthy();
  });

  it("explains how to connect Slack, and shows a bad webhook's error", async () => {
    installFakeApi({ slack: { configured: false, weekly: false, error: "SLACK_WEBHOOK_URL must be a Slack incoming-webhook address" } });
    renderWithToasts(<Costs />);
    expect(await screen.findByText(/must be a Slack incoming-webhook address/)).toBeTruthy();
  });

  it("posts to Slack now and turns the weekly post on and off", async () => {
    const st = installFakeApi({ report: report(), slack: { configured: true, weekly: false } });
    const { user } = renderWithToasts(<Costs />);
    await user.click(await screen.findByText("Post the last 7 days now"));
    expect(await screen.findByText("Posted to Slack")).toBeTruthy();
    const sw = screen.getByRole("switch", { name: "Every Monday" });
    await user.click(sw);
    expect(await screen.findByText("Weekly report on")).toBeTruthy();
    expect(st.slack.weekly).toBe(true);
    st.slack.lastSent = "2026-W49";
    await user.click(screen.getByRole("switch", { name: "Every Monday" }));
    expect(await screen.findByText("Weekly report off")).toBeTruthy();
    expect(screen.getByText("Last weekly post: 2026-W49")).toBeTruthy();
    st.slack.configured = false;
    await user.click(screen.getByText("Post the last 7 days now"));
    expect(await screen.findByText("Couldn't post to Slack")).toBeTruthy();
  });

  it("asks Slack how to connect when it isn't set up", async () => {
    installFakeApi();
    renderWithToasts(<Costs />);
    expect(await screen.findByText(/Incoming Webhook/)).toBeTruthy();
  });
});
