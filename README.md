# Meshora

One list of MCP servers, synced into every editor you use, with a team of Claude agents
to work with — in a dashboard that runs on your own machine.

![Team page: agents on the left, the #team chat in the middle, the project column on the right](docs/screenshots/team.jpg)

## Screenshots

The dashboard is white by day and near-black at night. **Night vision** at the bottom of
the sidebar switches; until you pick, it follows your system setting.

| Day | Night |
|---|---|
| ![Servers, day](docs/screenshots/servers.jpg) | ![Servers, night](docs/screenshots/servers-night.jpg) |
| ![Team, day](docs/screenshots/team.jpg) | ![Team, night](docs/screenshots/team-night.jpg) |

Every page:

| | |
|---|---|
| **Team**: Claude agents in a chat, with the project they work in on the right<br>![Team](docs/screenshots/team.jpg) | **GitHub**: issues and pull requests of your projects; create, edit, comment, close, merge<br>![GitHub](docs/screenshots/github.jpg) |
| **Costs**: the agents' tokens and cost per agent, per project and per day; posts to Slack<br>![Costs](docs/screenshots/costs.jpg) | **People**: your password; for the owner and admins, who can log in, their roles, and invites<br>![People](docs/screenshots/people.jpg) |
| **First visit**: create the owner account; after that everyone logs in<br>![Create the owner account](docs/screenshots/login.jpg) | |
| **Servers**: which server goes to which editor, health, on/off, remove from the hub<br>![Servers](docs/screenshots/servers.jpg) | **Changes**: which filled dots a sync would still add or update, field names only<br>![Changes](docs/screenshots/changes.jpg) |
| **Editors**: each config file, an on/off switch per editor, sync with a confirm step<br>![Editors](docs/screenshots/editors.jpg) | **Secrets**: set, replace or remove `.env` tokens, write-only<br>![Secrets](docs/screenshots/secrets.jpg) |
| **Skills**: read and edit `SKILL.md` files in place<br>![Skills](docs/screenshots/skills.jpg) | **Memories**: read and edit memory files by project<br>![Memories](docs/screenshots/memories.jpg) |
| **Import**: pull servers in from an editor's config<br>![Import](docs/screenshots/import.jpg) | **Find servers**: the official MCP Registry and npm, page by page; running processes<br>![Find servers](docs/screenshots/find-servers.jpg) |
| **Find skills**: skills from public GitHub repos, installed into `~/.claude/skills`<br>![Find skills](docs/screenshots/find-skills.jpg) | **X-ray**: what the editors have, what you used, what it costs and what's at risk<br>![X-ray](docs/screenshots/xray.jpg) |

Screenshots use demo data: `mcp-hub.example.json` with a few editors switched off and
sample editor configs (so every kind of dot shows), six demo agents in a demo git project,
sample skills and memories. Find servers, Find skills and GitHub show public data from
npm and GitHub. They're in the day palette unless marked night.

## What it is

Every editor keeps its own list of MCP servers, in its own file and format. Meshora keeps
one list (`mcp-hub.json`) and writes it into each of them, so a server you add once works
in Claude Code, Claude Desktop, Cursor, VS Code and the rest.

- **Servers**: one list, a dot per editor showing where each server goes, health checks,
  on/off, and a preview of what a sync would change before anything is written.
- **Secrets**: tokens live in `.env`, never in the list, and never reach the browser.
- **Team**: Claude agents in a chat. Mention one to give it a task; anything that changes
  something waits for your Allow.
- **GitHub and Costs**: issues and pull requests of your projects, and what the agents
  spent per agent, per project and per day.
- **X-ray**: what your editors really have, what you used, what it costs in tokens and
  which keys are at risk.
- **Skills and memories**: find, install, read and edit them.
- **Yours**: it listens on this machine only, backs up a config before writing it, and
  never removes a server it doesn't manage.
- **Open source**: AGPL-3.0, see [Licence](#licence).

*Formerly MCP Hub. The data files keep their names (`mcp-hub.json`, `~/.mcp-hub`,
`MCP_HUB_HOME`), so an existing setup keeps working as it is.*

## Getting started

```bash
npm install
cp mcp-hub.example.json mcp-hub.json   # your server list (gitignored)
cp .env.example .env                   # your secrets (gitignored)
npm run dev -- <command>               # or: npm run build && node dist/index.js <command>
```

To type `meshora <command>` from any folder, run `npm run build && npm link` once
(`npm unlink -g meshora` undoes it). The command runs this clone's build, so run
`npm run build` again after changing the source.

Already have servers in an editor? `npm run dev -- import --from claude-code` pulls them in
and moves any tokens it finds into `.env`.

### Or run it in Docker

```bash
docker compose up -d --build   # http://localhost:3847, this machine only
```

`docker-compose.yml` builds the `meshora:1.2.0` image and keeps your data on the host:
`mcp-hub.json`, `.env`, `agents.json`, `chat/`, `knowledge/` and `workspaces/` stay in this folder (or
the one in `MCP_HUB_DATA`), so the container and `npm run dev` share them. The image holds
none of them (`.dockerignore`). The port is published on `127.0.0.1` only; change it with
`MCP_HUB_PORT`.

- **Team agents in Docker** can't read `claude login` (macOS keeps it in the Keychain). Run
  `claude setup-token` and put the token in `.env` as `CLAUDE_CODE_OAUTH_TOKEN=…`, or set
  `ANTHROPIC_API_KEY`.
- **Syncing editors from Docker**: by default sync writes into the container's own home,
  not your Mac's editors. To write the real ones, swap the `hub-home` volume for the
  `${HOME}` line in `docker-compose.yml`. Servers whose commands are Mac paths (or need
  `uvx`) won't start inside the Linux container, so health checks and agents can't use
  them; for everyday syncing, running it without Docker is simpler.

Don't use every editor? Turn off the ones you don't use (`targets disable windsurf`, or the
switch on the **Editors** page) and sync leaves their files alone.

## Commands

| Command | What it does |
|---|---|
| `list [--tag t] [--target ide] [--json]` | Servers in the hub |
| `add <name> …` / `remove` / `enable` / `disable` | Edit the hub |
| `diff [--target ide]` | What a sync would change (field names only, never values) |
| `sync [--target ide] [--dry-run]` | Write hub servers into editor configs |
| `import [--from ide]` | Pull servers from an editor config into the hub. A server already in the hub that turns up in another editor gets that editor added to its `targets` |
| `targets` | List editors: `●` on, `○` off, and whether each config file exists |
| `targets enable <ide>` / `targets disable <ide>` | Turn an editor on or off. Off editors are skipped by `sync`, `diff`, Sync all and auto-sync; their files are left as they are |
| `health [name]` | Start each server and check it answers MCP `initialize` |
| `update [names…] [--check] [--yes]` | Check npm and PyPI for newer versions of the servers your editors run, update them and stop the running copies so the editors start the new version. Asks first unless `--yes`; `--check` only shows |
| `xray [--cost] [--days n] [--json]` | What every editor on this machine has, what you used, what's at risk. Read-only, and works without an `mcp-hub.json`. `--cost` also starts each server to size its tool list |
| `discover [word] [--npm \| --running]` | Find MCP servers in the official MCP Registry, or on npm with `--npm`. Prints the first 20; add a word to narrow it down, or page through them all in the dashboard |
| `skills list \| show <name>` | `~/.claude/skills`, `~/.gemini/skills` |
| `memories list [--project p] \| show <file>` | `~/.claude/projects/*/memory` |
| `report [--days 7] [--slack]` | The Team agents' tokens and cost per agent and per project; `--slack` also posts it (needs `SLACK_WEBHOOK_URL`) |
| `serve [--port 3847] [--auto-sync \| --no-watch]` | Web dashboard at http://localhost:3847. Watches `mcp-hub.json` and `.env`: by default it reports what a sync would change and writes nothing; `--auto-sync` syncs on save, only once the config is valid |

## Dashboard

```bash
npm run build              # empties dist/, then builds the CLI and the dashboard (web/ → dist/web)
npm run dev -- serve       # http://localhost:3847
```

For working on the dashboard itself, run `npm run dev -- serve` in one terminal and
`npm run dev:web` in another, then open http://localhost:5173 (hot reload; `/api` is
proxied to the hub). The dashboard is white by day; **Night vision** at the
bottom of the sidebar switches to the near-black night palette. Until you pick, it follows the system
setting, and your pick is remembered in the browser. It's a Vite + React + TypeScript app in `web/` that shares
`src/types.ts` with the backend; `npm run typecheck:web` checks it.

**Colours.** Every colour is a token at the top of `web/src/styles.css`, once for day and
once for night; components only ever use `var(--…)`. One accent (cobalt blue) marks what
you can act on and the matrix dots; green, amber and red only mean ok, careful and wrong.
Text is at least 4.5:1 against its background and input borders, switches and focus rings
at least 3:1 (WCAG AA), in both modes. The only colours outside that file are the favicon
and the X-ray share card, which are saved as pictures and can't read CSS variables.

### Reading the Servers matrix

Each row is a hub server, each column an editor that's switched on (editors you've turned
off on the **Editors** page get no column).

