---
title: "After a forced audit fix, the React build plugin moves with Vite and the tests are split in two sets"
author: Jorge
date: 2026-12-01
branch: chore/trail-setup
cost: { minutes: 5, tokens: 61068 }
id: l-b710873c
scope: repo
status: active
src: agent
touches:
  - ".github/pull_request_template.md"
  - CONTRIBUTING.md
  - README.md
  - vitest.config.ts
  - package.json
---

## Decided
On 1 Dec 2026 Jorge ran `npm audit fix --force`, which jumped Vite from 5 to 8 and Vitest and its coverage tool from 2 to 5. Three things were needed to finish it:
- The React plugin for Vite had to go from 4 to 6. Version 4 only accepts Vite up to 7, and that mismatch is what made the next `npm audit fix` stop with ERESOLVE.
- Vitest no longer has the setting that picked a browser-like page for the dashboard's tests by folder. The tests are now two named sets, hub (Node) and web (jsdom), which share everything else. Without this, all 169 dashboard tests fail with "document" missing.
- The last warning (qs) stayed after `npm audit fix` although it said a fix was available. The copy came from Express 4.22.1, which pins an old qs. `npm update express` moved it to 4.22.3 and the audit was clean.

## Tried and ruled out
- `--legacy-peer-deps`, as the error suggests: it hides the mismatch and leaves a plugin that isn't made for this Vite.

## Watch out
- Building and testing from a clone now need Node 22.12 or newer. The built command still runs on Node 20.
- The new coverage tool counts a little lower (99.2 / 97.6 / 98.2 / 99.8 against 99.9 / 98.7 / 99.4 / 99.9) for the same tests. The 95% floor still holds.
- All of these warnings were in build and test tools, none in what Meshora ships, apart from qs.

In the code: vitest.config.ts, package.json.
