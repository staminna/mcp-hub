---
title: "Claude Desktop servers failed because an old Node on its PATH shadowed Homebrew's"
author: Jorge
date: 2026-11-06
standing: true
id: l-1492fae3
scope: repo
status: active
src: init-sessions
---

## Watch out
- Claude Desktop puts /usr/local/bin first on its PATH, where a leftover 2022 Node 16 made npx fail with a tracingChannel error for about ten servers.
- In the code: Diagnose from ~/Library/Logs/Claude/mcp-server-*.log. Check `which node` under Desktop's PATH order. The fix was renaming /usr/local/bin/node, npm and npx. Arkestra servers only work while Arkestra.app is open (port 9315).

_From past Claude sessions here, Nov 6._
