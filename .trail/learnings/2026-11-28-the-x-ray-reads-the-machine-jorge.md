---
title: "The X-ray reads the machine, not the hub, counts each tool call once, and never removes a server"
author: Jorge
date: 2026-11-28
branch: feat/editor-toggle
cost: { minutes: 27, tokens: 858964 }
id: l-1b1e875d
scope: repo
status: active
src: agent
touches:
  - tests/xray.test.ts
  - src/config/defaults.ts
  - package.json
---

## Decided
- The X-ray reads every editor's config file directly, so it works for someone with no server list of their own. It only reads; a fix happens on a click.
- A tool call counts once and only if it is stamped inside the window. Resumed sessions start with a copy of earlier lines, and an old session touched recently still holds old calls: counting lines gave 414 calls for one server where 307 were real.
- Keys in an editor's own file are not a finding, because the editor needs them there. What is flagged: that file being readable by other users, keys in project files (worst when git tracks them), and keys in the server list itself.
- The share card and text carry numbers only: no server names, paths or keys.
- Product direction chosen by Jorge: teams, a paid product, hosted on Smart&Route Cloud, each person keeps their own keys. Order: X-ray, then team stacks by link, then approved-and-locked servers.

## Tried and ruled out
- Removing unused servers from an editor in this version. Switching a server off in the hub doesn't take it out of an editor, and removal touches the rule that sync never deletes. Left for the team-stack work, to be decided then.

## Watch out
- Measuring cost starts every configured server. Demos and tests use stand-in servers, so nothing is downloaded or run from outside.
- The package name mcp-hub is taken on npm; the name is still to be chosen.
- The build now empties its output folder first: compiled files of deleted sources were about to ship in the package.

In the code: src/xray/ (usage.ts, cost.ts, risks.ts, report.ts), src/server/api/xray.ts, src/cli/commands/xray.ts, web/src/pages/Xray.tsx, web/src/xray.ts, hubHome in src/config/defaults.ts, files and clean in package.json.