![Close-up of the matrix: filled dots, dashed rings and empty dots](docs/screenshots/dots.jpg)

#### The filled dot: "the hub syncs this server to this editor"

A **filled blue dot** means one thing: this editor is in the server's `targets` in
`mcp-hub.json`, so the hub is responsible for this server in this editor's config. It's
a statement about what the hub *will write*, not about what the editor's file contains
right now.

- **Where it comes from:** the server's `targets` list. `"targets": ["claude-code",
  "cursor"]` fills those two columns; `"targets": "*"` fills every column (every editor
  that's switched on). Change it on the server's page (**Edit** → **Sync to**, where
  **Every editor** means `"*"`), with `add --targets`, or by editing `mcp-hub.json`.
- **What sync does with it:** adds the server to that editor's file if it's missing, or
  updates it if the hub's version differs. If they already match, nothing is written.
- **What it doesn't promise:** that the server is in the editor's file yet. Until you
  sync, a filled dot can point at a server the editor doesn't have, or at an older
  version of it. The **Changes** page lists exactly which filled dots are still pending
  (`+` will be added, `~` will be updated).
- **When sync skips it anyway:** a server whose `${VAR}` has no value in `.env` is held
  back and never written with a placeholder (`diff` says `would be skipped — missing in
  .env`). The dot stays filled because the server still targets the editor.

In the screenshots, `memory` targets `"*"`, so it's filled in all five columns. Claude
Code and the Claude config already have it but with older `args`, so the Changes page
shows `~ memory` (update) for them, and `+ memory` (add) for Claude Desktop, VS Code and
Cursor, whose files don't have it yet. `directus`, `github`, `my-vps` and
`local-server` are filled under Claude Code but aren't in its file yet, so each shows as
`+`; `directus` shows as `+` under Cursor too. `fetch` is filled under Claude Code and
Cursor but doesn't appear on the Changes page at all: both files already have it exactly
as the hub does, so sync has nothing to write.

![Changes page: the filled dots a sync would still add or update](docs/screenshots/changes.jpg)

#### All dot types

| Dot | Meaning | What sync does |
|---|---|---|
| **Filled** (blue) | The hub syncs this server to this editor (see above). | Adds or updates it; skips it while a `.env` var is missing. |
| **Dashed ring** (blue) | The editor's file already has this server, but its `targets` don't include the editor, so the hub doesn't manage it there. | Nothing: it's kept as "unmanaged". To manage it, add the editor to the server's targets (re-running `import` does this too), and the dot becomes filled. |
| **Empty** (grey outline) | Not in the editor's file, and the hub doesn't sync it there. | Nothing. |
| **Solid ring** (blue outline, faded row) | The server is switched off in the hub but targets this editor: it would be a filled dot when on. | Nothing while it's off. |

In the screenshot, `fetch` and `github` show a dashed ring under Claude Desktop: that file
has them, but their `targets` only list Claude Code (and Cursor). Hover a dot for a
tooltip. Matching ignores case and punctuation, so `AbletonMCP` in an editor matches the
hub's `abletonmcp`. Only server names are read from editor configs for this; values never
leave the hub.

### Adding a server

**Add server** has a paste box: paste an editor's JSON (a whole `mcpServers` block, or a
single `"name": { … }` entry, trailing commas and all). One server fills the form; several
can be added in one go.

### Team

Slack-style chats, starting with **#team**, where you work with Claude agents. Each agent is Claude
(through the [Claude Agent SDK](https://www.npmjs.com/package/@anthropic-ai/claude-agent-sdk),
using your `claude login`, no API key) with its own instructions, its own folder and only
the hub servers you tick for it.

- **New agent**: a name (you reach it as `@name`), what it does, a folder (empty gives it
  `workspaces/<name>` in the hub folder), the servers it may use, and whether it may hand
  tasks to other agents.
- **Give it a task** by mentioning it: `@researcher compare these two libraries`. Type `@`
  and a list of agents opens (arrows to move, Enter or Tab to pick, Esc to close). Its
  words, its task card (Working / Done / Failed / Stopped, with a Stop button) and its
  questions arrive live. Each day in the thread starts with a date line (Today, Yesterday,
  or the date); hover a time for the full date.
- **You approve what it does.** Every tool call except reading files waits for **Allow**,
  **Deny** or **Always allow for @agent** (remembered per agent; **Ask again** clears it).
- **Agents delegate.** An agent with delegation on gets `list_agents` and `delegate_task`:
  it hands work to the best agent and gets the answer back, at most 3 levels deep. Any
  agent can propose a new one with `create_agent`, which always waits for your Allow.
- **Several chats.** **New chat** adds another chat next to #team (give it a name, or
  leave it empty for `chat-2`, `chat-3`…) and you switch between them with the tabs. Each
  chat has its own history, and an agent remembers each chat on its own, so a side
  question doesn't fill up the memory of the main one. A tab shows a number when a
  request waits for your answer there, and a light while an agent works there.
- **Clear chat** stops that chat's tasks, empties it and wipes what agents remember of it;
  its messages are kept on disk as `chat/<chat>-<time>.jsonl`. **Delete chat** does the
  same and takes the chat off the list (#team can be cleared, never deleted).
  **Forget conversation** (on an agent's card) stops the agent, wipes its memory of every
  chat and deletes its part of them: everything it posted and your messages that mention
  only it.
- **Attach files** to a message with **Attach**, or paste a screenshot: PDF, Word (.docx),
  Markdown, text, CSV, JSON and pictures, 25 MB each, 10 a message. The agents you mention
  are told where the files are and read them themselves; a Word document also gets a
  plain-text copy, because that is what an agent can read. Files open again from the
  message, always as a download.
- **Documents it may read.** Tick knowledge base documents on an agent (see
  [Knowledge](#knowledge)) and it reads the ones a task needs. **Write “What it does” from
  them** has Claude draft the agent's description from the ticked documents, for you to
  edit: it may only read those documents, saves nothing, and costs a few cents (at most
  $0.50; the notice says how much). **Edit** on an agent's card changes all of this later.
- **Each agent works on its own branch.** When its folder is a git repo, it gets its own
  worktree on `meshora/<name>` (in the hub's `worktrees/`), made on its first task and
  reused after that. It never edits your checkout or another agent's files, and its
  commits wait on its branch for you to review, merge or open a pull request from. Turn
  it off per agent (**Work on its own branch**) to have it work in the folder itself. The
  project column lists each agent's branch with its commits and uncommitted files.
- **Spending caps.** A task stops at **$2** (the agent says so in #team), and an agent
  starts no new task once it has spent **$10** today. Change both per agent with
  **Change caps** on its card; the card shows today's spend against the cap. Costs are
  Claude's own estimates.
- One task per agent at a time; a task stops after 30 turns.
- Stored in the hub folder, gitignored: `agents.json`, `chat/` (the latest 1000 messages
  of each chat, old ones, and attachments in `chat/files/`), `knowledge/`, `workspaces/`,
  `worktrees/` and `usage/` (the cost ledger).
  Removing an agent leaves its worktree and branch, which may hold its work. After a
  restart, nothing is running or waiting.

**The project column** (right of #team, below it on narrow screens) shows the folder the
agents work in; pick another from the list (the Meshora folder and every agent's folder):

- **Repository**: branch and its upstream, changed files, commits to push or pull, the
  last commit, recent branches, and the GitHub repo when `origin` is on GitHub.
- **In progress**: tasks agents are running here, approvals waiting for you, and the
  repo's open pull requests and issues.
- **Context and tokens**: per agent, how much conversation it carries into its next task
  (its context), the tokens it has used and what that cost, with a total. "fresh" means
  it starts its next task without memory.
- **Status**: who Meshora is signed in to GitHub as, and how many agents are working.

### Knowledge

Documents your agents can read: PDF, Word (.docx), Markdown and text, up to 25 MB each.

- **Add documents** on the Knowledge page, once. Then tick a document on each agent that
  may read it (New agent, or **Edit** on its card, on the Team page). The page lists which
  agents read each document.
- An agent is told where its documents are and opens the ones a task needs, so a long
  handbook costs nothing until it is used. PDFs are read as they are; a Word document is
  read from a plain-text copy made when you add it (one that holds no text is refused).
- **Remove** deletes the document and unticks it on its agents.
- Documents stay on this machine, in `knowledge/` in the hub folder (gitignored, and kept
  out of the Docker image). Only the kinds above are taken, a file must be what its name
  says, and nothing uploaded is ever run.

### Accounts

People log in to use the dashboard.

- **The first account is the owner.** On a fresh Meshora the first page asks for it. Until
  it exists the dashboard works as before (this machine only); from then on every page
  and API call needs a login, except the login itself.
- **Others join with an invite.** The owner or an admin makes one on the **People** page:
  a link with a code, for one person, valid 7 days, shown only once. Nobody can sign up
  without one.
- **Roles:** the owner manages everyone and can't be changed or removed; admins manage
  members and invite members; members use everything else. Switching someone off or
  removing them ends their sessions at once.
- **In #team** your messages show as "You" and other people's with their username;
  Allow and Deny cards show who answered.
- **Security:** passwords are hashed with scrypt; a session is a random token kept in a
  cookie scripts can't read (`HttpOnly`) and other sites don't send (`SameSite=Strict`;
  `Secure` behind HTTPS), for 30 days. Only hashes of sessions and invites are stored, in
  `accounts.json` in the hub folder (gitignored, readable by you only). After 5 wrong
  passwords for a name from one address, it waits 15 minutes.
- Forgot the owner's password? Stop Meshora, delete `accounts.json`, start it and
  create the owner again (agents, chat and settings are kept).

### Costs

What the Team agents spent, like the X-ray but for agents: total cost, tokens and tasks
for the last 7, 30 or 90 days (with the change on the period before), a bar per day, and
tables per agent (with its share) and per project (which agents worked there).

- Every finished task adds a line to `usage/tasks.jsonl` in the hub folder (gitignored):
  when, which agent, its project folder, tokens read and written, and cost. Tasks from
  before this was added aren't in it. Costs are Claude's own estimates.
- **Slack** (free on every Slack plan): create a Slack app with an **Incoming Webhook** for
  a channel, and add its URL as `SLACK_WEBHOOK_URL` on the Secrets page. Then **Post the
  last 7 days now**, or switch on **Every Monday at 9:00** to post the previous week
  while Meshora runs (or the first time it runs after that). Only a `hooks.slack.com`
  address is accepted, only the numbers are sent, and the URL never reaches the page.
- From a terminal or a cron job: `meshora report --slack`.

### GitHub

Issues and pull requests of your projects' GitHub repos, of every repo your account can
reach, or of any repo you type as `owner/name`. The dropdown lists your projects' repos
first, then all the others (your own, ones shared with you and your organisations', the
most recently pushed first, up to 1,000); the box next to it suggests the same repos as
you type.

- **Issues**: list (open, closed, all), create, edit title and description, comment,
  close, reopen, and delete (deleting needs admin rights on the repo; it asks first).
- **Pull requests**: list, open one (pick the branch, the base and whether it's a draft),
  see its files, additions and whether it can merge, edit, comment, close, reopen, and
  **merge** (squash, merge commit or rebase; it asks first). Drafts can't be merged.
- **Signing in**: `GITHUB_TOKEN` (or `GH_TOKEN`) from `.env`, set on the Secrets page; else
  from the environment; else your GitHub CLI login (`gh auth login`). The token stays on
  the server: the page only learns who you're signed in as.
- Everything you do here goes to GitHub straight away.

### X-ray

The X-ray looks at the machine, not at the hub: it reads every editor's config file
directly, so it works before you've made an `mcp-hub.json`. It answers four questions.

| Question | How it's answered |
|---|---|
| What do my editors have? | Every server in every editor's file, with the editors that hold it |
| What did I actually use? | Tool calls per server in Claude Code's own session files, last 30 days (`--days`). A call repeated in a resumed session counts once |
| What does it cost? | On request, each server is started and asked for its tool list; the size of that list is turned into tokens at four characters each. An estimate |
| What's at risk? | Keys in `mcp-hub.json`; editor files with keys that other users of the Mac can read; keys in a project's `.mcp.json`, `.cursor/mcp.json` or `.vscode/mcp.json`, flagged when git tracks the file |

- **It only reads.** Names and counts leave the hub process; key values and session
  content never do. Only Claude Code's sessions are read, so use in other editors isn't
  counted.
- **Fixes are one click each** and are things the hub already does safely: close a file to
  other users, move keys from `mcp-hub.json` to `.env`, review what a sync would change.
- **Keys in a project file** (`.mcp.json`, `.cursor/mcp.json`, `.vscode/mcp.json`):
  "Move keys to .env" replaces each with a reference (`${VAR}` for Claude Code,
  `${env:VAR}` for Cursor and VS Code), puts the value in a `.env` next to it that git
  ignores, and backs the file up in `~/.mcp-hub/backups/projects`. Cursor and VS Code
  load that `.env` themselves for servers started by a command; Claude Code takes the
  variables from the environment it starts in. If git already had the file, the old keys
  are in its history: replace them at each service.
- **It doesn't remove servers.** Switching a server off in the hub stops it being synced;
  an editor that already has it keeps it until you take it out of that editor's file.
- **The card** ("Copy as text", "Download card") carries numbers only: no server names,
  paths or keys.

### Updating servers

**Update servers** (on Servers and X-ray, or `update` in a terminal) checks each server
your editors start from a package:

| How it starts | Newer version from | What an update does |
|---|---|---|
| `npx pkg@1.2.3` (pinned, in the hub) | npm | changes the pin in `mcp-hub.json` and syncs |
| `npx pkg` (not pinned) | npm, against the copy in npx's cache | removes the outdated copy, so the next start fetches the latest |
| `uvx pkg` | PyPI, against uv's cache | `uv cache clean pkg` |
| `uvx pkg==1.2.3` (pinned, in the hub) | PyPI | changes the pin and syncs |

Before changing anything it stops the copies of that server running now, so each editor
starts the new version; some editors only do that when you reconnect the server (Claude
Code: `/mcp`). A server pinned in an editor's file but not in the hub is reported, not
changed. Servers run from a local path, a binary or a URL have nothing to update.

**Remove** on the Servers page (and on a server's own page) takes the server out of
`mcp-hub.json` after a second click. Editors that already have it keep their copy, because
sync never removes anything from an editor.

**Find servers** opens on *MCP Registry*: the official public registry
(`registry.modelcontextprotocol.io`) is the hub's list of public servers, 100 at a time,
with a search box (try `modelcontextprotocol` for the reference servers). *Search npm* does
the same over npm, 250 at a time. Those are the most each source gives in one request.
*Running on this Mac* lists MCP processes already running.

"Use this" opens the Add form filled in: an npm, PyPI or Docker package becomes `npx`,
`uvx` or `docker run`, a remote server becomes its URL plus the headers it says it
requires, and the variables or keys it needs go in as `${NAME}` references for you to set
under Secrets. Nothing is added until you save.

### Remote servers that need a key

A server reached by URL can have `headers`, written like `env`:

```json
{
  "id": "acme",
  "transport": "streamable-http",
  "url": "https://acme.example/mcp",
  "headers": { "Authorization": "Bearer ${ACME_KEY}" }
}
```

- The key itself lives in `.env` (`ACME_KEY=…`), set on the **Secrets** page. Sync and the
  health check fill it in; a server whose key isn't set yet is held back, never written
  with the placeholder.
- In the Add and Edit forms it's the **Headers** box, one `Name: value` per line. A key
  typed or pasted there is moved to `.env` when you save, as `<SERVER>_<HEADER>`.
- From the MCP Registry, only headers a server marks as required are filled in. Add an
  optional one by hand if you want to use a key instead of signing in.
- `import` keeps the headers an editor already has, so a later sync doesn't write the
  server back without its key.
- Editors get `"headers"` next to `"url"`. Claude Desktop, which only runs commands, gets
  them as `--header "Name: value"` on the `mcp-remote` bridge.

**Find skills** has one tab per public GitHub repo (`anthropics/skills`,
`obra/superpowers`, `vercel-labs/agent-skills`, `huggingface/skills`, `openai/skills`,
`ComposioHQ/awesome-claude-skills`), 60 skills a page. It lists every skill in the repo and installs one by copying its folder into `~/.claude/skills`; the skill then
shows up on the Skills page. The built-in repos are in `src/content/skillRepos.ts`. Paste
a GitHub link in the box at the top to go beyond them: **Add repo** puts a public repo on
the list as a tab of its own (kept in `skill-repos.json`), and **Import skill** installs
the one skill a link points at, such as
`https://github.com/owner/name/tree/main/skills/pdf` (a link to a repo that holds a single
skill works too). Importing puts the skill's repo on the list first, so the rules below
hold for it as well.

