---
title: "Changes to the agents file take turns, and the file is written in one move"
author: Jorge
date: 2026-12-01
branch: chore/trail-setup
cost: { minutes: 54, tokens: 593154 }
id: l-c2ed7f60
scope: repo
status: active
src: agent
touches:
  - scripts/screenshots.mjs
  - video/chrome.mjs
  - video/shots.mjs
  - video/shots.json
  - video/script.json
  - video/voice.py
  - video/demo-live.mjs
  - video/demo-extras.sh
  - video/film.css
  - video/film.html
---

## Decided
Every change to the saved agents (make one, change one, add a task's cost, remove one) now waits its turn inside the hub, and the file is written beside the old one and moved over it. Before, each change read the whole file, changed one agent and wrote it all back with nothing ordering them: two agents ending a task in the same few milliseconds could erase each other's saved session or cost, which the daily spending cap counts on.

## Tried and ruled out
- Copying the write queue the cost ledger and the chat use: there a failed write stops every later one. Here a change fails by design (a name that's taken, no such agent), so a failure must not hold up the next change.
- Keeping agents in memory, as accounts are: tests and people edit the file by hand, and it would make two hubs on one folder worse.
- Making plain reads wait too: not needed. With the move, a read always finds a whole file, from before or after a change.

## Watch out
- Not solved: two hub processes on the same folder (two serves, or Docker next to a local one). The file can't be torn any more, but the last writer still wins. That needs a lock file.
- A store function must never call another one from inside its turn: it would wait for itself forever.
- A new agents file is now created private (0600); one that exists keeps its mode.
- Two read-then-change pairs stay outside the turn, each needing two human clicks on one agent within milliseconds: "Always allow" in a task, and removing a document from the knowledge base.

In the code: inTurn and saveAgents in src/agents/store.ts; writeFilePrivate in src/fs/private.ts; the two tests in "agent store" in tests/agents.test.ts.
