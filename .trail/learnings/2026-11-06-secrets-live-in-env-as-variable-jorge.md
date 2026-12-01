---
title: "Secrets live in .env as variable references, and sync never writes placeholders into editor configs"
author: Jorge
date: 2026-11-06
standing: true
id: l-70dd4879
scope: repo
status: active
src: init-sessions
touches:
  - mcp-hub.json
---

## Decided
- Tokens moved to .env, so a sync would have put literal placeholders into Claude's config. Sync now fills values from .env, and if a variable is missing it skips that server and warns.
- In the code: Resolve ${VAR} from .env at sync, health and deploy time. If a var is missing, skip the server and warn. Import moves detected secrets into .env. Keep mcp-hub.json free of plain-text secrets.

_From past Claude sessions here, Nov 4 (written down Nov 6)._
