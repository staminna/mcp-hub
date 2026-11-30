---
title: "Each agent works in its own git worktree, reused across tasks, and tasks are capped by cost per task and per day"
author: Jorge
date: 2026-11-30
branch: feat/safety
id: l-95a748b1
scope: repo
status: active
src: agent
touches:
  - ".dockerignore"
  - ".vscode/settings.json"
  - README.md
  - src/agents/runner.ts
  - src/agents/store.ts
  - src/server/api/agents.ts
  - src/server/api/github.ts
  - tests/agents-api.test.ts
  - tests/agents.test.ts
  - tests/github.test.ts
---

## Decided
In a git repo with a commit, an agent works in its own worktree on branch meshora/<id>, under the hub's worktrees/ folder (gitignored), never in the person's checkout. One worktree per agent and repo, made on the first task and reused: a Claude session is only found again from the folder it ran in, so a new worktree per task would wipe the agent's memory every time. Not a repo, no commit yet, or ownBranch off: it works in its folder as before. Removing an agent leaves its worktree and branch, since they may hold its work.
Caps: maxBudgetUsd per task (default $2, the SDK ends the task with error_max_budget_usd) and a daily cap per agent (default $10) checked before a task starts. Both can be set per agent; the defaults live in LIMITS.
CI runs on GitHub Actions on Linux: type checks, build, tests with coverage.

## Tried and ruled out
Adding total_cost_usd per task: a resumed session's total includes the earlier tasks, so costs were counted again and again. The runner now saves the session's running total (sessionCostUsd) and records only the difference; Forget clears it.
Resuming a session after the agent's folder changed: Claude can't find it there. The folder is saved with the session (sessionDir) and the session is resumed only from the same folder.

## Watch out
A Stop clicked while the worktree is still being made arrives before Claude starts, so the task would run without hearing it. The runner checks the abort signal after setting up the worktree.
The permission test (chmod 0500) fails when tests run as root, as in a plain Docker container; GitHub's runner isn't root. Run the suite in Docker with --user node.
The page can't set sessionDir, sessionCostUsd or usage: the agents API drops them.

In the code: src/agents/worktree.ts (workplace, branchStatus), src/agents/runner.ts (LIMITS, budgetFor, the cost difference), src/agents/store.ts (Budget, spentToday), .github/workflows/ci.yml.
