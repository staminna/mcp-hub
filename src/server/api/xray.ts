import { Router } from "express";
import { chmod } from "fs/promises";
import { route } from "../route.js";
import { loadConfig, saveConfig } from "../../config/store.js";
import { loadEnvFile, saveEnvFile } from "../../secrets/env-file.js";
import { extractSecrets } from "../../secrets/manager.js";
import { getAdapter, isTargetName } from "../../targets/registry.js";
import { buildXray, measureCosts } from "../../xray/report.js";
import { moveProjectKeys } from "../../xray/fix.js";

const router = Router();

// GET /api/xray?days=30 — names and counts only, never key values or session content
router.get("/", route(async (req, res) => {
  const days = Number(req.query.days);
  res.json(await buildXray(Number.isInteger(days) && days > 0 && days <= 365 ? days : 30));
}));

// POST /api/xray/cost — starts every configured server to read its tool list
router.post("/cost", route(async (_req, res) => {
  res.json(await measureCosts());
}));

// POST /api/xray/secure-file  { editor } — make an editor's config readable by its owner only
router.post("/secure-file", route(async (req, res) => {
  const editor = req.body.editor;
  if (!isTargetName(editor) || !getAdapter(editor).exists()) {
    return res.status(400).json({ error: "That editor has no config file here" });
  }
  await chmod(getAdapter(editor).configPath, 0o600);
  res.json({ ok: true });
}));

// POST /api/xray/move-keys — literal keys in mcp-hub.json go to .env, leaving ${VAR} behind
router.post("/move-keys", route(async (_req, res) => {
  const { config, extracted } = extractSecrets(await loadConfig());
  const moved = Object.keys(extracted);
  if (moved.length > 0) {
    await saveEnvFile({ ...(await loadEnvFile()), ...extracted });
    await saveConfig(config);
  }
  res.json({ moved });
}));

// POST /api/xray/move-project-keys  { path } — a project file the X-ray reported, as it showed it
router.post("/move-project-keys", route(async (req, res) => {
  try {
    res.json(await moveProjectKeys(String(req.body.path ?? "")));
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
}));

export default router;
