---
title: "Typing meshora alone or with -help shows the help as a success, by rewriting the arguments before they are parsed"
author: Jorge
date: 2026-12-01
branch: chore/trail-setup
cost: { minutes: 1, tokens: 1849 }
id: l-dddf3271
scope: repo
status: active
src: agent
touches:
  - src/cli/index.ts
  - src/index.ts
  - tests/cli.test.ts
---

## Decided
`meshora` with no command and `meshora -help` (also after a command, like `meshora sync -help`) are turned into `--help` before the command line is parsed. The help goes to stdout and the exit code is 0. Jorge asked for both.

## Tried and ruled out
Giving the top-level program its own action that prints the help: with an action in place the CLI library stops reporting unknown commands, so a typo like `meshora nope` would print the help and exit 0 instead of "unknown command".
Registering `-help` as a real flag: the library only accepts one-letter short flags, and reads `-help` as `-h -e -l -p`.

## Watch out
Command groups typed without a sub-command (like `meshora memories`) still print their help with exit code 1; only the top level was asked for.
The linked `meshora` command runs the build, so a source change shows up only after compiling. With a dashboard running from the build folder, compile in place (`npx tsc`, then `npm run postbuild`) rather than a full build, which empties the folder first.

In the code: `helpArgs` in src/cli/index.ts, used by src/index.ts; test "help" in tests/cli.test.ts.
