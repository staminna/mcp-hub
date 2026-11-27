import { Router, type Request, type Response } from "express";
import { homedir } from "os";
import { route } from "../route.js";
import { SKILL_REPOS, SkillRepoError, listRepoSkills, installRepoSkill } from "../../content/skillRepos.js";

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
router.get("/", (_req, res) => {
  res.json(SKILL_REPOS);
});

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

export default router;
