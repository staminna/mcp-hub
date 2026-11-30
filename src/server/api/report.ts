import { Router } from "express";
import { route } from "../route.js";
import { buildReport, readLedger } from "../../agents/ledger.js";
import { loadReportSettings, saveReportSettings, sendReport, slackWebhook } from "../../report/slack.js";

/** Agents' tokens and cost, and the Slack report. The webhook URL never leaves the server. */
export const reportRouter = Router();

const daysOf = (v: unknown) => {
  const n = Number(v);
  return Number.isInteger(n) && n >= 1 && n <= 90 ? n : 7;
};

// GET /api/report?days=7 — per agent, per project and per day
reportRouter.get("/", route(async (req, res) => {
  res.json(buildReport(await readLedger(), daysOf(req.query.days)));
}));

// GET /api/report/slack — whether Slack is set up, and the weekly switch
reportRouter.get("/slack", route(async (_req, res) => {
  const settings = await loadReportSettings();
  try {
    res.json({ configured: Boolean(await slackWebhook()), ...settings });
  } catch (err) {
    res.json({ configured: false, error: (err as Error).message, ...settings });
  }
}));

// PUT /api/report/slack { weekly } — post the report every Monday
reportRouter.put("/slack", route(async (req, res) => {
  const settings = { ...(await loadReportSettings()), weekly: req.body?.weekly === true };
  await saveReportSettings(settings);
  res.json(settings);
}));

// POST /api/report/slack { days } — post it now
reportRouter.post("/slack", route(async (req, res) => {
  try {
    await sendReport(daysOf(req.body?.days));
    res.json({ ok: true });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
}));
