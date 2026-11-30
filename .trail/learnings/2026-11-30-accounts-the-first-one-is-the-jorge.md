---
title: "Accounts: the first one is the owner, others need an invite, and the dashboard stays open until the owner exists"
author: Jorge
date: 2026-11-30
branch: feat/accounts
id: l-95f0170d
scope: repo
status: active
src: agent
touches:
  - ".dockerignore"
  - ".vscode/settings.json"
  - README.md
  - docs/screenshots/changes.jpg
  - docs/screenshots/costs.jpg
  - docs/screenshots/editors.jpg
  - docs/screenshots/find-servers.jpg
  - docs/screenshots/find-skills.jpg
  - docs/screenshots/github.jpg
  - docs/screenshots/import.jpg
---

## Decided
Registration is invite-only after the first account, which becomes the owner. Open sign-up was ruled out: the dashboard reads and writes the user's tokens. Invites are one-time codes valid 7 days, made by the owner or an admin (only the owner invites admins).
Login is required only once an account exists. Before that the API is open as it always was (this machine only), so existing installs and the test suite keep working without accounts, and the first page asks for the owner account.
Sessions are random tokens in an HttpOnly, SameSite=Strict cookie; accounts.json keeps scrypt password hashes and only SHA-256 hashes of session and invite tokens, written 0600 and gitignored. Five failed logins per name and address in 15 minutes lock that pair, in memory.
Messages from people keep from: "you" (the mention and Forget logic relies on it) and add author; approvals add decidedBy.

## Watch out
A 401 from any API call except /api/auth/* fires a "logged out" event and the app shows the login again; the login call itself must not trigger it.
README photos now need a logged-in demo: scripts/screenshots.json first photographs the owner screen, then registers the owner and three invited people through the API before the other pages.
Losing the owner's password means deleting accounts.json and creating the owner again.

In the code: src/auth/users.ts, src/server/api/auth.ts (requireLogin, authRouter), web/src/auth.tsx (AuthGate, useAuth), web/src/pages/People.tsx.
