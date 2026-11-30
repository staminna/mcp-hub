import { describe, it, expect, vi, afterEach } from "vitest";

const execMock = vi.hoisted(() => vi.fn());
vi.mock("child_process", async (orig) => ({ ...(await orig<typeof import("child_process")>()), exec: execMock }));

import { searchNpm } from "../src/discovery/npm.js";
import { searchOfficialRegistry, toDiscoveryResult } from "../src/discovery/official.js";
import { findRunningMcpProcesses, redact } from "../src/discovery/process.js";

afterEach(() => { vi.unstubAllGlobals(); execMock.mockReset(); });

describe("searchNpm", () => {
  it("maps npm search results", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ objects: [{ package: { name: "a-mcp", description: "A" } }] })));
    vi.stubGlobal("fetch", fetchMock);
    expect(await searchNpm("my query")).toEqual({
      results: [{ name: "a-mcp", source: "npm", description: "A", command: "npx", installCommand: "npm install -g a-mcp" }],
      total: 1,
      pageSize: 250,
    });
    expect(String((fetchMock.mock.calls[0] as unknown[])[0])).toContain("text=my%20query&size=250&from=0");
  });
  it("asks for the page it's given and passes on npm's total", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ total: 452010, objects: [{ package: { name: "x" } }] })));
    vi.stubGlobal("fetch", fetchMock);
    const page = await searchNpm("q", 3);
    expect(String((fetchMock.mock.calls[0] as unknown[])[0])).toContain("size=250&from=500");
    expect(page.total).toBe(452010);
    expect(page.results.map((r) => r.name)).toEqual(["x"]);
  });
  it("uses a default query", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ objects: [] })));
    vi.stubGlobal("fetch", fetchMock);
    await searchNpm();
    expect(String((fetchMock.mock.calls[0] as unknown[])[0])).toContain("text=mcp-server");
  });
  it("returns an empty page on an HTTP error or network failure", async () => {
    const empty = { results: [], total: 0, pageSize: 250 };
    vi.stubGlobal("fetch", vi.fn(async () => new Response("", { status: 503 })));
    expect(await searchNpm("x")).toEqual(empty);
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("offline"); }));
    expect(await searchNpm("x")).toEqual(empty);
  });
});

