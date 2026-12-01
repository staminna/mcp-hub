---
title: "Meshora is open source under AGPL-3.0, with an extra permission for the Claude Agent SDK"
author: Jorge
date: 2026-12-01
branch: chore/trail-setup
cost: { minutes: 16, tokens: 232810 }
id: l-759399c4
scope: repo
status: active
src: agent
touches:
  - ".dockerignore"
  - video/chrome.mjs
  - video/demo-extras.sh
  - video/demo-live.mjs
  - video/film.css
  - video/film.html
  - video/film.js
  - video/linkedin-post.md
  - video/render.mjs
  - video/script.json
---

## Decided
Meshora is licensed AGPL-3.0 (that version only). Jorge chose it on 1 Dec 2026, over Apache 2.0, which he had picked first, and over a source-available licence. Why: the launch films and post say "open source", and the plan is a paid hosted product. No open-source licence can forbid others from selling; AGPL is the strongest one that still counts as open source. Anyone who hosts or passes on a changed Meshora must publish the changes, and only the copyright holder can sell it under other terms.
The copyright holder is written "Jorge Domingues Nunes", in full. Jorge corrected the short form.
The README carries an extra permission (AGPL section 7, in the FSF's own wording) to ship Meshora together with the Claude Agent SDK, which belongs to Anthropic and is not open source. The Docker image carries the licence file.

## Tried and ruled out
- Apache 2.0 or MIT: anyone could run a closed, paid Meshora from the code.
- FSL or Elastic 2.0: they do forbid a competing paid service, but are not open source, so the films and post would have to say "source available".
- Putting the extra permission inside the licence file: GitHub only recognises the licence when that file is the unchanged text.
- A README line offering a commercial licence: not asked for. It is Jorge's to add.

## Watch out
- Before taking code from anyone else, get their agreement that it may also be released under other terms (a contributor agreement). Without it a paid edition can't include their code.
- A released version stays AGPL for good. Later versions can move to another licence only while Jorge owns all the code.
- Some companies ban AGPL tools. A commercial licence is the usual answer.
- Nobody with legal training has reviewed this.

In the code: LICENSE, the "Licence" section of README.md, the license field in package.json and package-lock.json, the last COPY in Dockerfile.
