import { describe, it, expect, beforeEach } from "vitest";
import { execFileSync } from "child_process";
import { chmodSync, existsSync, readdirSync } from "fs";
import { join } from "path";
import { moveProjectKeys } from "../src/xray/fix.js";
import { createServer } from "../src/server/index.js";
import { loadConfig, saveConfig } from "../src/config/store.js";
import { getAdapter } from "../src/targets/registry.js";
import { config, write, read, readJson, remove, home } from "./helpers.js";

const claude = getAdapter("claude-code");
const work = () => join(home(), "work");
const project = (name: string) => join(work(), name);

/** Make Claude Code know these projects, as the X-ray finds project files through it. */
const known = (...names: string[]) => {
  write(claude.configPath, { projects: Object.fromEntries(names.map((n) => [project(n), {}])) });
  chmodSync(claude.configPath, 0o600);
};

beforeEach(async () => {
  remove(work());
  await saveConfig(config([]));
  remove((await loadConfig()).settings.backupDir);
});

describe("moveProjectKeys", () => {
  it("replaces Claude Code's keys with ${VAR}, puts the values in a .env git ignores, and backs the file up", async () => {
    const file = join(project("shop"), ".mcp.json");
    write(file, JSON.stringify({ other: true, mcpServers: {
      "shop-db": { command: "npx", env: { DB_PASSWORD: "hunter2hunter2", MODE: "fast" } },
      remote: { type: "http", url: "https://r", headers: { Authorization: "Bearer abcdefgh123" } },
      plain: { command: "x" },
    } }, null, 2) + "\n");
    execFileSync("git", ["init", "-q"], { cwd: project("shop") });
    execFileSync("git", ["add", ".mcp.json"], { cwd: project("shop") });
    write(join(project("shop"), ".gitignore"), "node_modules"); // no newline at the end
    known("shop");

    const r = await moveProjectKeys("~/work/shop/.mcp.json");
    expect(r).toMatchObject({ moved: ["SHOP_DB_DB_PASSWORD", "REMOTE_AUTHORIZATION"], envPath: "~/work/shop/.env", tracked: true });
    expect(r.note).toMatch(/Claude Code fills \$\{VAR\} from the environment it starts in/);
    const after = readJson(file);
    expect(after.other).toBe(true);
    expect(after.mcpServers["shop-db"]).toEqual({ command: "npx", env: { DB_PASSWORD: "${SHOP_DB_DB_PASSWORD}", MODE: "fast" } });
    expect(after.mcpServers.remote.headers).toEqual({ Authorization: "${REMOTE_AUTHORIZATION}" });
    expect(after.mcpServers.plain).toEqual({ command: "x" });
    expect(read(file).endsWith("}\n")).toBe(true);
    const env = read(join(project("shop"), ".env"));
    expect(env).toContain("SHOP_DB_DB_PASSWORD=hunter2hunter2");
    expect(env).toContain("REMOTE_AUTHORIZATION=Bearer abcdefgh123");
    expect(read(join(project("shop"), ".gitignore"))).toBe("node_modules\n.env\n");
    const backups = join((await loadConfig()).settings.backupDir, "projects");
    expect(readdirSync(backups)).toHaveLength(1);
    expect(read(join(backups, readdirSync(backups)[0]))).toContain("hunter2hunter2");
    // done: the X-ray finds nothing there any more, so it can't be asked twice
    await expect(moveProjectKeys("~/work/shop/.mcp.json")).rejects.toThrow("That file isn't one the X-ray found keys in");
  });

  it("uses ${env:VAR} in Cursor and VS Code, and lets servers started by a command read the .env", async () => {
    write(join(project("app"), ".cursor", "mcp.json"), { mcpServers: {
      local: { command: "npx", env: { API_TOKEN: "tok_abcdefgh" } },
      remote: { url: "https://r", headers: { "x-api-key": "k_12345678" } },
    } });
    write(join(project("app"), ".vscode", "mcp.json"), { servers: { gh: { type: "stdio", command: "npx", env: { GITHUB_TOKEN: "ghp_abcdefgh" } } } });
    write(join(project("app"), ".env"), "KEEP=me\n");
    execFileSync("git", ["init", "-q"], { cwd: project("app") });
    write(join(project("app"), ".gitignore"), ".env\n"); // already ignored: left as it is
    known("app");

    const cursor = await moveProjectKeys("~/work/app/.cursor/mcp.json");
    expect(cursor).toMatchObject({ moved: ["LOCAL_API_TOKEN", "REMOTE_X_API_KEY"], envPath: "~/work/app/.env", tracked: false });
    expect(cursor.note).toMatch(/Cursor reads servers started by a command from \.env itself/);
    expect(readJson(join(project("app"), ".cursor", "mcp.json")).mcpServers).toEqual({
      local: { command: "npx", env: { API_TOKEN: "${env:LOCAL_API_TOKEN}" }, envFile: "${workspaceFolder}/.env" },
      remote: { url: "https://r", headers: { "x-api-key": "${env:REMOTE_X_API_KEY}" } },
    });
    const vscode = await moveProjectKeys("~/work/app/.vscode/mcp.json");
    expect(vscode.note).toMatch(/^VS Code reads/);
    expect(readJson(join(project("app"), ".vscode", "mcp.json")).servers.gh.env).toEqual({ GITHUB_TOKEN: "${env:GH_GITHUB_TOKEN}" });
    const env = read(join(project("app"), ".env"));
    for (const line of ["KEEP=me", "LOCAL_API_TOKEN=tok_abcdefgh", "REMOTE_X_API_KEY=k_12345678", "GH_GITHUB_TOKEN=ghp_abcdefgh"]) expect(env).toContain(line);
    expect(read(join(project("app"), ".gitignore"))).toBe(".env\n");
  });

  it("writes a .gitignore when the project has none, and only touches files the X-ray reported", async () => {
    write(join(project("bare"), ".mcp.json"), { mcpServers: { a: { command: "x", env: { A_TOKEN: "tok_abcdefgh" } } } });
    known("bare");
    await expect(moveProjectKeys("~/.ssh/config")).rejects.toThrow("That file isn't one the X-ray found keys in");
    await moveProjectKeys("~/work/bare/.mcp.json");
    expect(read(join(project("bare"), ".gitignore"))).toBe(".env\n");
    expect(existsSync(join(project("bare"), ".env"))).toBe(true);
  });

  it("is reachable from the dashboard, and refuses anything else", async () => {
    write(join(project("web"), ".mcp.json"), { mcpServers: { a: { command: "x", env: { A_TOKEN: "tok_abcdefgh" } } } });
    known("web");
    const srv = createServer().listen(0);
    await new Promise((r) => srv.once("listening", r));
    const a = srv.address();
    const url = `http://127.0.0.1:${typeof a === "object" && a ? a.port : 0}/api/xray/move-project-keys`;
    const post = (body: unknown) => fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    try {
      const ok = await post({ path: "~/work/web/.mcp.json" });
      expect(ok.status).toBe(200);
      expect((await ok.json()).moved).toEqual(["A_A_TOKEN"]);
      const bad = await post({});
      expect([bad.status, (await bad.json()).error]).toEqual([400, "That file isn't one the X-ray found keys in"]);
    } finally {
      srv.close();
    }
  });
});
