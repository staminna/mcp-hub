---
title: "Public repo uses fresh history and an example server list, never the real config"
author: Jorge
date: 2026-11-06
standing: true
id: l-19ed726b
scope: repo
status: active
src: init-sessions
touches:
  - mcp-hub.json
  - mcp-hub.example.json
---

## Decided
- Early commits contained real tokens and the real server list shows infrastructure details. The user chose a single clean commit and an example file.
- In the code: mcp-hub.json, .env, .claude/ and graft/ are gitignored. Publish mcp-hub.example.json instead. Take README screenshots from a demo home folder with example data, not the real hub. Scan staged changes for secrets before every push to staminna/mcp-hub.

_From past Claude sessions here, Nov 4 (written down Nov 6)._
