---
title: A task saves its session and cost before it shows as done and frees the agent
author: Jorge
date: 2026-12-01
branch: chore/trail-setup
cost: { minutes: 5, tokens: 151369 }
id: l-d806439d
scope: repo
status: active
src: agent
touches:
  - src/agents/runner.ts
  - tests/chats.test.ts
  - src/agents/store.ts
  - web/src/pages/Team.tsx
---

## Decided
When a task ends, the agent's session for that chat, its tokens and cost, and the cost ledger line are saved first. Only then is the task marked done, stopped or failed, and only then is the agent free for another task. Anything that reacts to "done" (the Team page reloading agents, a test, the next task) finds the session and the cost already saved.

Why: the test "an agent remembers each chat on its own" failed now and then in the full suite. It waited for the task to be done and the agent to be idle, then read the agent, and the chat's session wasn't there yet. The agent used to be freed first and saved afterwards.

## Tried and ruled out
- Freeing the agent after the saves but leaving "done" where it was: the Team page reloads agents the moment a task stops running, so it could read "still working" and leave the Working light on until something else changed.
- Only making the test wait for the session: it hides the gap in one test. The page could still show a cost without the task that just ended, and a task sent straight after could start a fresh session and forget the chat.

## Watch out
- It only showed under the load of the whole suite; alone the test passed every time. A short wait placed between freeing the agent and saving made it fail on every run, which is how the cause was proven.
- The status is written inside its own try/finally so the agent is always freed, even if that write fails.

In the code: runTask in src/agents/runner.ts (the finally block); the test is in tests/chats.test.ts.
