import { describe, it, expect, beforeEach } from "vitest";
import { getAdapter, getAllAdapters, getTargetNames, isTargetName, RETIRED_TARGETS } from "../../src/targets/registry.js";
import { parseExistingJson } from "../../src/targets/base.js";
import { type TargetName } from "../../src/types.js";
import { server, write, read, readJson, remove } from "../helpers.js";

const JSON_TARGETS: TargetName[] = [
  "claude-code", "claude-mcp", "claude-settings", "windsurf", "cursor", "gemini",
];

describe("registry", () => {
  it("knows every target", () => {
    expect(getTargetNames()).toEqual([
      "claude-code", "claude-mcp", "claude-desktop", "claude-settings", "vscode", "windsurf", "cursor", "gemini",
    ]);
    expect(getAllAdapters().map((a) => a.name)).toEqual(getTargetNames());
  });
  it("lists only apps that read a server list: Docker MCP and Unity MCP are servers, not editors", () => {
    expect(RETIRED_TARGETS).toEqual(["docker", "unity"]);
    for (const name of RETIRED_TARGETS) expect(isTargetName(name)).toBe(false);
  });
  it("rejects unknown targets", () => {
    expect(() => getAdapter("nope" as TargetName)).toThrow("Unknown target: nope");
  });
});

describe("parseExistingJson", () => {
  it("treats an empty file as {}", () => {
    expect(parseExistingJson("  \n", "f")).toEqual({});
  });
  it("refuses invalid JSON and non-objects", () => {
    expect(() => parseExistingJson("{ nope", "f.json")).toThrow("f.json isn't valid JSON");
    expect(() => parseExistingJson("[]", "f.json")).toThrow("isn't a JSON object");
    expect(() => parseExistingJson("null", "f.json")).toThrow("isn't a JSON object");
  });
});

describe.each(JSON_TARGETS)("%s adapter (JSON, mcpServers)", (name) => {
  const adapter = getAdapter(name);
  beforeEach(() => remove(adapter.configPath));

  it("reads nothing when the file is missing", async () => {
    expect(adapter.exists()).toBe(false);
    expect(await adapter.readRaw()).toBe("");
    expect((await adapter.read()).size).toBe(0);
  });

  it("merges hub servers and keeps every other key and server", async () => {
    write(adapter.configPath, {
      permissions: { allow: ["Bash"] },
      disabledMcpjsonServers: ["x"],
      somethingNew: 1,
      mcpServers: { theirs: { command: "keep-me" } },
    });
    await adapter.merge([server({ id: "ours" })]);
    const out = readJson(adapter.configPath);
    expect(out.permissions).toEqual({ allow: ["Bash"] });
    expect(out.disabledMcpjsonServers).toEqual(["x"]);
    expect(out.somethingNew).toBe(1);
    expect(out.mcpServers.theirs).toEqual({ command: "keep-me" });
    expect(out.mcpServers.ours.command).toBe("node");
    expect([...(await adapter.read()).keys()].sort()).toEqual(["ours", "theirs"]);
  });

  it("creates the file (and folder) when missing", async () => {
    await adapter.merge([server()]);
    expect(Object.keys(readJson(adapter.configPath))).toEqual(["mcpServers"]);
  });

  it("refuses to overwrite a file it can't parse", async () => {
    write(adapter.configPath, "{ broken");
    await expect(adapter.merge([server()])).rejects.toThrow("isn't valid JSON");
    expect(read(adapter.configPath)).toBe("{ broken");
  });

  it("reads a file with no server list as empty", () => {
    expect(adapter.deserialize("{}").size).toBe(0);
  });
});

