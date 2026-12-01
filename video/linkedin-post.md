A hundred developers. Each on their own editor. AI agents wired into dozens of MCP servers.

Ask platform or security what those agents can reach, and nobody can say. Every machine has a different config, and the tokens are scattered across files.

I just launched Meshora, an open-source control plane for exactly this:

→ One list, every editor. A single mcp-hub.json, synced into Claude Code, Claude Desktop, Cursor, VS Code, Windsurf and Gemini with one command. You see each change before it is written, every file is backed up first, and sync never removes a server it doesn't manage.

→ Secrets stay out of sight. Tokens live in a gitignored .env. The dashboard is write-only, and a diff shows field names, never values.

→ X-ray. What each editor really has, what was actually used in the last 30 days, and which keys sit where they can leak. Forgotten access gets caught before it becomes an incident.

→ A team of Claude agents with least privilege. Each one gets only the servers you tick. Anything that changes something waits for your Allow. Spending is capped per task and per day, and each agent works on its own git branch, never in your checkout.

Plus GitHub issues and pull requests, costs per agent and project, a knowledge base, skills and memories. It all runs on your own machine.

github.com/staminna/meshora
