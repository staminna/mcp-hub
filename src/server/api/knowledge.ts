import { Router } from "express";
import { route } from "../route.js";
import { fileBody, uploaded, NOT_AN_UPLOAD } from "../upload.js";
import { DOCUMENTS, KNOWLEDGE_DIR, UploadError, filePath, getFile, listFiles, removeFile, saveFile } from "../../agents/files.js";
import { loadAgents, updateAgent } from "../../agents/store.js";

/** The knowledge base: documents you upload once and tick on the agents that may read them. */
export const knowledgeRouter = Router();

// GET /api/knowledge — every document, with the agents that may read it
knowledgeRouter.get("/", route(async (_req, res) => {
  const agents = await loadAgents();
  const docs = await listFiles(KNOWLEDGE_DIR);
  res.json(docs.map((d) => ({ ...d, usedBy: agents.filter((a) => a.knowledge?.includes(d.id)).map((a) => a.id) })));
}));

// POST /api/knowledge?name=report.pdf — the file is the body (application/octet-stream)
knowledgeRouter.post("/", ...fileBody, route(async (req, res) => {
  const file = uploaded(req);
  if (!file) return res.status(400).json({ error: NOT_AN_UPLOAD });
  try {
    res.status(201).json({ ...await saveFile(KNOWLEDGE_DIR, file.name, file.bytes, DOCUMENTS), usedBy: [] });
  } catch (err) {
    if (!(err instanceof UploadError)) throw err;
    res.status(err.status).json({ error: err.message });
  }
}));

// GET /api/knowledge/:id/file — the document as it was uploaded, always as a download
knowledgeRouter.get("/:id/file", route(async (req, res) => {
  const doc = await getFile(KNOWLEDGE_DIR, req.params.id);
  if (!doc) return res.status(404).json({ error: "That document isn't in the knowledge base" });
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.download(filePath(KNOWLEDGE_DIR, doc), doc.name);
}));

// DELETE /api/knowledge/:id — remove it, and untick it on every agent
knowledgeRouter.delete("/:id", route(async (req, res) => {
  if (!(await removeFile(KNOWLEDGE_DIR, req.params.id))) return res.status(404).json({ error: "That document isn't in the knowledge base" });
  for (const a of await loadAgents()) {
    if (a.knowledge?.includes(req.params.id)) await updateAgent(a.id, { knowledge: a.knowledge.filter((id) => id !== req.params.id) });
  }
  res.status(204).end();
}));
