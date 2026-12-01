---
title: "Health check for web servers must POST an initialize request, not HEAD"
author: Jorge
date: 2026-11-06
standing: true
id: l-91fedeea
scope: repo
status: active
src: init-sessions
touches:
  - src/health/checker.ts
---

## Watch out
- Streamable-HTTP MCP servers such as arkestra only accept POST, so a HEAD probe returned 405 for a healthy server.
- In the code: checkHttp in src/health/checker.ts sends a POST with a JSON-RPC initialize body (shared INIT_REQUEST), Accept: application/json, text/event-stream, plus server headers. Cancel the response body so SSE streams don't hang.

_From past Claude sessions here, Nov 6._
