#!/bin/bash
# Builds a throwaway Meshora demo: example servers, sample editor files, skills, memories,
# two agents working in a demo git project, and a #team conversation. Never the real hub.
set -e
REPO="$1"                       # the Meshora checkout
D="$2"                          # where to build the demo
mkdir -p "$D"
cd "$D"
H="$D/home"; B="$D/hub"; P="$H/code/web-app"
mkdir -p "$H/.claude/skills/pdf" "$H/.claude/skills/release-notes" "$H/.claude/projects/-Users-you-web-app/memory" \
  "$H/Library/Application Support/Claude" "$H/.cursor" "$B/chat" "$P"

python3 - "$REPO" "$B" <<'PY'
import json, sys
repo, hub = sys.argv[1], sys.argv[2]
c = json.load(open(f"{repo}/mcp-hub.example.json"))
c.setdefault("settings", {})["disabledTargets"] = ["claude-settings", "windsurf", "gemini"]
json.dump(c, open(f"{hub}/mcp-hub.json", "w"), indent=2)
PY
printf 'DIRECTUS_TOKEN=demo-not-a-real-token\nSTRIPE_API_KEY=\n' > "$B/.env"

# Editor files that make every kind of dot show
echo '{"mcpServers":{"fetch":{"command":"uvx","args":["mcp-server-fetch"]},"memory":{"command":"npx","args":["@modelcontextprotocol/server-memory"]}}}' > "$H/.claude.json"
echo '{"mcpServers":{"memory":{"command":"npx","args":["@modelcontextprotocol/server-memory"]}}}' > "$H/.claude/mcp_config.json"
echo '{"mcpServers":{"fetch":{"command":"uvx","args":["mcp-server-fetch"]},"github":{"command":"npx","args":["-y","@modelcontextprotocol/server-github"]}}}' > "$H/Library/Application Support/Claude/claude_desktop_config.json"
echo '{"mcpServers":{"fetch":{"command":"uvx","args":["mcp-server-fetch"]}}}' > "$H/.cursor/mcp.json"

cat > "$H/.claude/skills/pdf/SKILL.md" <<'MD'
---
name: pdf
description: Read, fill and merge PDF files.
---
# PDF

Use this skill to extract text and tables from PDFs, fill forms and merge files.
MD
cat > "$H/.claude/skills/release-notes/SKILL.md" <<'MD'
---
name: release-notes
description: Write release notes from the commits since the last tag.
---
# Release notes

List the commits since the last tag, group them by feature and fix, and write short notes.
MD
cat > "$H/.claude/projects/-Users-you-web-app/memory/testing.md" <<'MD'
---
name: tests-use-a-throwaway-database
description: Tests run against a throwaway database, never the dev one
---
Tests create their own database and drop it afterwards.
MD
echo '- [Tests use a throwaway database](testing.md) — never the dev one' > "$H/.claude/projects/-Users-you-web-app/memory/MEMORY.md"

# A demo project: a git repo whose origin is a public GitHub repo
cd "$P"
git init -q -b main
git config user.name "Demo"; git config user.email "demo@example.com"
echo "# web-app" > README.md; git add .; git commit -qm "Start the web app"
git checkout -qb feat/search; echo "search" > search.md; git add .; git commit -qm "Add search page"
git checkout -qb fix/login main; git checkout -q feat/search
echo "draft" > notes.md
git remote add origin https://github.com/modelcontextprotocol/servers.git