The dashboard listens on `127.0.0.1` only (`--host` to change that, with a warning),
rejects requests for other host names, and refuses changes coming from other websites.

## Targets

`claude-code` (`~/.claude.json`, the file Claude Code reads), `claude-desktop`
(`~/Library/Application Support/Claude/claude_desktop_config.json`, the file Claude Desktop
reads), `claude-mcp` (`~/.claude/mcp_config.json`), `claude-settings`, `vscode`,
`windsurf`, `cursor`, `gemini`.

A target is an app that reads its list of MCP servers from a file. Docker MCP and Unity MCP
are MCP servers themselves, so they belong in the hub as servers, not here. (`docker` and
`unity` used to be targets; an old config that still names them keeps working and they're
ignored.)

A server is synced only to the targets in its `targets` list (`"*"` means every editor
that's on), and only to editors that are switched on. Switched-off editors are stored in
`mcp-hub.json`:

```json
"settings": { "disabledTargets": ["windsurf", "cursor", "gemini"] }
```

Everything is on by default, so new editors show up on. A typo in this list (or anywhere
else) is caught before an auto-sync writes anything.

## Safety rules (built in)

- **Sync never removes anything.** Servers in an editor's config that the hub doesn't
  manage are kept (`diff` shows them as "unmanaged"). Disabled hub servers are left as-is.
  To remove a server from an editor, edit that editor's config.
- **Secrets live in `.env`** (gitignored), referenced as `${VAR}` in `mcp-hub.json`
  (committed). Sync and health resolve them; a server with a missing var is **skipped**,
  never written with a placeholder. The same goes for a remote server's `headers`.
  `import`, and adding or editing a server in the dashboard, move detected secrets to `.env`
  automatically.
  See `.env.example` for the variable names.
- **Sync refuses to run from an empty hub** (e.g. `mcp-hub.json` not found).
- **Editors you turn off are never written**, not even with `sync --target <ide>`; turn
  them back on first. `sync --dry-run --target <ide>` still previews them.
- Every write is preceded by a backup in `~/.mcp-hub/backups` and done atomically.
- Sync only replaces the server list in an editor's file. Every other key (Claude Code's
  state in `~/.claude.json`, `permissions` in Claude settings, Gemini's `ui`…) is kept,
  and a file that can't be parsed is never written.
- `deploy` (SSH or Kubernetes) merges the same way, fills in `${VAR}` values, and skips
  servers with missing vars. Kubernetes gets a **Secret** (not a ConfigMap), sent to
  `kubectl` on stdin; mount it with `volumes[].secret.secretName`.
- **Tokens stay private.** New editor configs, `.env` and backups are created `0600`
  (folders `0700`); existing files keep their permissions; symlinks are written through.
  Secrets are write-only in the dashboard: names and status go out, values never do, and
  the Changes page gets field names only.
- **Agents only get the servers you tick**, with `${VAR}`s filled from `.env` like sync
  (a server with a missing variable is left out and the agent says so). Nothing else gets
  in: no settings from `~/.claude` or the project, no other MCP config or plugin servers,
  no claude.ai connectors from your login, no skills and no auto-memory. The agents API and the live stream send
  server ids, never `.env` values.
- Skills/memories: only existing `.md` files inside those folders can be edited.
- **Find skills only downloads from the repos on its list**: the built-in ones and the
  public GitHub repos you added, also when a skill is imported from a link (its repo joins
  the list first). Nothing else is ever fetched: no other site, no zip. It never replaces a skill you already have, never runs what it copies,
  and refuses a skill that holds symlinks, submodules, more than 300 files or 20 MB. A
  skill can still bring scripts that Claude may run later, so read it first. GitHub allows
  60 anonymous requests an hour; each repo's list is kept for 10 minutes to stay under it.
- Everything from the MCP Registry is treated as untrusted text: links are http(s) only,
  and a package whose name could pass as a command flag gets no "Use this" button.
- Once the owner account exists, the dashboard needs a login (see **Accounts**). It still
  listens on this machine only; to reach it from elsewhere, put it behind HTTPS.
- GitHub calls go only to `api.github.com`, for an `owner/name` that's checked first, and
  only with the fields each action needs. The token is never sent to the browser.
- The hub folder (`mcp-hub.json`, `.env`) is this project when you run from a clone, and
  `~/.mcp-hub` when the hub is installed as a package; override with `MCP_HUB_HOME`.
- Always run `diff` before `sync`.

## Tests

```bash
npm test                # 647 tests (backend + dashboard)
npm run test:coverage   # same, with coverage; fails below 95% on any metric
```

| Statements | Branches | Functions | Lines |
|---|---|---|---|
| 99.2% | 97.6% | 98.2% | 99.8% |

Building and testing from a clone need Node 22.12 or newer (Vite 8 and Vitest 5); the built
`meshora` command itself runs on Node 20.

Coverage includes the CLI, API server, sync, adapters, health, discovery, deploy and the
dashboard (`web/`, run in jsdom). Tests never touch your real configs:
`tests/setup.ts` points `HOME` and the hub folder at a fresh temp folder before any code
loads, and `tests/isolation.test.ts` fails the run if any path escapes it. SSH, kubectl,
npm, the MCP Registry and GitHub are faked; health checks start real `node` processes and a
local HTTP server.
The HTML report is written to `coverage/`.

**CI**: `.github/workflows/ci.yml` runs the type checks, the build and the tests with coverage
on Linux for every push to `main` and every pull request.

## Licence

Meshora is open source under the [GNU Affero General Public License, version 3](LICENSE)
(`AGPL-3.0-only`). Copyright (C) 2026 Jorge Domingues Nunes.

In short (the licence text is what counts):

- You may use it, read it, change it and pass it on, at home or at work, for free.
- If you pass it on, or let other people use a version you changed over a network, they
  get its source under this same licence.
- It comes with no warranty.

Changes from other people are welcome. They need the
[contributor agreement](CONTRIBUTING.md#contributor-agreement): you keep your copyright,
and the author may also release your change under other terms.

Team agents run on the [Claude Agent SDK](https://www.npmjs.com/package/@anthropic-ai/claude-agent-sdk),
which belongs to Anthropic and is not open source. So that Meshora may still be shipped
together with it, for example in the Docker image:

> **Additional permission under GNU AGPL version 3 section 7**
>
> If you modify this Program, or any covered work, by linking or combining it with the
> Claude Agent SDK (the npm package `@anthropic-ai/claude-agent-sdk`) (or a modified
> version of that library), containing parts covered by the terms of Anthropic's legal
> agreements for that SDK, the licensors of this Program grant you additional permission
> to convey the resulting work.
