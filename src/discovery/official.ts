import { type DiscoveryResult, type RegistryPage, type TransportType } from "../types.js";

/**
 * The official MCP Registry (registry.modelcontextprotocol.io): the public list of
 * MCP servers. Anyone can publish there, so every field is treated as untrusted text
 * and turned into the few shapes the Add form takes. Nothing here is run.
 */
const REGISTRY_URL = "https://registry.modelcontextprotocol.io/v0/servers";
/** The most the registry gives in one request; it refuses anything larger. */
export const REGISTRY_PAGE_SIZE = 100;

interface RegistryPackage {
  registryType?: string;
  identifier?: string;
  environmentVariables?: Array<{ name?: string; isRequired?: boolean; isSecret?: boolean }>;
}

interface RegistryHeader {
  name?: string;
  /** A fixed value, or a template such as "Bearer {api_key}". */
  value?: string;
  isRequired?: boolean;
}

export interface RegistryServer {
  name: string;
  description?: string;
  websiteUrl?: string;
  repository?: { url?: string };
  packages?: RegistryPackage[];
  remotes?: Array<{ type?: string; url?: string; headers?: RegistryHeader[] }>;
}

/** How to start each kind of package. Other kinds (nuget, mcpb…) have no one-line launcher. */
const LAUNCHERS = new Map<string, (id: string) => { command: string; args: string[] }>([
  ["npm", (id) => ({ command: "npx", args: ["-y", id] })],
  ["pypi", (id) => ({ command: "uvx", args: [id] })],
  ["oci", (id) => ({ command: "docker", args: ["run", "-i", "--rm", id] })],
]);

const isHttp = (u: unknown): u is string => typeof u === "string" && /^https?:\/\//i.test(u);
// A package name becomes a command argument: one word that can't be read as a flag
const isPackageId = (id: unknown): id is string => typeof id === "string" && /^[^\s-]\S*$/.test(id);
const isEnvName = (n: unknown): n is string => typeof n === "string" && /^[A-Za-z_][A-Za-z0-9_]*$/.test(n);
const isHeaderName = (n: unknown): n is string => typeof n === "string" && /^[A-Za-z0-9!#$%&'*+.^_`|~-]+$/.test(n);
// One short line of plain text: a header value must never carry a line break
const isHeaderValue = (v: string) => v.length <= 500 && /^[\x20-\x7E]*$/.test(v);
const asVarName = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]+/g, "_").replace(/^_+|_+$/g, "");

/** What a server's variables start with: "ai.hiapi/mcp" → HIAPI, "com.acme/weather-api" → WEATHER_API. */
function varPrefix(name: string): string {
  const [last, owner = ""] = name.split("/").reverse();
  // Plenty of entries are just ".../mcp": the owner says more than "mcp" does
  const base = asVarName(/^(mcp|server|api|mcp-server)$/i.test(last) ? owner.split(".").pop()! : last);
  return /^[A-Z]/.test(base) ? base : ["MCP", base].filter(Boolean).join("_");
}

/**
 * The headers a remote server says it requires, with a ${VAR} wherever a key goes:
 * the value is set under Secrets and lives in .env, never in the server list.
 * Optional headers are left out: sync holds a server back until every ${VAR} has a value.
 */
function requiredHeaders(name: string, headers: unknown): Record<string, string> | undefined {
  const prefix = varPrefix(name);
  const out: Record<string, string> = {};
  for (const h of (Array.isArray(headers) ? headers : []) as RegistryHeader[]) {
    if (!h?.isRequired || !isHeaderName(h.name)) continue;
    // "Bearer {api_key}" keeps its fixed part; each {placeholder} becomes a variable
    const value = typeof h.value === "string" && h.value
      ? h.value.replace(/\{([A-Za-z_][A-Za-z0-9_]*)\}/g, (_m, v: string) => `\${${prefix}_${asVarName(v)}}`)
      : `\${${prefix}_${asVarName(h.name)}}`;
    if (isHeaderValue(value)) out[h.name] = value;
  }
  return Object.keys(out).length ? out : undefined;
}

/**
 * A registry entry as something the Add form can take. A package wins over a remote
 * URL when an entry has both, because stdio works in every editor. An entry with
 * neither comes back without a transport: it can be shown, but not added in one click.
 */
export function toDiscoveryResult(s: RegistryServer): DiscoveryResult {
  const base: DiscoveryResult = {
    name: s.name,
    source: "official",
    description: s.description,
    link: [s.repository?.url, s.websiteUrl].find(isHttp),
  };

  const pkg = (s.packages ?? []).find((p) => LAUNCHERS.has(p.registryType ?? "") && isPackageId(p.identifier));
  if (pkg) {
    const env: Record<string, string> = {};
    for (const v of pkg.environmentVariables ?? []) {
      if ((v.isRequired || v.isSecret) && isEnvName(v.name)) env[v.name] = `\${${v.name}}`;
    }
    return {
      ...base,
      transport: "stdio",
      ...LAUNCHERS.get(pkg.registryType!)!(pkg.identifier!),
      env: Object.keys(env).length ? env : undefined,
    };
  }

  const remote = (s.remotes ?? []).find((r) => isHttp(r.url) && (r.type === "streamable-http" || r.type === "sse"));
  if (remote) {
    return { ...base, transport: remote.type as TransportType, url: remote.url, headers: requiredHeaders(s.name, remote.headers) };
  }
  return base;
}

/** One page of the registry, latest version of each server only. Throws when it can't be reached. */
export async function searchOfficialRegistry(query?: string, cursor?: string): Promise<RegistryPage> {
  const params = new URLSearchParams({ limit: String(REGISTRY_PAGE_SIZE), version: "latest" });
  if (query) params.set("search", query);
  if (cursor) params.set("cursor", cursor);

  let response: Response;
  try {
    response = await fetch(`${REGISTRY_URL}?${params}`, { signal: AbortSignal.timeout(15000) });
  } catch {
    throw new Error("Couldn't reach the MCP Registry");
  }
  if (!response.ok) throw new Error(`The MCP Registry answered HTTP ${response.status}`);

  const data = (await response.json()) as {
    servers?: Array<{ server?: RegistryServer }>;
    metadata?: { nextCursor?: string };
  };
  return {
    results: (data.servers ?? []).flatMap((e) => (e.server?.name ? [toDiscoveryResult(e.server)] : [])),
    nextCursor: data.metadata?.nextCursor || undefined,
  };
}
