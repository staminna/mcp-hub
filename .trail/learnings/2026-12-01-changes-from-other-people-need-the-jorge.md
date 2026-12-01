---
title: "Changes from other people need the contributor agreement, accepted with a tick in the pull request"
author: Jorge
date: 2026-12-01
branch: chore/trail-setup
cost: { minutes: 6, tokens: 30479 }
id: l-f1bb07dd
scope: repo
status: active
src: agent
touches:
  - Dockerfile
  - LICENSE
  - README.md
  - package-lock.json
  - package.json
  - CONTRIBUTING.md
  - ".github/pull_request_template.md"
---

## Decided
Jorge asked for a contributor agreement on 1 Dec 2026, so that a paid edition can include other people's changes. It is a short text in the contributing guide: the contributor keeps their copyright and gives the owner the right to release the change under any terms. They accept by ticking a box in the pull request. The owner's own changes need none.

## Tried and ruled out
- A sign-off line on each commit (the "certificate of origin" many projects use): it only says the change is theirs to give. It doesn't allow releasing it under other terms.
- A bot that blocks merging until someone signs: an outside app to install and trust. Worth it once outside pull requests are common.

## Watch out
- Nothing enforces the tick. Before merging a pull request from anyone else, look for it. If it is missing, ask, and don't merge.
- A pull request opened from the command line or by an agent doesn't get the template, so the box is absent, not unticked.
- Changing the agreement's text means a new version number: people agreed to the version they ticked.
- Nobody with legal training has reviewed the text.

In the code: CONTRIBUTING.md, .github/pull_request_template.md, the Licence section of README.md.
