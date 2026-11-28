---
title: "Tests must point the npm and uv caches at the throwaway folder, because the update empties them"
author: Jorge
date: 2026-11-28
branch: feat/editor-toggle
cost: { minutes: 11, tokens: 678788 }
id: l-cd0f278f
scope: repo
status: active
src: agent
touches:
  - README.md
  - docs/screenshots/find-servers.jpg
  - docs/screenshots/xray.jpg
  - package.json
  - src/cli/commands/discover.ts
  - src/cli/commands/import.ts
  - src/cli/commands/xray.ts
  - src/cli/index.ts
  - src/config/defaults.ts
---

## Decided
- The test setup points npm's cache and uv's cache at the throwaway home, and the isolation test checks both. Why: the update feature deletes outdated copies from those caches, and `npm test` itself sets npm's cache variable to the real ~/.npm, so a test run could otherwise empty the developer's real npx cache.
- Stopping processes and cleaning uv's cache go through one swappable object, so tests never stop a real process. The process list is faked too: matching is by package name, and a real `ps` would match the developer's running servers.

## Watch out
- Clicking "Update" on a demo hub still sees this machine's real processes. It stops any whose command line names the same package, so demos should pin packages nothing on the machine runs.

In the code: tests/setup.ts (npm_config_cache, UV_CACHE_DIR), tests/isolation.test.ts (npxCache, uvCache), `system` in src/update/check.ts.
