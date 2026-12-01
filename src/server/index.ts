import express from "express";
import { existsSync } from "fs";
import { dirname, join } from "path";
import { fileURLToPath } from "url";
import serversRouter from "./api/servers.js";
import syncRouter from "./api/sync.js";
import targetsRouter from "./api/targets.js";
import healthRouter from "./api/health.js";
import discoverRouter from "./api/discover.js";
import { skillsRouter, memoriesRouter } from "./api/content.js";
import skillReposRouter from "./api/skillRepos.js";
import { getTargetNames } from "../targets/registry.js";
import { type TargetName } from "../types.js";
import { route } from "./route.js";
import { localOnly } from "./guard.js";
import secretsRouter from "./api/secrets.js";
import xrayRouter from "./api/xray.js";
import updateRouter from "./api/update.js";
import { agentsRouter, chatRouter } from "./api/agents.js";
import { knowledgeRouter } from "./api/knowledge.js";
import { githubRouter, projectsRouter } from "./api/github.js";
import { reportRouter } from "./api/report.js";
import { authRouter, requireLogin } from "./api/auth.js";

const __dirname = dirname(fileURLToPath(import.meta.url));

// The built dashboard (web/ → dist/web). Works from src/server (tsx) and dist/server.
const webDir = [
  join(__dirname, "..", "..", "dist", "web"), // from src/server/
  join(__dirname, "..", "web"), // from dist/server/
].find((d) => existsSync(join(d, "index.html")));

export function createServer({ hosts = [] }: { hosts?: string[] } = {}): express.Express {
  const app = express();

  // Only this machine: checked before anything else
  app.use(localOnly(hosts));

  app.use(express.json());

  // Accounts: login and register are open; everything else under /api needs a login
  // once the owner account exists
  app.use("/api/auth", authRouter);
  app.use("/api", requireLogin());

  // API routes
  app.use("/api/servers", serversRouter);
  app.use("/api/sync", syncRouter);
  app.use("/api/targets", targetsRouter);
  app.use("/api/health", healthRouter);
  app.use("/api/discover", discoverRouter);
  app.use("/api/skills", skillsRouter);
  app.use("/api/skill-repos", skillReposRouter);
  app.use("/api/memories", memoriesRouter);
  app.use("/api/secrets", secretsRouter);
  app.use("/api/xray", xrayRouter);
  app.use("/api/update", updateRouter);
  app.use("/api/agents", agentsRouter);
  app.use("/api/chat", chatRouter);
  app.use("/api/knowledge", knowledgeRouter);
  app.use("/api/github", githubRouter);
  app.use("/api/projects", projectsRouter);
  app.use("/api/report", reportRouter);

  // Import endpoint: runs the CLI import and returns what it printed
  app.post("/api/import/:ide", route(async (req, res) => {
    const ide = req.params.ide as TargetName;
    if (!getTargetNames().includes(ide)) {
      return res.status(400).json({ error: `Unknown target: ${ide}` });
    }
    const { importCommand } = await import("../cli/commands/import.js");
    const logs: string[] = [];
    const origLog = console.log;
    console.log = (...args: unknown[]) => logs.push(args.join(" "));
    try {
      await importCommand({ from: ide });
    } catch (err) {
      return res.status(500).json({ error: (err as Error).message, logs });
    } finally {
      console.log = origLog;
    }
    res.json({ logs });
  }));

  // Serve dashboard
  if (webDir) {
    app.use(express.static(webDir));
  } else {
    app.get("/", (_req, res) => {
      res
        .type("html")
        .send(
          "<p style='font-family:system-ui'>The dashboard isn't built yet. Run <code>npm run build</code>, " +
            "or <code>npm run dev:web</code> and open http://localhost:5173.</p>"
        );
    });
  }

  // Errors from any route come back as JSON, never as a crash or an HTML page
  app.use((err: Error, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    res.status(500).json({ error: err.message });
  });

  return app;
}
