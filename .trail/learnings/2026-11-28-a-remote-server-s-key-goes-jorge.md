---
title: "A remote server's key goes in a header written like env: a reference in the server list, the value in .env"
author: Jorge
date: 2026-11-28
branch: feat/editor-toggle
cost: { minutes: 27, tokens: 253344 }
id: l-bef01e81
scope: repo
status: active
src: agent
touches:
  - web/src/pages/Discover.test.tsx
  - src/types.ts
  - src/secrets/manager.ts
  - src/targets/base.ts
  - src/targets/claude-desktop.ts
  - src/discovery/official.ts
  - src/server/api/servers.ts
  - web/src/components/ServerForm.tsx
---

## Decided
- Remote servers have headers, treated exactly like env: a ${VAR} in the server list, the value in .env, filled in at sync and health check, and the server held back while the value is missing. Why: nearly a third of the remote entries sampled in the MCP Registry declare a header (mostly Authorization), and the hub had nowhere to keep it.
- A key typed or pasted into a header (or env) is moved to .env on save. This now also happens when editing a server, not only when adding one: adding a header to an existing server is the natural path, and it would otherwise leave the key in plain text in the server list (mcp-hub.json, which is gitignored here but may be committed in a user's own setup).
- From the registry, only headers marked required are filled in. An optional one with a ${VAR} would hold the server back until a key was set, which breaks servers that also accept sign-in.
- Import keeps the headers an editor already has. Without that, the next sync wrote the server back without its key.
- Claude Desktop only runs commands, so headers go on the mcp-remote bridge as --header "Name: value" (its documented flag).

## Watch out
- Registry header names and values are untrusted: a value must be one short printable line, or the header is dropped.
- Editors get "headers" next to "url". That is the documented shape for Claude Code, VS Code and Cursor; Windsurf and Gemini were not checked.
- Some registry URLs are templates with {NAME} in them; those are not filled in.

In the code: McpServer.headers in src/types.ts; resolveServer, detectSecrets and extractSecrets in src/secrets/manager.ts; toSerializedServer in src/targets/base.ts and src/targets/claude-desktop.ts; requiredHeaders in src/discovery/official.ts; withoutSecrets in src/server/api/servers.ts; the Headers box in web/src/components/ServerForm.tsx.
