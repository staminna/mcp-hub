import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach, vi } from "vitest";
import { type Server } from "http";
import { appendFileSync, mkdirSync } from "fs";
import { dirname, join } from "path";
import { createServer } from "../src/server/index.js";
import { HUB_ENV_PATH } from "../src/config/defaults.js";
import { LEDGER_PATH, buildReport, readLedger, recordTask, reportText, type TaskCost } from "../src/agents/ledger.js";
import {
  REPORT_SETTINGS_PATH, loadReportSettings, net, saveReportSettings, sendReport, sendToSlack, slackWebhook, startWeekly, weekKey, weeklyDue, weeklyTick,
} from "../src/report/slack.js";
import { reportCommand } from "../src/cli/commands/report.js";
import { captureLog, home, remove, write } from "./helpers.js";

const HOOK = "https://hooks.slack.com/services/T000/B000/xyz";
const realFetch = net.fetch;
let posts: { url: string; body: any }[] = [];
let slackStatus = 200;

beforeEach(() => {
  remove(LEDGER_PATH);
  remove(REPORT_SETTINGS_PATH);
  remove(HUB_ENV_PATH);
  delete process.env.SLACK_WEBHOOK_URL;
  posts = [];
  slackStatus = 200;
  net.fetch = async (url, init) => {
    posts.push({ url, body: JSON.parse(String(init.body)) });
    return new Response(slackStatus === 200 ? "ok" : "invalid_payload", { status: slackStatus });
  };
});
afterEach(() => { net.fetch = realFetch; });

const at = (d: string) => new Date(`${d}T12:00:00`).toISOString();
const task = (o: Partial<TaskCost> & { at: string }): TaskCost => ({ agent: "ana", project: join(home(), "code", "app"), inputTokens: 1000, outputTokens: 100, costUsd: 0.1, ...o });

describe("ledger", () => {
  it("appends tasks and reads them back, skipping a broken line", async () => {
    expect(await readLedger()).toEqual([]);
    await Promise.all([recordTask(task({ at: at("2026-11-30") })), recordTask(task({ at: at("2026-11-29"), agent: "bo" }))]);
    appendFileSync(LEDGER_PATH, "{half\n\n");
    expect((await readLedger()).map((t) => t.agent)).toEqual(["ana", "bo"]);
  });
});

describe("buildReport", () => {
  const now = new Date("2026-11-30T15:00:00");
  const entries = [
    task({ at: at("2026-11-30"), costUsd: 0.5 }),
    task({ at: at("2026-11-28"), agent: "bo", project: "/srv/api", costUsd: 1.2, inputTokens: 5000 }),
    task({ at: at("2026-11-24"), costUsd: 0.25 }), // first day of the 7
    task({ at: at("2026-11-23"), costUsd: 0.4 }), // the 7 days before
    task({ at: at("2026-11-10"), costUsd: 9 }), // older still
    task({ at: at("2026-12-01"), costUsd: 9 }), // tomorrow: not counted
  ];

  it("adds up the last N days per agent, per project and per day, and the N days before", () => {
    const r = buildReport(entries, 7, now);
    expect(r.days).toBe(7);
    expect(new Date(r.from).getDate()).toBe(24);
    expect(r.total).toEqual({ tasks: 3, inputTokens: 7000, outputTokens: 300, costUsd: 1.95 });
    expect(r.previous.costUsd).toBe(0.4);
    expect(r.byAgent.map((a) => [a.agent, a.costUsd])).toEqual([["bo", 1.2], ["ana", 0.75]]);
    expect(r.byProject.map((p) => [p.name, p.shortPath, p.agents])).toEqual([["api", "/srv/api", ["bo"]], ["app", "~/code/app", ["ana"]]]);
    expect(r.byDay).toHaveLength(7);
    expect(r.byDay.at(-1)).toEqual({ day: "2026-11-30", costUsd: 0.5, tokens: 1100 });
    expect(r.since).toBe(at("2026-11-10"));
  });

  it("sorts ties by tasks, keeps one entry per agent in a project, and is empty with no tasks", () => {
    const r = buildReport([task({ at: at("2026-11-30") }), task({ at: at("2026-11-30") }), task({ at: at("2026-11-30"), agent: "bo" }), task({ at: at("2026-11-29"), project: "/" })], 7, now);
    expect(r.byAgent.map((a) => a.agent)).toEqual(["ana", "bo"]);
    expect(r.byProject.find((p) => p.project !== "/")!.agents).toEqual(["ana", "bo"]);
    expect(r.byProject.find((p) => p.project === "/")!.name).toBe("/");
    const empty = buildReport([], 30, now);
    expect(empty.byDay).toHaveLength(30);
    expect(empty).not.toHaveProperty("since");
  });

  it("writes it as text for Slack and the terminal", () => {
    const text = reportText(buildReport(entries, 7, now));
    expect(text.split("\n")[0]).toBe("*Meshora agents: last 7 days* (2026-11-24 to 2026-11-30)");
    expect(text).toContain("$1.95 · 7k tokens · 3 tasks (+388% on the 7 days before)");
    expect(text).toContain("• @bo: $1.20, 5k tokens, 1 task");
    expect(text).toContain("• app: $0.75, 2k tokens (@ana)");
    expect(reportText(buildReport([task({ at: at("2026-11-30"), costUsd: 0.1, inputTokens: 2_000_000 }), task({ at: at("2026-11-20"), costUsd: 1 })], 7, now)))
      .toContain("$0.10 · 2.0M tokens · 1 task (−90% on the 7 days before)");
    expect(reportText(buildReport([task({ at: at("2026-11-30"), inputTokens: 5, outputTokens: 5 })], 7, now))).toContain("10 tokens");
    expect(reportText(buildReport([], 7, now))).toContain("No agent tasks in this period.");
  });
});

