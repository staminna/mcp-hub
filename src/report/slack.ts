import { readFile, writeFile, mkdir } from "fs/promises";
import { existsSync } from "fs";
import { dirname, join } from "path";
import { HUB_HOME } from "../config/defaults.js";
import { loadEnvFile } from "../secrets/env-file.js";
import { buildReport, readLedger, reportText } from "../agents/ledger.js";

/** Whether to post the report every week, and which week it was last posted. */
export const REPORT_SETTINGS_PATH = join(HUB_HOME, "usage", "report.json");
export interface ReportSettings { weekly: boolean; lastSent?: string }

/** The network call, an object so tests can replace it. */
export const net = { fetch: (url: string, init: RequestInit): Promise<Response> => fetch(url, init) };

/** Only Slack's own incoming-webhook addresses: the report never goes anywhere else. */
const WEBHOOK = /^https:\/\/hooks\.slack\.com\/(services|workflows|triggers)\/[A-Za-z0-9/_-]+$/;

/** SLACK_WEBHOOK_URL from .env, else the environment. Null when it isn't set; an error when it isn't a Slack address. */
export async function slackWebhook(): Promise<string | null> {
  const url = (await loadEnvFile()).SLACK_WEBHOOK_URL || process.env.SLACK_WEBHOOK_URL;
  if (!url) return null;
  if (!WEBHOOK.test(url)) throw new Error("SLACK_WEBHOOK_URL must be a Slack incoming-webhook address (https://hooks.slack.com/…)");
  return url;
}

export async function sendToSlack(text: string): Promise<void> {
  const url = await slackWebhook();
  if (!url) throw new Error("Add SLACK_WEBHOOK_URL on the Secrets page first");
  const res = await net.fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text }) });
  if (!res.ok) throw new Error(`Slack answered ${res.status}: ${(await res.text().catch(() => "")).slice(0, 200)}`);
}

/** Build the report for the last `days` days and post it. */
export async function sendReport(days = 7, now = new Date()): Promise<void> {
  await sendToSlack(reportText(buildReport(await readLedger(), days, now)));
}

export async function loadReportSettings(): Promise<ReportSettings> {
  if (!existsSync(REPORT_SETTINGS_PATH)) return { weekly: false };
  try {
    const s = JSON.parse(await readFile(REPORT_SETTINGS_PATH, "utf-8"));
    return { weekly: s.weekly === true, ...(typeof s.lastSent === "string" ? { lastSent: s.lastSent } : {}) };
  } catch {
    return { weekly: false };
  }
}

export async function saveReportSettings(s: ReportSettings): Promise<void> {
  await mkdir(dirname(REPORT_SETTINGS_PATH), { recursive: true });
  await writeFile(REPORT_SETTINGS_PATH, JSON.stringify(s, null, 2) + "\n", "utf-8");
}

/** ISO week, e.g. "2026-W49" (weeks start on Monday). */
export function weekKey(d: Date): string {
  const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  const day = t.getUTCDay() || 7;
  t.setUTCDate(t.getUTCDate() + 4 - day);
  const year = t.getUTCFullYear();
  const week = Math.ceil(((t.getTime() - Date.UTC(year, 0, 1)) / 86_400_000 + 1) / 7);
  return `${year}-W${String(week).padStart(2, "0")}`;
}

/** Due once a week, from Monday 9:00 (or the first time Meshora runs after that). */
export function weeklyDue(s: ReportSettings, now: Date): boolean {
  if (!s.weekly || s.lastSent === weekKey(now)) return false;
  return !(now.getDay() === 1 && now.getHours() < 9);
}

/** Post last week's report if it's due. Returns whether it posted. */
export async function weeklyTick(now = new Date()): Promise<boolean> {
  const s = await loadReportSettings();
  if (!weeklyDue(s, now) || !(await slackWebhook().catch(() => null))) return false;
  // The 7 days before today
  await sendReport(7, new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1));
  await saveReportSettings({ ...s, lastSent: weekKey(now) });
  return true;
}

/** Check every hour while the dashboard runs. Returns a function that stops it and waits for a check under way. */
export function startWeekly(every = 3_600_000): () => Promise<void> {
  let current: Promise<void> = Promise.resolve();
  const run = () => {
    current = weeklyTick().then(() => undefined, (err) => console.error(`  Weekly Slack report failed: ${(err as Error).message}`));
  };
  const first = setTimeout(run, 30_000);
  const timer = setInterval(run, every);
  first.unref();
  timer.unref();
  return () => {
    clearTimeout(first);
    clearInterval(timer);
    return current;
  };
}
