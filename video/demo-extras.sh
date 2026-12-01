#!/bin/bash
# What scripts/demo.sh leaves empty and the films show on the X-ray page: use of the servers
# (so it can say which are used) and one key sitting in a project file that git tracks (so it
# has a risk to show). Everything is made up and stays in the demo folder.
# Run after scripts/demo.sh, on the same folder:  bash video/demo-extras.sh <demo folder>
set -e
D="$1"
H="$D/home"

python3 - "$H" <<'PY'
import datetime, json, pathlib, sys

home = pathlib.Path(sys.argv[1])

# Claude Code knows two projects: X-ray looks for config files with keys in them there
config = json.loads((home / ".claude.json").read_text())
config["projects"] = {str(home / "code" / "web-app"): {}, str(home / "code" / "api"): {}}
(home / ".claude.json").write_text(json.dumps(config))

# A session with tool calls, the way Claude Code writes them. X-ray reads only the tool names.
now = datetime.datetime.now(datetime.timezone.utc)
lines, n = [], 0
for server, tool, calls in [("fetch", "fetch", 34), ("memory", "search_nodes", 12)]:
    for i in range(calls):
        n += 1
        at = now - datetime.timedelta(hours=3 + i * 5)
        call = {"type": "tool_use", "id": f"toolu_demo_{n:03}", "name": f"mcp__{server}__{tool}", "input": {}}
        lines.append(json.dumps({"type": "assistant", "timestamp": at.strftime("%Y-%m-%dT%H:%M:%S.000Z"),
                                 "message": {"content": [call]}}, separators=(",", ":")))
(home / ".claude" / "projects" / "-Users-you-web-app" / "demo-session.jsonl").write_text("\n".join(lines) + "\n")
PY

# A key written straight into a project's config file, and committed
cd "$H/code/api"
echo '{"mcpServers":{"stripe":{"command":"npx","args":["-y","@stripe/mcp"],"env":{"STRIPE_API_KEY":"demo-not-a-real-key"}}}}' > .mcp.json
git add .mcp.json
git commit -qm "Add the Stripe server"
echo "demo extras ready: $D"
