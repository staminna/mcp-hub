import { mkdirSync, writeFileSync, readFileSync, rmSync, existsSync } from "fs";
import { dirname, join } from "path";
import { homedir } from "os";
import { deflateRawSync } from "zlib";
import { type HubConfig, type McpServer } from "../src/types.js";

export const home = () => homedir();
export const hubDir = () => process.env.MCP_HUB_HOME!;

export function server(over: Partial<McpServer> = {}): McpServer {
  return {
    id: "s1",
    name: "s1",
    transport: "stdio",
    command: "node",
    args: ["server.js"],
    tags: [],
    disabled: false,
    targets: "*",
    ...over,
  };
}

export function config(servers: McpServer[], over: Partial<HubConfig["settings"]> = {}): HubConfig {
  return {
    version: 1,
    servers,
    settings: {
      backupDir: join(home(), "backups"),
      autoBackup: false,
      defaultTargets: ["claude-mcp"],
      ...over,
    },
  };
}

export function write(path: string, content: string | object): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, typeof content === "string" ? content : JSON.stringify(content, null, 2));
}

export function read(path: string): string {
  return readFileSync(path, "utf-8");
}

export function readJson<T = any>(path: string): T {
  return JSON.parse(read(path));
}

export function remove(path: string): void {
  if (existsSync(path)) rmSync(path, { recursive: true, force: true });
}

/** Capture console.log output while fn runs. */
export async function captureLog(fn: () => unknown): Promise<string> {
  const lines: string[] = [];
  const orig = console.log;
  console.log = (...a: unknown[]) => lines.push(a.map(String).join(" "));
  try {
    await fn();
  } finally {
    console.log = orig;
  }
  return lines.join("\n").replace(/\x1b\[[0-9;]*m/g, "");
}

/** A zip archive of the given files, packed or stored: all a .docx is. `method` overrides the packing code. */
export function zip(entries: Record<string, string>, { store = false, method }: { store?: boolean; method?: number } = {}): Buffer {
  const parts: Buffer[] = [];
  const index: Buffer[] = [];
  let offset = 0;
  for (const [name, content] of Object.entries(entries)) {
    const data = Buffer.from(content);
    const packed = store ? data : deflateRawSync(data);
    const file = Buffer.from(name);
    const code = method ?? (store ? 0 : 8);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(code, 8);
    local.writeUInt32LE(packed.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(file.length, 26);
    parts.push(local, file, packed);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0);
    entry.writeUInt16LE(code, 10);
    entry.writeUInt32LE(packed.length, 20);
    entry.writeUInt32LE(data.length, 24);
    entry.writeUInt16LE(file.length, 28);
    entry.writeUInt32LE(offset, 42);
    index.push(entry, file);
    offset += 30 + file.length + packed.length;
  }
  const directory = Buffer.concat(index);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(entries).length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, directory, end]);
}

export const docxBody = (xml: string) => `<?xml version="1.0"?><w:document><w:body>${xml}</w:body></w:document>`;
/** A Word document holding these paragraphs. */
export const docx = (...paragraphs: string[]) =>
  zip({ "[Content_Types].xml": "<Types/>", "word/document.xml": docxBody(paragraphs.map((p) => `<w:p><w:r><w:t>${p}</w:t></w:r></w:p>`).join("")) });
export const PDF = Buffer.from("%PDF-1.7\n1 0 obj\n<<>>\nendobj\n%%EOF\n");