mkdir -p "$H/code/api" && cd "$H/code/api" && git init -q -b main && git config user.name Demo && git config user.email demo@example.com && echo api > README.md && git add . && git commit -qm "Start the API"
cat > "$B/agents.json" <<JSON
[
 {"id":"ana","name":"Ana","instructions":"Researches libraries and summarises what she finds, with links.","servers":["fetch"],"cwd":"$P","allowedTools":[],"canDelegate":true,"sessionId":"demo","usage":{"tasks":4,"inputTokens":182400,"outputTokens":9100,"costUsd":0.71,"context":23800}},
 {"id":"dev","name":"Dev","instructions":"Writes and fixes code in the web app, with tests.","servers":["github","memory"],"cwd":"$P","allowedTools":["Edit"],"canDelegate":false,"sessionId":"demo2","usage":{"tasks":2,"inputTokens":96300,"outputTokens":14200,"costUsd":0.52,"context":41200}},
 {"id":"rita","name":"Rita","instructions":"Reviews pull requests for bugs, security and missing tests.","servers":["github"],"cwd":"$P","allowedTools":[],"canDelegate":false,"sessionId":"demo3","usage":{"tasks":3,"inputTokens":64100,"outputTokens":3900,"costUsd":0.24,"context":18600}},
 {"id":"leo","name":"Leo","instructions":"Keeps the README and the docs in step with the code.","servers":[],"cwd":"$P","allowedTools":[],"canDelegate":false,"usage":{"tasks":1,"inputTokens":12800,"outputTokens":2100,"costUsd":0.06,"context":0}},
 {"id":"sam","name":"Sam","instructions":"Designs screens and checks contrast, spacing and mobile layouts.","servers":["fetch"],"cwd":"$P","allowedTools":[],"canDelegate":false},
 {"id":"maya","name":"Maya","instructions":"Runs the API: deploys, logs and database migrations.","servers":["my-vps"],"cwd":"$H/code/api","allowedTools":[],"canDelegate":true,"sessionId":"demo4","usage":{"tasks":5,"inputTokens":210500,"outputTokens":8800,"costUsd":0.83,"context":30200}}
]
JSON
T=$(date -u +%Y-%m-%d)
Y=$(date -u -v-1d +%Y-%m-%d)
cat > "$B/chat/team.jsonl" <<JSONL
{"id":"1","at":"${Y}T09:12:00.000Z","from":"you","kind":"text","text":"@ana which search library fits a small React app?"}
{"id":"2","at":"${Y}T09:12:05.000Z","from":"ana","kind":"task","by":"you","text":"which search library fits a small React app?","status":"done"}
{"id":"3","at":"${Y}T09:13:40.000Z","from":"ana","kind":"text","taskId":"2","text":"MiniSearch: 7 kB, no server, fuzzy matching. Fuse.js is simpler but slower on 10k+ items."}
{"id":"4","at":"${T}T08:30:00.000Z","from":"you","kind":"text","text":"@dev add MiniSearch to the search page on feat/search"}
{"id":"5","at":"${T}T08:30:02.000Z","from":"dev","kind":"task","by":"you","text":"add MiniSearch to the search page on feat/search","status":"done"}
{"id":"6","at":"${T}T08:31:10.000Z","from":"dev","kind":"text","taskId":"5","text":"Reading the search page and its tests first."}
{"id":"7","at":"${T}T08:32:30.000Z","from":"dev","kind":"approval","taskId":"5","tool":"Bash","input":"{\n  \"command\": \"npm install minisearch\"\n}","text":"@dev wants to use Bash","status":"allowed"}
{"id":"8","at":"${T}T08:36:12.000Z","from":"dev","kind":"text","taskId":"5","text":"Added MiniSearch to the search page; 3 new tests pass. Ready for a pull request."}
{"id":"9","at":"${T}T08:40:00.000Z","from":"you","kind":"text","text":"@rita review feat/search, and @sam check the search page on mobile"}
{"id":"10","at":"${T}T08:44:20.000Z","from":"rita","kind":"text","text":"Looks good. One thing: the index is rebuilt on every keystroke; build it once when the page loads."}
{"id":"11","at":"${T}T08:45:05.000Z","from":"sam","kind":"text","text":"On a 375px screen the results overlap the filter chips. Stacking them fixes it; screenshot in workspaces/sam."}
{"id":"12","at":"${T}T08:47:30.000Z","from":"you","kind":"text","text":"@leo add the search page to the README"}
{"id":"13","at":"${T}T08:49:10.000Z","from":"leo","kind":"text","text":"Done: a Search section with the shortcut and the fuzzy-matching note."}
JSONL
# A week of sample task costs for the Costs page
mkdir -p "$B/usage"
python3 - "$B/usage/tasks.jsonl" "$P" "$H/code/api" <<'PY'
import json, sys, random, datetime
out, web, api = sys.argv[1], sys.argv[2], sys.argv[3]
random.seed(7)
who = [("ana", web, 0.18), ("dev", web, 0.42), ("rita", web, 0.12), ("leo", web, 0.05), ("sam", web, 0.08), ("maya", api, 0.3)]
now = datetime.datetime.now().replace(hour=11, minute=0, second=0, microsecond=0)
with open(out, "w") as f:
    for back in range(13, -1, -1):
        day = now - datetime.timedelta(days=back)
        for agent, project, cost in who:
            for _ in range(random.randint(0, 3 if back < 7 else 2)):
                c = round(cost * random.uniform(0.5, 1.6), 4)
                at = (day + datetime.timedelta(minutes=random.randint(0, 420))).astimezone(datetime.timezone.utc)
                f.write(json.dumps({"at": at.strftime("%Y-%m-%dT%H:%M:%S.000Z"), "agent": agent, "project": project,
                                    "inputTokens": int(c * 260000), "outputTokens": int(c * 9000), "costUsd": c}) + "\n")
PY
echo "demo ready: $D"
