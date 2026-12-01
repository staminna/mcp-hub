---
title: "Dashboard is white by day and near-black at night, with one blue accent and amber kept for warnings only"
author: Jorge
date: 2026-12-01
branch: feat/palette-redesign
cost: { minutes: 18, tokens: 368947 }
id: l-77e96664
scope: repo
status: active
src: agent
touches:
  - README.md
  - web/src/styles.css
  - web/src/xray.ts
  - web/index.html
  - scripts/screenshots.mjs
  - scripts/screenshots.json
  - docs/screenshots/dots.jpg
  - docs/screenshots/memories.jpg
  - docs/screenshots/editors.jpg
  - docs/screenshots/import.jpg
---

## Decided
The dashboard is white by day and near-black at night, with one accent: cobalt blue, for what you can act on and for the matrix dots. Green, amber and red only mean ok, careful and wrong. Before, amber was both the accent and the warning colour, so a link and a warning looked the same.
Every colour is a token at the top of the stylesheet, once for day and once for night; the soft backgrounds are worked out from them, so they follow the mode on their own. Text is at least 4.5:1 on its background; input borders, switches and focus rings at least 3:1.
The README shows day and night side by side: a shot in the list can ask for night.

## Tried and ruled out
Light grey input borders like most modern dashboards use: they fail the 3:1 rule for controls on white, so inputs and the off switch use a mid grey.
The same bright blue for buttons and dots in both modes: white text on it fails at night, so buttons keep the deeper blue and dots, focus rings and bars get a brighter one at night.
Reading the colours of the X-ray share card and the favicon from the page: they are saved as pictures and can't read CSS variables, so they repeat the night colours by hand.

## Watch out
The night colours are written twice (system setting, and the Night vision switch); the two blocks must stay the same.
A colour changed here must be checked for contrast again, in both modes, against every background it sits on (page, sidebar, hovered row, soft tint).
The README says directus and github are missing from the Changes page, but the demo sets their tokens, so the screenshot shows them.

In the code: web/src/styles.css (tokens at the top), web/src/xray.ts (INK), web/index.html (favicon), scripts/screenshots.mjs and scripts/screenshots.json (theme: "dark").
