---
title: Config-file watcher only reviews changes by default and writes only when asked
author: Jorge
date: 2026-11-06
standing: true
id: l-195c5964
scope: repo
status: active
src: init-sessions
touches:
  - src/sync/watch.ts
---

## Decided
- Auto-writing to every editor on any file save is risky, since a bad token still produces a valid-looking config. The watcher now defaults to review mode and writes only with an explicit flag, after validation and health checks.
- In the code: `mcp-hub serve` watches in review mode; `--auto-sync` enables writes, gated by config validation and a health check. See src/sync/watch.ts. Watcher tests need a warm-up and repeated writes because macOS can drop early fs events.

_From past Claude sessions here, Nov 6._
