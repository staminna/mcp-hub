import type { McpServerConfig } from "@anthropic-ai/claude-agent-sdk";
import { loadConfig } from "../config/store.js";
import { loadEnvFile } from "../secrets/env-file.js";
import { resolveServer } from "../secrets/manager.js";

export interface AgentServers {
  servers: Record<string, McpServerConfig>;
  /** Servers the agent was given but can't use, and why. */
  skipped: { id: string; reason: string }[];
}

/**
 * The hub servers an agent may use, ready for the Agent SDK, with ${VAR}s filled from .env.
 * Same rule as sync: a server with a missing variable is left out, never sent with a
 * literal "${VAR}" in place of the secret.
 */
export async function agentServers(ids: string[]): Promise<AgentServers> {
  const config = await loadConfig();
  const env = await loadEnvFile();
  const servers: Record<string, McpServerConfig> = {};
  const skipped: AgentServers["skipped"] = [];

  for (const id of ids) {
    const found = config.servers.find((s) => s.id === id);
    if (!found) { skipped.push({ id, reason: "isn't in the hub any more" }); continue; }
    if (found.disabled) { skipped.push({ id, reason: "is switched off in the hub" }); continue; }
    const { server, missing } = resolveServer(found, env);
    if (missing.length > 0) {
      skipped.push({ id, reason: `needs ${missing.join(", ")} in .env` });
      continue;
    }
    if (server.transport === "stdio") {
      if (!server.command) { skipped.push({ id, reason: "has no command" }); continue; }
      servers[id] = { type: "stdio", command: server.command, args: server.args ?? [], env: server.env ?? {} };
    } else {
      if (!server.url) { skipped.push({ id, reason: "has no URL" }); continue; }
      servers[id] = {
        type: server.transport === "sse" ? "sse" : "http",
        url: server.url,
        headers: server.headers ?? {},
      };
    }
  }
  return { servers, skipped };
}
