import { mkdir, readFile, readdir, rm, writeFile } from "fs/promises";
import { extname, join } from "path";
import { randomUUID } from "crypto";
import { inflateRawSync } from "zlib";
import { HUB_HOME } from "../config/defaults.js";

/**
 * Files people upload for agents: the knowledge base's documents and what gets attached to a
 * chat message. Each lives in its own folder, <root>/<id>/, under the name it came with, next
 * to a meta.json. A Word document also gets a plain-text copy (<name>.txt), because agents
 * can read text, PDFs and pictures themselves, but not .docx.
 *
 * Nothing uploaded is ever run, and only the kinds listed here are taken.
 */
export interface StoredFile {
  id: string;
  /** The name it was uploaded with, made safe for a folder. */
  name: string;
  size: number;
  at: string;
  /** True when there's a plain-text copy for agents to read (Word documents). */
  text?: boolean;
}

export const KNOWLEDGE_DIR = join(HUB_HOME, "knowledge");
export const CHAT_FILES_DIR = join(HUB_HOME, "chat", "files");

/** What the knowledge base takes: documents an agent can learn from. */
export const DOCUMENTS = [".pdf", ".docx", ".md", ".txt"];
/** What a chat message can carry: documents, plus pictures and data files. */
export const ATTACHMENTS = [...DOCUMENTS, ".csv", ".json", ".png", ".jpg", ".jpeg", ".gif", ".webp"];

export const MAX_FILE_BYTES = 25 * 1024 * 1024;
/** A Word document's text is small; this only stops a file built to unpack into gigabytes. */
const MAX_TEXT_BYTES = 50 * 1024 * 1024;

/** An upload refused for a reason the person can act on. `status` is the HTTP code to answer with. */
export class UploadError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message);
  }
}

const ID = /^[0-9a-f-]{36}$/;
const starts = (bytes: Buffer, ...head: number[]) => head.every((b, i) => bytes[i] === b);

/** Whether the bytes are what the name says they are, so a renamed file isn't taken at its word. */
function looksLike(ext: string, bytes: Buffer): boolean {
  switch (ext) {
    case ".pdf": return bytes.subarray(0, 5).toString("latin1") === "%PDF-";
    case ".docx": return starts(bytes, 0x50, 0x4b, 0x03, 0x04);
    case ".png": return starts(bytes, 0x89, 0x50, 0x4e, 0x47);
    case ".jpg":
    case ".jpeg": return starts(bytes, 0xff, 0xd8, 0xff);
    case ".gif": return bytes.subarray(0, 4).toString("latin1") === "GIF8";
    case ".webp": return bytes.subarray(0, 4).toString("latin1") === "RIFF" && bytes.subarray(8, 12).toString("latin1") === "WEBP";
    // Text of some kind: no zero bytes in what would be its first page
    default: return !bytes.subarray(0, 8192).includes(0);
  }
}

/** "../Relatório final.PDF" → "Relatório final.pdf": the last part of the path, letters, digits and a few signs. */
export function safeName(name: string): string {
  const last = String(name).split(/[\\/]/).pop()!.normalize("NFC");
  const ext = extname(last).toLowerCase();
  const stem = last.slice(0, last.length - ext.length).replace(/[^\p{L}\p{N} ._()-]+/gu, "_").replace(/^[. ]+|[. ]+$/g, "").slice(0, 100);
  return (stem || "file") + ext;
}

/** One file out of a zip archive (stored or deflated), or null when it isn't in there. */
function unzipEntry(zip: Buffer, name: string): Buffer | null {
  // The list of files sits at the end, after the last "end of central directory" mark
  const end = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (end < 0) return null;
  const count = zip.readUInt16LE(end + 10);
  let at = zip.readUInt32LE(end + 16);
  for (let i = 0; i < count; i++) {
    const method = zip.readUInt16LE(at + 10);
    const packed = zip.readUInt32LE(at + 20);
    const nameLength = zip.readUInt16LE(at + 28);
    const local = zip.readUInt32LE(at + 42);
    if (zip.toString("utf-8", at + 46, at + 46 + nameLength) === name) {
      const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
      const data = zip.subarray(start, start + packed);
      return method === 0 ? data : method === 8 ? inflateRawSync(data, { maxOutputLength: MAX_TEXT_BYTES }) : null;
    }
    at += 46 + nameLength + zip.readUInt16LE(at + 30) + zip.readUInt16LE(at + 32);
  }
  return null;
}

