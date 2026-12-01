---
title: "Find skills installs only from a fixed list of GitHub repos, never replaces a skill and never runs one"
author: Jorge
date: 2026-11-27
branch: feat/editor-toggle
cost: { minutes: 28, tokens: 401682 }
id: l-48d24c59
scope: repo
status: active
src: agent
touches:
  - src/types.ts
  - src/discovery/npm.ts
  - src/discovery/official.ts
  - src/server/api/discover.ts
  - src/cli/commands/discover.ts
  - src/content/skillRepos.ts
  - src/server/api/skillRepos.ts
  - web/src/components/ui.tsx
  - web/src/pages/Discover.tsx
  - web/src/pages/FindSkills.tsx
---

## Decided
- Skills are installed from four public GitHub repos kept as a fixed list in the code. The install endpoint takes a repo name and a skill name, never an address, and refuses any repo not on the list. Why: the dashboard writes into the folder Claude loads skills from, so a page or a typo must not be able to point it at an arbitrary download.
- Install copies the skill's folder as it is (scripts stay runnable, like a git clone), but never replaces something already in the skills folder (even a dangling link) and never runs what it copies. A skill with symlinks, submodules, odd paths, more than 300 files or 20 MB is refused.
- Everything is downloaded into memory first and only then written next to the destination and moved into place, so a failed download leaves nothing on disk.
- Jorge chose: browse and install (not just links), into ~/.claude/skills only, starting with anthropics/skills, obra/superpowers, vercel-labs/agent-skills and huggingface/skills.
- The public MCP Registry is treated as untrusted text: links must be http(s), a package name that could pass as a command flag gets no "Use this", and needed variables go into the Add form as ${NAME} references, never values. A package is preferred over a remote URL when an entry has both, because stdio works in every editor.

## Tried and ruled out
- Downloading the repo as a tarball: needs a tar dependency or shelling out. File by file from HEAD needs neither; if the repo changes mid-install it fails cleanly and can be retried.
- A GitHub token for a higher limit: not needed for four repos. Anonymous access allows 60 API requests an hour and a repo listing costs one, so each listing is kept in memory for 10 minutes.
- Letting the user add repos from the dashboard: would need an allowlist in settings; left for when someone asks.
- Infinite scroll or "load more" for npm and the registry: Jorge asked for pages. The registry pages forward by cursor only and gives no total, so the page keeps the cursors it has seen to go back and shows "Page N" instead of a count.

## Watch out
- Building the dashboard replaces the files a running hub serves, but the running process keeps the old API in memory. After a build that changes an API shape (npm search now returns results + total), the open dashboard breaks until the hub is restarted.
- openai/skills (made for Codex) and ComposioHQ/awesome-claude-skills (864 skills) were checked and left out on purpose: the page shows a whole repo at once and has no paging.

In the code: src/content/skillRepos.ts (SKILL_REPOS, listRepoSkills, installRepoSkill), src/server/api/skillRepos.ts, src/discovery/official.ts (toDiscoveryResult), src/discovery/npm.ts, web/src/pages/FindSkills.tsx, web/src/pages/Discover.tsx, tests/skillRepos.test.ts.
