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

export interface RegistryServer {
  name: string;
  description?: string;
  websiteUrl?: string;
  repository?: { url?: string };
  packages?: RegistryPackage[];
  remotes?: Array<{ type?: string; url?: string }>;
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
  if (remote) return { ...base, transport: remote.type as TransportType, url: remote.url };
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