describe("toDiscoveryResult (an MCP Registry entry as something the Add form takes)", () => {
  const entry = { name: "io.github.acme/weather", description: "Weather" };

  it("turns npm, PyPI and Docker packages into a command", () => {
    const launch = (registryType: string, identifier: string) => {
      const r = toDiscoveryResult({ ...entry, packages: [{ registryType, identifier }] });
      return [r.transport, r.command, ...r.args!];
    };
    expect(launch("npm", "@acme/weather-mcp")).toEqual(["stdio", "npx", "-y", "@acme/weather-mcp"]);
    expect(launch("pypi", "weather-mcp")).toEqual(["stdio", "uvx", "weather-mcp"]);
    expect(launch("oci", "docker.io/acme/weather:1.2")).toEqual(["stdio", "docker", "run", "-i", "--rm", "docker.io/acme/weather:1.2"]);
  });

  it("asks for required and secret variables as ${VAR} references, never values", () => {
    const withVars = (environmentVariables: object[]) =>
      toDiscoveryResult({ ...entry, packages: [{ registryType: "npm", identifier: "w", environmentVariables }] }).env;
    expect(withVars([
      { name: "API_KEY", isSecret: true, default: "sk-live-123" },
      { name: "REGION", isRequired: true },
      { name: "OPTIONAL_FLAG" },
      { name: "BAD=NAME", isRequired: true },
      { isRequired: true },
    ])).toEqual({ API_KEY: "${API_KEY}", REGION: "${REGION}" });
    expect(withVars([{ name: "OPTIONAL_FLAG" }])).toBeUndefined();
    expect(withVars([])).toBeUndefined();
  });

  it("uses a remote URL when there's no package it can launch, and a package when there are both", () => {
    const remotes = [{ type: "stdio", url: "https://skip.example" }, { type: "sse", url: "https://acme.example/sse" }];
    expect(toDiscoveryResult({ ...entry, remotes })).toEqual({
      name: entry.name, source: "official", description: "Weather", transport: "sse", url: "https://acme.example/sse",
    });
    expect(toDiscoveryResult({ ...entry, remotes: [{ type: "streamable-http", url: "https://acme.example/mcp" }] }).transport).toBe("streamable-http");
    const both = toDiscoveryResult({ ...entry, remotes, packages: [{ registryType: "npm", identifier: "w" }] });
    expect([both.transport, both.command, both.url]).toEqual(["stdio", "npx", undefined]);
  });

  it("asks for the headers a remote server requires, with a ${VAR} where the key goes", () => {
    const remote = (headers: unknown, name = "ai.hiapi/mcp") =>
      toDiscoveryResult({ name, remotes: [{ type: "streamable-http", url: "https://x.example/mcp", headers } as never] }).headers;
    const key = [{ name: "Authorization", isRequired: true, isSecret: true, description: "Bearer <your key>" }];
    expect(remote(key)).toEqual({ Authorization: "${HIAPI_AUTHORIZATION}" });
    // a template keeps its fixed part; a fixed value stays as it is
    expect(remote([
      { name: "Authorization", value: "Bearer {api_key}", isRequired: true },
      { name: "x-api-key", isRequired: true },
      { name: "X-Client", value: "mcp-hub", isRequired: true },
    ])).toEqual({ Authorization: "Bearer ${HIAPI_API_KEY}", "x-api-key": "${HIAPI_X_API_KEY}", "X-Client": "mcp-hub" });

    // the variables are named after the server: its own name, or its owner when that's just "mcp"
    expect(remote(key, "com.acme/weather-api")).toEqual({ Authorization: "${WEATHER_API_AUTHORIZATION}" });
    expect(remote(key, "io.github.acme/server")).toEqual({ Authorization: "${ACME_AUTHORIZATION}" });
    expect(remote(key, "acme/3d-tools")).toEqual({ Authorization: "${MCP_3D_TOOLS_AUTHORIZATION}" });
    expect(remote(key, "mcp")).toEqual({ Authorization: "${MCP_AUTHORIZATION}" });
  });

  it("leaves out optional headers and anything that isn't a plain one-line header", () => {
    const remote = (headers: unknown) =>
      toDiscoveryResult({ ...entry, remotes: [{ type: "sse", url: "https://x.example/sse", headers } as never] }).headers;
    // optional: with a ${VAR} in it, sync would hold the server back until a key was set
    expect(remote([{ name: "Authorization", isSecret: true, value: "Bearer {api_key}" }])).toBeUndefined();
    expect(remote([
      { name: "Bad Name", isRequired: true },
      { name: "X-Evil", value: "a\r\nInjected: 1", isRequired: true },
      { name: "X-Long", value: "x".repeat(501), isRequired: true },
      { isRequired: true },
      null,
    ])).toBeUndefined();
    expect(remote("Authorization: k")).toBeUndefined();
    expect(remote(undefined)).toBeUndefined();
  });

  it("links to the project only by http(s)", () => {
    const link = (repository?: string, websiteUrl?: string) => toDiscoveryResult({ ...entry, repository: { url: repository }, websiteUrl }).link;
    expect(link("https://github.com/acme/weather", "https://acme.example")).toBe("https://github.com/acme/weather");
    expect(link("javascript:alert(1)", "https://acme.example")).toBe("https://acme.example");
    expect(link("javascript:alert(1)", "ftp://acme.example")).toBeUndefined();
    expect(toDiscoveryResult(entry).link).toBeUndefined();
  });

  it("offers no launch for packages it doesn't know or names that could pass as flags", () => {
    const r = toDiscoveryResult({
      ...entry,
      packages: [
        { registryType: "nuget", identifier: "Acme.Weather" },
        { registryType: "constructor", identifier: "x" },
        { registryType: "npm", identifier: "--registry=https://evil.example" },
        { registryType: "npm", identifier: "weather; rm -rf ~" },
        { registryType: "npm" },
        { identifier: "weather" },
      ],
      remotes: [{ type: "sse", url: "javascript:alert(1)" }, { type: "sse" }, {}],
    });
    expect(r).toEqual({ name: entry.name, source: "official", description: "Weather" });
  });
});

