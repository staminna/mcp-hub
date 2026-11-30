---
title: "The agents' cost report reads a per-task ledger, and Slack gets it only through an incoming webhook"
author: Jorge
date: 2026-11-30
branch: feat/cost-report
id: l-66033052
scope: repo
status: active
src: agent
touches:
  - ".dockerignore"
  - ".env.example"
  - ".vscode/settings.json"
  - README.md
  - docs/screenshots/changes.jpg
  - docs/screenshots/costs.jpg
  - docs/screenshots/editors.jpg
  - docs/screenshots/find-servers.jpg
  - docs/screenshots/find-skills.jpg
  - docs/screenshots/github.jpg
---

## Decided
Each finished task appends one line (agent, its project folder, tokens, cost) to usage/tasks.jsonl in the hub folder; the Costs page, `meshora report` and Slack all add up from it. The per-agent totals in agents.json can't be split by week or project, so they aren't used for the report.
Slack goes through an incoming webhook, which needs no bot or token: SLACK_WEBHOOK_URL in .env, accepted only as a hooks.slack.com address, never sent to the page. The weekly post runs from the dashboard process: it checks every hour and posts the 7 days before today once per ISO week, from Monday 9:00 or the first run after; the week it posted is kept in usage/report.json.

## Watch out
A weekly check still running when its test ends can finish during the next test and write report.json there; the timer test lets it finish before it ends.
Headless Chrome takes the system language, so dates in screenshots came out in Portuguese; scripts/screenshots.mjs sets en-US.

In the code: src/agents/ledger.ts (recordTask, buildReport, reportText), src/report/slack.ts, src/server/api/report.ts, src/cli/commands/report.ts, web/src/pages/Costs.tsx.