describe("Slack", () => {
  it("takes the webhook from .env or the environment, and only a Slack address", async () => {
    expect(await slackWebhook()).toBeNull();
    process.env.SLACK_WEBHOOK_URL = HOOK;
    expect(await slackWebhook()).toBe(HOOK);
    write(HUB_ENV_PATH, "SLACK_WEBHOOK_URL=https://evil.example.com/collect\n");
    await expect(slackWebhook()).rejects.toThrow(/Slack incoming-webhook address/);
  });

  it("posts text, and reports Slack's errors and a missing webhook", async () => {
    await expect(sendToSlack("hi")).rejects.toThrow("Add SLACK_WEBHOOK_URL on the Secrets page first");
    write(HUB_ENV_PATH, `SLACK_WEBHOOK_URL=${HOOK}\n`);
    await sendToSlack("hi");
    expect(posts).toEqual([{ url: HOOK, body: { text: "hi" } }]);
    slackStatus = 400;
    await expect(sendToSlack("x")).rejects.toThrow("Slack answered 400: invalid_payload");
    net.fetch = async () => ({ ok: false, status: 500, text: () => Promise.reject(new Error("no body")) }) as unknown as Response;
    await expect(sendToSlack("x")).rejects.toThrow("Slack answered 500: ");
  });

  it("the real fetch is a thin pass-through", async () => {
    const spy = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("ok"));
    await realFetch(HOOK, { method: "POST" });
    expect(spy).toHaveBeenCalledWith(HOOK, { method: "POST" });
    spy.mockRestore();
  });

  it("keeps the weekly switch and the last week posted", async () => {
    expect(await loadReportSettings()).toEqual({ weekly: false });
    await saveReportSettings({ weekly: true, lastSent: "2026-W48" });
    expect(await loadReportSettings()).toEqual({ weekly: true, lastSent: "2026-W48" });
    write(REPORT_SETTINGS_PATH, "{broken");
    expect(await loadReportSettings()).toEqual({ weekly: false });
    write(REPORT_SETTINGS_PATH, { weekly: "yes", lastSent: 3 });
    expect(await loadReportSettings()).toEqual({ weekly: false });
  });

  it("is due once a week from Monday 9:00", () => {
    expect(weekKey(new Date(2026, 10, 30))).toBe("2026-W49"); // Monday 30 Nov 2026
    expect(weekKey(new Date(2026, 10, 29))).toBe("2026-W48"); // Sunday
    expect(weekKey(new Date(2027, 0, 1))).toBe("2026-W53");
    const mon8 = new Date(2026, 10, 30, 8), mon9 = new Date(2026, 10, 30, 9), wed = new Date(2026, 11, 2, 7);
    expect(weeklyDue({ weekly: false }, mon9)).toBe(false);
    expect(weeklyDue({ weekly: true }, mon8)).toBe(false);
    expect(weeklyDue({ weekly: true }, mon9)).toBe(true);
    expect(weeklyDue({ weekly: true }, wed)).toBe(true); // Meshora wasn't running on Monday
    expect(weeklyDue({ weekly: true, lastSent: "2026-W49" }, wed)).toBe(false);
  });

  it("posts last week's report when due, once, and only with a webhook", async () => {
    const mon = new Date(2026, 10, 30, 10);
    await recordTask(task({ at: at("2026-11-29"), costUsd: 2 }));
    await recordTask(task({ at: at("2026-11-30"), costUsd: 5 })); // today: not in last week's report
    expect(await weeklyTick(mon)).toBe(false); // off
    await saveReportSettings({ weekly: true });
    expect(await weeklyTick(mon)).toBe(false); // no webhook
    write(HUB_ENV_PATH, `SLACK_WEBHOOK_URL=${HOOK}\n`);
    expect(await weeklyTick(mon)).toBe(true);
    expect(posts[0].body.text).toContain("(2026-11-23 to 2026-11-29)");
    expect(posts[0].body.text).toContain("$2.00");
    expect((await loadReportSettings()).lastSent).toBe("2026-W49");
    expect(await weeklyTick(mon)).toBe(false);
    await sendReport(7, mon);
    expect(posts).toHaveLength(2);
  });

  it("checks on a timer while the dashboard runs, and reports a failed post", async () => {
    vi.useFakeTimers();
    const err = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      await saveReportSettings({ weekly: true });
      write(HUB_ENV_PATH, `SLACK_WEBHOOK_URL=${HOOK}\n`);
      slackStatus = 500;
      const stop = startWeekly(1000);
      await vi.advanceTimersByTimeAsync(30_000);
      await vi.waitFor(() => expect(err).toHaveBeenCalledWith(expect.stringMatching(/Weekly Slack report failed: Slack answered 500/)));
      stop();
      vi.useRealTimers();
      await new Promise((r) => setTimeout(r, 50)); // a check already under way finishes
      const calls = posts.length;
      await new Promise((r) => setTimeout(r, 50));
      expect(posts.length).toBe(calls); // and no new ones start
    } finally {
      err.mockRestore();
      vi.useRealTimers();
    }
  });
});

