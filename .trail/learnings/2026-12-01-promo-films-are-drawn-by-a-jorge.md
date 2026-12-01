---
title: "Promo films are drawn by a page that can show any moment, photographed frame by frame, with a voice that runs on this Mac"
author: Jorge
date: 2026-12-01
branch: chore/trail-setup
cost: { minutes: 1, tokens: 2946 }
id: l-9ac25761
scope: repo
status: active
src: agent
---

## Decided
The LinkedIn films (30 s and 60 s, square, day colours) are made from the video folder: one script file holds every line and what is shown beside it; a voice model on this Mac (Kokoro, British female) speaks the lines; a page draws the film at any moment asked for; headless Chrome photographs each frame and ffmpeg joins them with the narration. Scene lengths come from the measured length of each spoken line. Jorge chose the square shape, the day palette, the local voice (so the script never leaves the machine) and typed prompts with streamed answers.
The page uses the dashboard's own stylesheet, so the films follow the palette. Pictures of the dashboard come from the same throwaway demo as the README, taken at twice the pixels.

## Tried and ruled out
- Changing the README screenshot script to take bigger pictures: Jorge declined that edit, so the films have their own.
- Animations that run on a clock: a frame has to be drawable on its own, so everything is worked out from the time asked for.
- Clicking "Measure cost" on the demo's X-ray: it starts real servers downloaded from npm with the hub's environment, GitHub login included. The films show X-ray without it.
- An online voice: the script would leave the machine.

## Watch out
- Read the GitHub login before the home folder is switched to the demo: written on the same line, the shell switches home first and the login comes back empty ("Not connected").
- The demo's seeded approval is already answered and a starting hub turns any waiting one into "denied". The films' launcher starts the hub and asks from inside it, so Allow / Deny shows.
- A close-up wider than about 600 page pixels can't be read on a phone.
- The films say "open source". The repo had no licence file when they were made.

In the code: video/script.json, voice.py, film.js, render.mjs, shots.mjs, demo-live.mjs, demo-extras.sh.
