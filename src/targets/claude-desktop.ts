import { JsonTargetAdapter, type SerializedServer } from "./base.js";
import { TARGET_CONFIGS } from "../config/defaults.js";
import { type McpServer } from "../types.js";

const BRIDGE = ["-y", "mcp-remote"];

/**
 * Claude Desktop — ~/Library/Application Support/Claude/claude_desktop_config.json.
 *
 * That file only takes stdio servers (remote ones are added as connectors in the app),
 * so a hub HTTP/SSE server is written as `npx -y mcp-remote <url>`, the usual bridge,
 * with each header as `--header "Name: value"` (mcp-remote's own flag).
 * It's read back as the URL server, so import gets the URL and headers, not an npx command.
 * Other keys (preferences…) are left alone: JsonTargetAdapter only replaces mcpServers.
 */
export class ClaudeDesktopAdapter extends JsonTargetAdapter {
  constructor() {
    super(TARGET_CONFIGS["claude-desktop"]);
  }

  toSerializedServer(server: McpServer): SerializedServer {
    const s = super.toSerializedServer(server);
    delete s.disabled; // Desktop has no per-server switches
    delete s.disabledTools;
    if (server.transport === "stdio" || !s.url) return s;
    const { url, headers = {}, ...rest } = s;
    const extra = Object.entries(headers).flatMap(([name, value]) => ["--header", `${name}: ${value}`]);
    return { command: "npx", args: [...BRIDGE, url, ...extra], ...rest };
  }

  fromSerializedServer(id: string, s: SerializedServer): Partial<McpServer> {
    const a = s.args ?? [];
    const bridged = s.command === "npx" && a.length >= 3 && a[0] === BRIDGE[0] && a[1] === BRIDGE[1];
    // A bridge with other flags stays the npx command it is; only --header pairs are understood
    const headers = bridged ? headerArgs(a.slice(3)) : null;
    if (!headers) return super.fromSerializedServer(id, s);
    const { command: _c, args: _a, ...rest } = s;
    return super.fromSerializedServer(id, { ...rest, url: a[2], headers });
  }
}

/** `--header "Name: value"` pairs as name → value, or null if the args hold anything else. */
function headerArgs(args: string[]): Record<string, string> | null {
  const headers: Record<string, string> = {};
  for (let i = 0; i < args.length; i += 2) {
    const colon = (args[i + 1] ?? "").indexOf(":");
    if (args[i] !== "--header" || colon < 1) return null;
    headers[args[i + 1].slice(0, colon).trim()] = args[i + 1].slice(colon + 1).trim();
  }
  return headers;
}
