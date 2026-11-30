import { Router } from "express";
import { route } from "../route.js";
import {
  listSkills,
  listMemories,
  readMarkdown,
  writeMarkdown,
  parseMarkdown,
} from "../../content/markdown.js";
import { tilde } from "../../fs/paths.js";

/** Router for a markdown collection: GET / (list), GET /file, PUT /file */
function contentRouter(list: () => Promise<{ path: string }[]>): Router {
  const router = Router();

  router.get("/", route(async (_req, res) => {
    // shortPath is for showing (~ for home); path stays the full one for reading and saving
    res.json((await list()).map((e) => ({ ...e, shortPath: tilde(e.path) })));
  }));

  router.get("/file", route(async (req, res) => {
    try {
      const content = await readMarkdown(String(req.query.path ?? ""));
      res.json({ content, ...parseMarkdown(content) });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  }));

  router.put("/file", route(async (req, res) => {
    const { path, content } = req.body; // express.json() always sets an object
    if (typeof path !== "string" || typeof content !== "string") {
      return res.status(400).json({ error: "path and content required" });
    }
    try {
      await writeMarkdown(path, content);
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  }));

  return router;
}

export const skillsRouter = contentRouter(listSkills);
export const memoriesRouter = contentRouter(listMemories);