describe("report API and CLI", () => {
  let srv: Server;
  let base = "";
  const api = async (method: string, path: string, body?: unknown) => {
    const res = await fetch(base + path, { method, headers: body === undefined ? undefined : { "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: res.status, json: await res.json() };
  };
  beforeAll(async () => {
    srv = createServer().listen(0);
    await new Promise((r) => srv.once("listening", r));
    const a = srv.address();
    base = `http://127.0.0.1:${typeof a === "object" && a ? a.port : 0}`;
  });
  afterAll(() => srv.close());

  it("serves the report, the Slack status (never the URL), the switch, and posting", async () => {
    await recordTask(task({ at: new Date().toISOString(), costUsd: 0.3 }));
    expect((await api("GET", "/api/report")).json).toMatchObject({ days: 7, total: { tasks: 1, costUsd: 0.3 } });
    expect((await api("GET", "/api/report?days=30")).json.days).toBe(30);
    expect((await api("GET", "/api/report?days=500")).json.days).toBe(7);

    expect((await api("GET", "/api/report/slack")).json).toEqual({ configured: false, weekly: false });
    expect((await api("POST", "/api/report/slack", {})).json.error).toMatch(/Add SLACK_WEBHOOK_URL/);
    write(HUB_ENV_PATH, "SLACK_WEBHOOK_URL=https://nope.example.com/x\n");
    expect((await api("GET", "/api/report/slack")).json).toMatchObject({ configured: false, error: expect.stringMatching(/Slack incoming-webhook/) });
    write(HUB_ENV_PATH, `SLACK_WEBHOOK_URL=${HOOK}\n`);
    const status = await api("GET", "/api/report/slack");
    expect(status.json).toEqual({ configured: true, weekly: false });
    expect(JSON.stringify(status.json)).not.toContain("hooks.slack.com");
    expect((await api("PUT", "/api/report/slack", { weekly: true })).json).toEqual({ weekly: true });
    expect((await api("POST", "/api/report/slack", { days: 30 })).json).toEqual({ ok: true });
    expect(posts[0].body.text).toContain("last 30 days");
  });

  it("prints the report and posts it with --slack", async () => {
    await recordTask(task({ at: new Date().toISOString(), costUsd: 0.3 }));
    expect(await captureLog(() => reportCommand({}))).toContain("$0.30");
    expect(await captureLog(() => reportCommand({ days: "999" }))).toContain("last 90 days");
    expect(await captureLog(() => reportCommand({ days: "x" }))).toContain("last 7 days");
    expect(posts).toHaveLength(0);
    const err = vi.spyOn(console, "error").mockImplementation(() => undefined);
    await reportCommand({ slack: true });
    expect(err).toHaveBeenCalledWith(expect.stringContaining("Add SLACK_WEBHOOK_URL"));
    expect(process.exitCode).toBe(1);
    process.exitCode = 0;
    err.mockRestore();
    write(HUB_ENV_PATH, `SLACK_WEBHOOK_URL=${HOOK}\n`);
    expect(await captureLog(() => reportCommand({ slack: true }))).toContain("Posted to Slack.");
    expect(posts).toHaveLength(1);
  });
});

// keep the ledger folder's parent around for other tests
mkdirSync(dirname(LEDGER_PATH), { recursive: true });