const ENTITIES: Record<string, string> = { lt: "<", gt: ">", quot: '"', apos: "'", amp: "&" };
const decodeXml = (s: string) => s.replace(/&(?:#(\d+)|#x([0-9a-f]+)|(\w+));/gi, (whole, dec, hex, word) =>
  dec ? String.fromCodePoint(Number(dec)) : hex ? String.fromCodePoint(parseInt(hex, 16)) : ENTITIES[word] ?? whole);

/**
 * The text of a Word document, one paragraph a line, or null when it can't be read as one.
 * A .docx is a zip whose word/document.xml holds the text in <w:t> runs inside <w:p> paragraphs;
 * field codes and deleted text sit in other tags and are left out.
 */
export function docxText(bytes: Buffer): string | null {
  try {
    const xml = unzipEntry(bytes, "word/document.xml");
    if (!xml) return null;
    let out = "";
    for (const m of xml.toString("utf-8").matchAll(/<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>|<w:tab\b[^>]*\/>|<w:(?:br|cr)\b[^>]*\/>|<\/w:p>/g)) {
      out += m[1] !== undefined ? decodeXml(m[1]) : m[0].startsWith("<w:tab") ? "\t" : "\n";
    }
    return out.replace(/\n{3,}/g, "\n\n").trim();
  } catch {
    return null; // not a zip, cut short, or built to unpack far too big
  }
}

/** Check and keep an upload. `kinds` is the list of endings this place takes. */
export async function saveFile(root: string, name: string, bytes: Buffer, kinds: string[]): Promise<StoredFile> {
  const safe = safeName(name);
  const ext = extname(safe);
  const list = kinds.map((k) => k.slice(1)).join(", ");
  if (!kinds.includes(ext)) throw new UploadError(`${ext ? `${ext} files` : "Files without an ending"} can't be added here. These can: ${list}.`, 415);
  if (bytes.length === 0) throw new UploadError(`${safe} is empty`);
  if (bytes.length > MAX_FILE_BYTES) throw new UploadError(`${safe} is bigger than ${MAX_FILE_BYTES / 1024 / 1024} MB`, 413);
  if (!looksLike(ext, bytes)) throw new UploadError(`${safe} isn't really a ${ext} file`);
  const text = ext === ".docx" ? docxText(bytes) : undefined;
  if (text === null || text === "") throw new UploadError(`No text could be read from ${safe}. Save it again as .docx, or as a PDF.`);

  const file: StoredFile = { id: randomUUID(), name: safe, size: bytes.length, at: new Date().toISOString(), ...(text ? { text: true } : {}) };
  const dir = join(root, file.id);
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, safe), bytes);
  if (text) await writeFile(join(dir, `${safe}.txt`), text, "utf-8");
  await writeFile(join(dir, "meta.json"), JSON.stringify(file, null, 2) + "\n", "utf-8");
  return file;
}

export async function getFile(root: string, id: string): Promise<StoredFile | undefined> {
  if (!ID.test(id)) return undefined; // an id is never a path
  try {
    const meta = JSON.parse(await readFile(join(root, id, "meta.json"), "utf-8")) as StoredFile;
    // The folder says which file this is; a hand-edited meta.json can't point anywhere else
    return typeof meta.name === "string" && meta.name === safeName(meta.name) ? { ...meta, id } : undefined;
  } catch {
    return undefined;
  }
}

/** Every file in a place, oldest first. Folders that aren't uploads are skipped. */
export async function listFiles(root: string): Promise<StoredFile[]> {
  const ids = await readdir(root).catch(() => [] as string[]);
  const files = (await Promise.all(ids.map((id) => getFile(root, id)))).filter((f): f is StoredFile => Boolean(f));
  return files.sort((a, b) => a.at.localeCompare(b.at) || a.name.localeCompare(b.name));
}

export async function removeFile(root: string, id: string): Promise<boolean> {
  if (!(await getFile(root, id))) return false;
  await rm(join(root, id), { recursive: true, force: true });
  return true;
}

/** Where the file itself is, for downloading it again. */
export const filePath = (root: string, f: StoredFile) => join(root, f.id, f.name);

/** What an agent should open: the text copy of a Word document, otherwise the file. */
export const readablePath = (root: string, f: StoredFile) => (f.text ? `${filePath(root, f)}.txt` : filePath(root, f));

/** The lines that tell an agent which files it was given and where they are. */
export const fileLines = (root: string, files: StoredFile[]) =>
  files.map((f) => `- ${f.name}: ${readablePath(root, f)}`).join("\n");