describe("TargetAdapter server conversion", () => {
  const a = getAdapter("windsurf");
  it("serializes stdio servers with all fields", () => {
    expect(a.toSerializedServer(server({
      cwd: "/w", env: { A: "1" }, disabled: true, disabledTools: ["t"],
    }))).toEqual({ command: "node", args: ["server.js"], cwd: "/w", env: { A: "1" }, disabled: true, disabledTools: ["t"] });
  });
  it("omits empty fields", () => {
    expect(a.toSerializedServer(server({ command: undefined, args: [], env: {} }))).toEqual({});
  });
  it("serializes remote servers by url", () => {
    expect(a.toSerializedServer(server({ transport: "sse", url: "http://x", command: "ignored" }))).toEqual({ url: "http://x" });
    expect(a.toSerializedServer(server({ transport: "sse", url: undefined }))).toEqual({});
  });
  it("writes a remote server's headers next to its url, and no headers for a command", () => {
    const headers = { Authorization: "Bearer k" };
    expect(a.toSerializedServer(server({ transport: "streamable-http", url: "https://x/mcp", headers }))).toEqual({ url: "https://x/mcp", headers });
    expect(a.toSerializedServer(server({ transport: "sse", url: "https://x/sse", headers: {} }))).toEqual({ url: "https://x/sse" });
    expect(a.toSerializedServer(server({ headers }))).toEqual({ command: "node", args: ["server.js"] });
    expect(getAdapter("vscode").toSerializedServer(server({ transport: "streamable-http", url: "https://x/mcp", headers })))
      .toEqual({ type: "http", url: "https://x/mcp", headers });
    expect(getAdapter("claude-code").toSerializedServer(server({ transport: "sse", url: "https://x/sse", headers })))
      .toEqual({ type: "sse", url: "https://x/sse", headers });
  });
  it("reads an editor's headers back, text values only", () => {
    const read = (headers: unknown) => a.fromSerializedServer("r", { url: "https://r", headers } as never).headers;
    expect(read({ Authorization: "Bearer k", "X-Count": 3, "X-Team": "a" })).toEqual({ Authorization: "Bearer k", "X-Team": "a" });
    expect(read({ "X-Count": 3 })).toBeUndefined();
    expect(read("Authorization: k")).toBeUndefined();
    expect(read(undefined)).toBeUndefined();
    // a command has no headers, whatever the editor's entry says
    expect(a.fromSerializedServer("c", { command: "c", headers: { A: "b" } }).headers).toBeUndefined();
  });
  it("converts back to hub servers", () => {
    expect(a.fromSerializedServer("x", { command: "c", args: ["a"], cwd: "/d", env: { E: "1" }, disabled: true, disabledTools: ["t"] }))
      .toEqual({ id: "x", name: "x", transport: "stdio", command: "c", args: ["a"], cwd: "/d", env: { E: "1" }, disabled: true, disabledTools: ["t"] });
    expect(a.fromSerializedServer("y", { url: "http://y" })).toEqual({ id: "y", name: "y", transport: "streamable-http", url: "http://y", disabled: false });
    expect(a.fromSerializedServer("z", {})).toEqual({ id: "z", name: "z", disabled: false });
  });
});

describe("vscode adapter", () => {
  const adapter = getAdapter("vscode");
  beforeEach(() => remove(adapter.configPath));

  it("writes under servers with a type, keeping other keys", async () => {
    write(adapter.configPath, { inputs: [{ id: "tok" }], servers: { theirs: { type: "stdio", command: "t" } } });
    await adapter.merge([
      server({ id: "local" }),
      server({ id: "remote", transport: "streamable-http", url: "https://r" }),
      server({ id: "events", transport: "sse", url: "https://e" }),
    ]);
    const out = readJson(adapter.configPath);
    expect(out.inputs).toEqual([{ id: "tok" }]);
    expect(out.servers.theirs.command).toBe("t");
    expect(out.servers.local).toMatchObject({ type: "stdio", command: "node" });
    expect(out.servers.remote).toEqual({ type: "http", url: "https://r" });
    expect(out.servers.events).toEqual({ type: "sse", url: "https://e" });
  });

  it("still reads the older mcpServers and mcp.servers layouts", () => {
    expect([...adapter.deserialize(JSON.stringify({ mcpServers: { a: {} } })).keys()]).toEqual(["a"]);
    expect([...adapter.deserialize(JSON.stringify({ mcp: { servers: { b: {} } } })).keys()]).toEqual(["b"]);
    expect(adapter.deserialize("{}").size).toBe(0);
  });
});
