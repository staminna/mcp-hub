---
title: Sync must never delete servers the hub does not manage in an editor
author: Jorge
date: 2026-11-06
standing: true
id: l-a977d947
scope: repo
status: active
src: init-sessions
touches:
  - src/sync/diff.ts
  - src/targets/base.ts
---

## Decided
- The first version removed every editor server missing from the hub, including disabled ones, which could wipe the user's Claude setup. The user explicitly said not to clear any MCP servers.
- In the code: Sync and diff keep unmanaged servers (shown as '=' lines). Look at computeDiff in src/sync/diff.ts and merge() in src/targets/base.ts. Adapters share JsonTargetAdapter, keep all other keys, and refuse to write unparseable files.

_From past Claude sessions here, Nov 4 (written down Nov 6)._
