---
title: "README screenshots come from scripts that build a demo team and drive Chrome headless, and paths show as ~ so no user name leaks"
author: Jorge
date: 2026-11-30
branch: feat/team-chat
cost: { minutes: 20, tokens: 248538 }
id: l-54eb86ab
scope: repo
status: active
replaces: l-3ffaf20b
src: agent
touches:
  - ".dockerignore"
  - Dockerfile
  - README.md
  - docker-compose.yml
  - package-lock.json
  - package.json
  - src/agents/chat.ts
  - src/agents/runner.ts
  - src/cli/index.ts
  - src/server/api/agents.ts
---

## Decided
All README photos are retaken together from a throwaway demo built by scripts/demo.sh: the example server list with three editors off, sample editor files (every kind of dot shows), two sample skills, one memory project, six named agents (ana, dev, rita, leo, sam, maya) in two demo git projects under the demo home, and a #team conversation. scripts/screenshots.mjs drives headless Chrome through the DevTools protocol at 1440x835 in the light palette; scripts/screenshots.json lists each page, what to click and the matrix close-up (dots.jpg, cropped at 1.5x).
The demo project's origin is a public repo (modelcontextprotocol/servers) so the Team column and the GitHub page show real issues and pull requests.

## Tried and ruled out
Chrome's own --headless --screenshot: it never finishes, because the #team live stream keeps the page busy.
Letting the demo use `gh auth token` with HOME pointed at the demo folder: macOS keeps gh's token in the Keychain, which is tied to the real home. Start the demo with GITHUB_TOKEN="$(gh auth token)" in its environment instead (never written to a file).

## Watch out
Look at every photo before committing. The Memories and Skills pages used to print the full file path, which shows the scratchpad path with the user name; they now print shortPath (home as ~), like Editors and the project column. Projects in the demo must sit under the demo home for the same reason.
Chat messages that were running or waiting turn into stopped/denied when the hub starts, so a demo can't show work in progress.

In the code: scripts/demo.sh, scripts/screenshots.mjs, scripts/screenshots.json, src/fs/paths.ts (tilde), src/server/api/content.ts (shortPath).