describe("searchOfficialRegistry", () => {
  const answer = (body: unknown, status = 200) => {
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => new Response(JSON.stringify(body), { status }));
    vi.stubGlobal("fetch", fetchMock);
    return () => new URL(fetchMock.mock.calls.at(-1)![0]);
  };

  it("asks for the most the registry gives in one page, latest versions only, with the search and cursor it's given", async () => {
    const url = answer({
      servers: [{ server: { name: "a/b", description: "B" } }, { server: {} }, {}],
      metadata: { nextCursor: "a/b:1.0.0", count: 3 },
    });
    expect(await searchOfficialRegistry("git hub", "prev/x:2")).toEqual({
      results: [{ name: "a/b", source: "official", description: "B" }],
      nextCursor: "a/b:1.0.0",
    });
    expect(url().origin + url().pathname).toBe("https://registry.modelcontextprotocol.io/v0/servers");
    expect(Object.fromEntries(url().searchParams)).toEqual({ limit: "100", version: "latest", search: "git hub", cursor: "prev/x:2" });
  });

  it("lists everything without a search, and has no next cursor on the last page", async () => {
    const url = answer({ servers: [], metadata: { nextCursor: "" } });
    expect(await searchOfficialRegistry()).toEqual({ results: [] });
    expect(Object.fromEntries(url().searchParams)).toEqual({ limit: "100", version: "latest" });
    answer({});
    expect(await searchOfficialRegistry("")).toEqual({ results: [] });
  });

  it("throws when the registry answers with an error or can't be reached", async () => {
    answer({}, 503);
    await expect(searchOfficialRegistry()).rejects.toThrow("The MCP Registry answered HTTP 503");
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("offline"); }));
    await expect(searchOfficialRegistry()).rejects.toThrow("Couldn't reach the MCP Registry");
  });
});

describe("findRunningMcpProcesses", () => {
  const ps = (lines: string[]) =>
    execMock.mockImplementation((_cmd: string, cb: (e: Error | null, r: { stdout: string; stderr: string }) => void) =>
      cb(null, { stdout: lines.join("\n"), stderr: "" }));
  const row = (cmd: string) => `me 123 0.0 0.1 1 2 ?? S 10:00 0:00.01 ${cmd}`;

  it("lists MCP processes but not the hub or grep", async () => {
    ps([
      "USER PID ...",
      row("node /opt/servers/fs-mcp/index.js"),
      row("node mcp-hub serve"),
      row("grep mcp"),
      "me 1 2 3 4 5 6 7 8 mcp", // too few columns: no command
      row("bash"),
    ]);
    const rs = await findRunningMcpProcesses();
    expect(rs).toEqual([{
      name: "index.js",
      source: "process",
      description: "Running process: node /opt/servers/fs-mcp/index.js",
      command: "node",
    }]);
  });

  it("hides secrets in command lines", async () => {
    ps([row("npx stripe-mcp --api-key=sk_test_123 --tools=all")]);
    const [r] = await findRunningMcpProcesses();
    expect(r.description).toContain("--api-key=•••");
    expect(r.description).not.toContain("sk_test_123");
  });

  it("returns [] when ps fails", async () => {
    execMock.mockImplementation((_c: string, cb: (e: Error) => void) => cb(new Error("no ps")));
    expect(await findRunningMcpProcesses()).toEqual([]);
  });

  it("uses an empty name for a bare path", async () => {
    ps([row("/ mcp")]);
    const [r] = await findRunningMcpProcesses();
    expect(r.name).toBe("");
  });
});

describe("redact", () => {
  it("hides flag values, KEY=value pairs and long tokens", () => {
    expect(redact("x --token abc --api-key=def")).toBe("x --token ••• --api-key=•••");
    expect(redact("GITHUB_TOKEN=ghp_x node s.js")).toBe("GITHUB_TOKEN=••• node s.js");
    expect(redact('--password "a b"')).toBe("--password •••");
    expect(redact("node s.js " + "a".repeat(40))).toBe("node s.js •••");
    expect(redact("node /srv/fs/index.js --port 3")).toBe("node /srv/fs/index.js --port 3");
  });
});
