---
title: "Tests must run in a throwaway home folder, never touching real editor configs"
author: Jorge
date: 2026-11-06
standing: true
id: l-74058fff
scope: repo
status: active
src: init-sessions
touches:
  - tests/setup.ts
---

## Decided
- Adapters compute config paths from the home directory at import time, so a careless test could overwrite the user's real Claude config.
- In the code: tests/setup.ts sets HOME and MCP_HUB_HOME to a mkdtemp dir before src imports. A guard test fails if any TARGET_CONFIGS path is outside it. Checksum real configs before and after full runs.

_From past Claude sessions here, Nov 4 (written down Nov 6)._
