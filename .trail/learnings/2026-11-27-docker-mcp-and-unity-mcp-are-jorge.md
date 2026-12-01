---
title: "Docker MCP and Unity MCP are servers, not editors, so the hub no longer syncs to them"
author: Jorge
date: 2026-11-27
branch: feat/editor-toggle
cost: { minutes: 7, tokens: 302672 }
id: l-8a75e729
scope: repo
status: active
src: agent
touches:
  - src/types.ts
  - src/targets/registry.ts
  - src/config/defaults.ts
  - src/server/api/targets.ts
  - src/config/validate.ts
  - web/src/pages/Dashboard.tsx
  - web/src/styles.css
---

## Decided
- An editor (sync target, a column in the Servers table) is only an app that reads its list of MCP servers from a file. Docker MCP and Unity MCP are MCP servers themselves, so they are rows in the hub, not columns. Jorge spotted them in the header row next to Claude Code and VS Code on 2026-11-27 and asked why.
- Both were removed as editors. Old configs that still name them keep working: the names are accepted and ignored, and nothing is rewritten.
- Removing a server from the Servers table removes it from the hub only. Editors keep their copy, same as the Remove button on the server's own page. This follows the rule that sync never deletes from an editor.

## Tried and ruled out
- Leaving them in and switching them off by default: every other editor starts on, so this would have needed a second default just to hide two entries that can never work.
- Right-aligning the Remove button in the table: the red confirm button then appears under the pointer, so a double-click removes the server. Left-aligned, "Keep" lands under the pointer.

## Watch out
- The tests passed all along because they checked that the adapters did what they were written to do (a made-up YAML layout for Docker, a generic JSON file for Unity, a count of 10 editors). No test asked whether the app really reads a server list. Before adding an editor, check on a real install that the file exists and the app loads servers from it.
- On Jorge's Mac, Unity's folder holds only port and status files, and Docker's config.yaml holds per-server settings (its enabled servers live in registry.yaml, from a catalog).

In the code: adapters and RETIRED_TARGETS in src/targets/registry.ts; isEditor in src/config/validate.ts; TargetName in src/types.ts; src/targets/docker.ts and src/targets/unity.ts deleted; remove() and the col-remove column in web/src/pages/Dashboard.tsx; .matrix .col-remove in web/src/styles.css; README "Targets".
