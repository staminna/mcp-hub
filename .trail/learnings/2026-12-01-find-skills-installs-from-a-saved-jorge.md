---
title: "Find skills installs from a saved list of GitHub repos: six built in plus ones you add by URL; it never replaces a skill and never runs one"
author: Jorge
date: 2026-12-01
branch: main
cost: { minutes: 3, tokens: 54994 }
id: l-23733627
scope: repo
status: active
replaces: l-48d24c59
src: agent
touches:
  - src/content/skillRepos.ts
  - src/server/api/skillRepos.ts
  - web/src/pages/FindSkills.tsx
  - tests/skillRepos.test.ts
  - tests/server.test.ts
  - web/src/pages/FindSkills.test.tsx
---

## Decided
- Skills install only from repos on a list: the built-in ones in the code plus repos the user added by pasting a GitHub URL on Find skills. Jorge chose a saved list over a one-off "install from URL". Install still takes a repo name and a skill name, never an address, and refuses any repo not on the list. Why: the dashboard writes into the folder Claude loads skills from, so a page or a typo must not be able to point it at an arbitrary download.
- Adding a repo accepts only public GitHub (https://github.com/o/n, github.com/o/n/tree/..., git@github.com:o/n.git, or o/n). It asks GitHub for the repo first and saves GitHub's own spelling, which also follows renames. A repo with no SKILL.md is refused. Duplicates are matched ignoring case. Only added repos can be removed, and their installed skills stay.
- Added repos live in skill-repos.json next to mcp-hub.json (HUB_HOME), ignored by git like the real server list. A broken or hand-edited file is read as "no added repos", and bad entries are dropped.
- Install copies the skill's folder as it is (scripts stay runnable, like a git clone), but never replaces something already in the skills folder (even a dangling link) and never runs what it copies. A skill with symlinks, submodules, odd paths, more than 300 files or 20 MB is refused. Everything is downloaded into memory first, then written next to the destination and moved into place.

## Tried and ruled out
- Installing a single skill straight from a URL: quicker for one-offs, but the install endpoint would have to accept addresses, which is exactly what the list avoids.
- Other hosts (GitLab, zips, gists): listing and install read GitHub's tree API and raw files, so another host would need a different download path.
- Downloading the repo as a tarball: needs a tar dependency or shelling out. Fetching file by file from HEAD needs neither.
- A GitHub token: anonymous access allows 60 API requests an hour. A listing costs one and is cached for 10 minutes, and adding a repo costs two.

## Watch out
- Building the dashboard replaces the files a running hub serves, but the running process keeps the old API in memory. Restart the hub after a build that adds or changes API routes.
- The page shows a whole repo at once, 60 cards per page. A huge repo is slow to read the first time, because every SKILL.md is fetched.

In the code: src/content/skillRepos.ts (SKILL_REPOS, allSkillRepos, parseRepoUrl, addSkillRepo, removeSkillRepo, CUSTOM_REPOS_PATH, installRepoSkill), src/server/api/skillRepos.ts (GET/POST/DELETE /api/skill-repos), web/src/pages/FindSkills.tsx, tests/skillRepos.test.ts, tests/server.test.ts, web/src/pages/FindSkills.test.tsx.
