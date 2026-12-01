import { Router, type Request, type Response } from "express";
import { homedir } from "os";
import { route } from "../route.js";
import { SkillRepoError, addSkillRepo, allSkillRepos, importSkill, installRepoSkill, listRepoSkills, removeSkillRepo } from "../../content/skillRepos.js";

const router = Router();

/** A refusal the user can act on keeps its own status code; anything else is a 500. */
const answer = (fn: (req: Request, res: Response) => Promise<unknown>) => route(async (req, res) => {
  try {
    await fn(req, res);
  } catch (err) {
    res.status(err instanceof SkillRepoError ? err.status : 500).json({ error: (err as Error).message });
  }
});

// GET /api/skill-repos
router.get("/", answer(async (_req, res) => {
  res.json(await allSkillRepos());
}));

// POST /api/skill-repos  { url }: add a GitHub repo to the list
router.post("/", answer(async (req, res) => {
  if (typeof req.body.url !== "string") return res.status(400).json({ error: "url required" });
  res.status(201).json(await addSkillRepo(req.body.url));
}));

// DELETE /api/skill-repos?repo=owner/name: take a repo you added off the list
router.delete("/", answer(async (req, res) => {
  await removeSkillRepo(String(req.query.repo ?? ""));
  res.json({ ok: true });
}));

// GET /api/skill-repos/skills?repo=owner/name
router.get("/skills", answer(async (req, res) => {
  res.json(await listRepoSkills(String(req.query.repo ?? "")));
}));

// POST /api/skill-repos/install  { repo, id }
router.post("/install", answer(async (req, res) => {
  const { repo, id } = req.body; // express.json() always sets an object
  if (typeof repo !== "string" || typeof id !== "string") {
    return res.status(400).json({ error: "repo and id required" });
  }
  const done = await installRepoSkill(repo, id);
  res.status(201).json({ ...done, path: done.path.replace(homedir(), "~") });
}));

// POST /api/skill-repos/import  { url }: install the one skill a GitHub link points at
router.post("/import", answer(async (req, res) => {
  if (typeof req.body.url !== "string") return res.status(400).json({ error: "url required" });
  const done = await importSkill(req.body.url);
  res.status(201).json({ ...done, path: done.path.replace(homedir(), "~") });
}));

export default router;
