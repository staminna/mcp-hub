// The demo hub for the films' screenshots, with one request still waiting for an answer.
// scripts/demo.sh seeds an approval that was already allowed, and a hub that starts turns any
// waiting one into "denied" (nothing can be in flight after a restart). So this starts the hub
// and then has @dev ask, in the running process: the Team page shows Allow / Always allow / Deny.
// Needs `npm run build`, and the same environment as the README screenshots:
//   HOME, USERPROFILE, MCP_HUB_HOME, MCP_HUB_SKILLS_DIRS, MCP_HUB_MEMORY_DIR pointed into the
//   demo folder (and GITHUB_TOKEN="$(gh auth token)" for the GitHub page), then
//   node video/demo-live.mjs
import { serveCommand } from "../dist/cli/commands/serve.js";
import { ask } from "../dist/agents/approvals.js";
import { getAgent } from "../dist/agents/store.js";
import { post } from "../dist/agents/chat.js";

if (!process.env.MCP_HUB_HOME) throw new Error("Set MCP_HUB_HOME to the demo's hub folder: this must never run on a real hub");

await serveCommand({ port: 3999 });
const task = await post({ kind: "task", from: "dev", by: "you", text: "add MiniSearch to the search page", status: "running" });
// Never answered here: the card stays waiting for as long as the demo runs
void ask(await getAgent("dev"), task.id, "Bash", { command: "npm install minisearch" });
