---
title: "Docker release keeps data on the host, syncs into the container's own home by default, and Team agents sign in with a token"
author: Jorge
date: 2026-11-30
branch: feat/team-chat
cost: { minutes: 9, tokens: 201193 }
id: l-7ada0681
scope: repo
status: active
src: agent
touches:
  - docker-compose.yml
  - src/agents/chat.ts
  - src/agents/runner.ts
  - src/server/api/agents.ts
  - web/src/theme.ts
  - web/src/pages/Team.tsx
---

## Decided
The release is a docker-compose.yml that builds mcp-hub:<version> from a two-stage Dockerfile. The hub folder (mcp-hub.json, .env, agents.json, chat/, workspaces/) is bind-mounted from the host at /data (MCP_HUB_HOME), defaulting to the clone folder so the container and `npm run dev` share one set of data. The image never holds private files: .dockerignore drops .env, mcp-hub.json, agents.json, chat/, workspaces/, .claude/ and .trail/. Inside the container the hub listens on 0.0.0.0; compose publishes it on 127.0.0.1 only, which keeps the "this machine only" rule.
By default the container's HOME is its own volume, so a sync writes there and not into the Mac's editors. Mounting ${HOME} instead is a commented opt-in.
Forget conversation now deletes the agent's messages from #team (everything it posted and your messages that mention only it) as well as its memory. New chat archives chat/team.jsonl as chat/team-<time>.jsonl and wipes every agent's memory. Both emit a "reset" on the chat stream and the page reloads the channel.

## Tried and ruled out
Relying on `claude login` inside the container: on macOS it lives in the Keychain, which a container can't read. Agents in Docker need CLAUDE_CODE_OAUTH_TOKEN (from `claude setup-token`) or ANTHROPIC_API_KEY, passed through by compose from .env.

## Watch out
Mounting the real home makes sync write real editor configs, but stdio servers with Mac paths or uvx can't start in the Linux image, so health checks, X-ray cost and agents fail for them.
Forget and New chat must stop running tasks and wait for them to finish before resetting memory: a task saves its session id on the way out and would put the memory back. runner.ts keeps a `done` promise per running task and stopAndWait() awaits it (5 s cap).
The light palette's text amber (#9a5a00) is darker than the button fill (--amber-fill), because the original amber is unreadable as text on off-white.

In the code: Dockerfile, docker-compose.yml, .dockerignore, src/agents/chat.ts (removeMessages, newChat), src/agents/runner.ts (stopAndWait), src/server/api/agents.ts (POST /api/agents/:id/forget, POST /api/chat/new), web/src/theme.ts, web/src/pages/Team.tsx.
