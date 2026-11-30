---
title: "Team agents run on the Claude Agent SDK with only the hub servers you tick, and every change waits for your Allow"
author: Jorge
date: 2026-11-30
branch: feat/team-chat
cost: { minutes: 3, tokens: 39202 }
id: l-7cd32796
scope: repo
status: active
replaces: l-75d29cc7
src: agent
touches:
  - README.md
  - package-lock.json
  - package.json
  - src/agents/approvals.ts
  - src/agents/chat.ts
  - src/agents/runner.ts
  - src/agents/servers.ts
  - src/agents/store.ts
  - src/server/api/agents.ts
  - src/server/index.ts
---

## Decided
The Team page is a #team chat inside the hub where Claude agents take tasks by @mention. They run on @anthropic-ai/claude-agent-sdk with the user's claude login, so there is no model key to manage. Omnara was tried first and dropped: it needs its own model keys, a public URL for Slack, and URL-only MCP, while almost all hub servers are stdio. Each agent gets only the hub servers ticked for it, filled from .env with the same rule as sync (missing variable means the server is left out and the agent says so). Every tool except file reading and the team's own list/delegate waits for Allow, Deny or Always allow; create_agent always asks, even after Always allow.

## Tried and ruled out
settingSources: [] on its own as "isolation". An agent in real use reported claude.ai account connectors, global skills and the auto-memory folder in its session: connectors come with the login and skills and auto-memory load by default. The query now also passes strictMcpConfig: true, skills: [] and settings { disableClaudeAiConnectors: true, autoMemoryEnabled: false }. A real probe agent then saw only its ticked server plus team, 0 skills and no memory folder.
Registering the pending approval after posting its card: a click that arrived before the promise existed was lost and the task hung forever. The waiting promise is now created first, and the card is posted with that id.

## Watch out
Chat events must carry a copy of the message. The stored message is updated later (status changes), and listeners that kept the original saw the new text.
A running hub keeps the old agent code until it is restarted; rebuilding dist/ is not enough.

In the code: src/agents/ (store, chat, servers, approvals, runner), src/server/api/agents.ts, web/src/pages/Team.tsx. Tests fake the SDK with vi.mock("@anthropic-ai/claude-agent-sdk"), whose query yields scripted messages and calls canUseTool; the runTask test asserts the isolation options. Limits live in LIMITS in src/agents/runner.ts: 30 turns per task, delegation 3 levels deep.
