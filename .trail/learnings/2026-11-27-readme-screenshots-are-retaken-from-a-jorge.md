---
title: "README screenshots are retaken from a demo home opened at localhost, with sample editor files that make every kind of dot show"
author: Jorge
date: 2026-11-27
branch: feat/editor-toggle
cost: { minutes: 13, tokens: 108914 }
id: l-3ffaf20b
scope: repo
status: active
src: agent
touches:
  - README.md
  - docs/screenshots/editors.jpg
  - docs/screenshots/find-servers.jpg
  - docs/screenshots/find-skills.jpg
  - docs/screenshots/servers.jpg
  - src/cli/commands/discover.ts
  - src/config/defaults.ts
  - src/config/validate.ts
  - src/content/skillRepos.ts
  - src/discovery/npm.ts
---

## Decided
- README screenshots come from a throwaway home and hub folder holding the example server list, never the real hub. The same demo state is rebuilt each time so new screenshots match the ones already in the README and the text that describes them.
- Only screenshots whose content changed are retaken. The others keep an older sidebar; that was accepted rather than rebuilding demo skills, memories and secrets.

## Watch out
- Open the demo dashboard as localhost, not 127.0.0.1. On this machine Chrome showed 127.0.0.1 at 80% zoom, so screenshots came out with small text and the wrong size. At localhost, with the window at 1440x920, they come out 1440x835, the size of the existing ones.
- Move the pointer to a corner before each capture; it shows in the image.
- The npm search and the MCP Registry now ask for the most each source gives (250 and 100). The registry refuses a larger number; npm quietly trims it. The terminal command still prints 20 on purpose.

In the code: docs/screenshots/*.jpg. Demo hub: mcp-hub.example.json plus settings.disabledTargets ["claude-settings","windsurf","gemini"] (five columns). Demo home files: .claude.json with fetch and memory (older args), .claude/mcp_config.json with memory (older args), Library/Application Support/Claude/claude_desktop_config.json with fetch and github (the dashed rings), .cursor/mcp.json with fetch; no VS Code file. Start with HOME, USERPROFILE, MCP_HUB_HOME, MCP_HUB_SKILLS_DIRS and MCP_HUB_MEMORY_DIR pointed at the demo folders: node dist/index.js serve --port 3999 --no-watch. Page sizes: NPM_PAGE_SIZE in src/discovery/npm.ts, REGISTRY_PAGE_SIZE in src/discovery/official.ts.
