import { Router } from "express";
import { route } from "../route.js";
import { searchNpm } from "../../discovery/npm.js";
import { searchOfficialRegistry } from "../../discovery/official.js";
import { findRunningMcpProcesses } from "../../discovery/process.js";
import { searchRegistry } from "../../discovery/registry.js";

const router = Router();

const text = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : undefined);

// GET /api/discover/npm?q=&page=
router.get("/npm", route(async (req, res) => {
  const query = (req.query.q as string) ?? "mcp-server";
  const page = Number(req.query.page);
  res.json(await searchNpm(query, Number.isInteger(page) && page > 0 ? page : 1));
}));

// GET /api/discover/official?q=&cursor=  (the public MCP Registry, one page at a time)
router.get("/official", route(async (req, res) => {
  try {
    res.json(await searchOfficialRegistry(text(req.query.q), text(req.query.cursor)));
  } catch (err) {
    res.status(502).json({ error: (err as Error).message });
  }
}));

// GET /api/discover/running
router.get("/running", route(async (_req, res) => {
  const results = await findRunningMcpProcesses();
  res.json(results);
}));

// GET /api/discover/registry
router.get("/registry", route(async (req, res) => {
  const query = req.query.q as string | undefined;
  const results = searchRegistry(query);
  res.json(results);
}));

export default router;
