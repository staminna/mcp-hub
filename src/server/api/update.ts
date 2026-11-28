import { Router } from "express";
import { route } from "../route.js";
import { checkUpdates } from "../../update/check.js";
import { runUpdates } from "../../update/run.js";

const router = Router();
const ids = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);

// GET /api/update — what has a newer version (reads registries, the npx cache and the process list)
router.get("/", route(async (_req, res) => {
  res.json(await checkUpdates());
}));

/**
 * POST /api/update  { ids? } — update those servers (all with an update when left out).
 * Checked again first, so only what still has an update is touched. The answer is a stream
 * of events, one per server, so the page can show progress.
 */
router.post("/", route(async (req, res) => {
  const items = await checkUpdates(ids(req.body.ids));
  res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache" });
  await runUpdates(items, (e) => res.write(`data: ${JSON.stringify(e)}\n\n`));
  res.end();
}));

export default router;
