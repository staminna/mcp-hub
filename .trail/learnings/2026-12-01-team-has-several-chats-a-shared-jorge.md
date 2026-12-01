---
title: "Team has several chats, a shared knowledge base, attachments, and a skill import from a GitHub link"
author: Jorge
date: 2026-12-01
branch: chore/trail-setup
cost: { minutes: 38, tokens: 500438 }
id: l-7cb1e876
scope: repo
status: active
src: agent
touches:
  - src/server/api/github.ts
  - src/agents/files.ts
  - src/agents/chat.ts
  - src/agents/draft.ts
  - src/server/api/agents.ts
  - src/content/skillRepos.ts
  - web/src/pages/Team.tsx
---

## Decided
Jorge chose each of these on 1 Dec 2026:
- New chat adds another chat next to #team; it no longer clears. Each chat has its own history and its own agent memory. Clearing and deleting are separate buttons, and #team can only be cleared.
- The knowledge base is one shared library. A document is uploaded once and ticked per agent. The agent is told where its documents are and opens them itself; nothing is pasted into its instructions.
- A button has Claude draft "What it does" from the ticked documents. It may read only those documents, saves nothing, and is capped at half a dollar.
- Importing one skill takes a GitHub link only. The link's repo joins the saved list first, then the usual install runs, so every earlier rule still holds. This relaxes the earlier "no install straight from a link" without accepting other sites.
- The GitHub page lists every repo the signed-in account can reach, after the projects' own.

## Tried and ruled out
- A package for reading Word or PDF files: a Word file is a zip, read with the built-in unpacker, and gets a plain-text copy; PDFs and pictures are left for the agent to read itself.
- A form-upload package: the file is the request body and its name is in the address.
- A skill at the top level of a repo: an existing test says a skill is a folder, so it stays unsupported.
- Recording draft costs in the cost ledger: a draft belongs to no agent or project.

## Watch out
- A stream listener in the Team page must not return a promise: the test helper wraps it in React's act, and a returned promise breaks every later test in the file.
- An agent runs one task at a time across all chats; the "busy" notice lands in the chat that asked.
- Attachments stay on disk after a chat is cleared or deleted, like the archived messages.
- The running hub keeps the old routes in memory. After a build, restart it, or the Team page cannot load its list of chats.

In the code: src/agents/chat.ts, files.ts, draft.ts, runner.ts, store.ts; src/server/api/agents.ts, knowledge.ts; src/server/upload.ts; importSkill in src/content/skillRepos.ts; web/src/pages/Team.tsx, Knowledge.tsx, GitHub.tsx, FindSkills.tsx; tests/chats.test.ts, tests/files.test.ts.
