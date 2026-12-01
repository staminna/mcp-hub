import { describe, it, expect, beforeEach } from "vitest";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "fs";
import { join } from "path";
import {
  ATTACHMENTS, DOCUMENTS, KNOWLEDGE_DIR, MAX_FILE_BYTES, UploadError, docxText, fileLines, filePath, getFile, listFiles, readablePath,
  removeFile, safeName, saveFile,
} from "../src/agents/files.js";
import { PDF, docx, docxBody as body, remove, zip } from "./helpers.js";

const root = KNOWLEDGE_DIR;
beforeEach(() => remove(root));

describe("safeName", () => {
  it("keeps the last part of a path, with letters of any language, and lowers the ending", () => {
    expect(safeName("../../etc/Relatório final (v2).PDF")).toBe("Relatório final (v2).pdf");
    expect(safeName("C:\\Users\\me\\notes.TXT")).toBe("notes.txt");
    expect(safeName("a<b>:c|d?.md")).toBe("a_b_c_d_.md");
    expect(safeName(" ..hidden .docx")).toBe("hidden.docx");
    expect(safeName(" .pdf")).toBe("file.pdf");
    expect(safeName(".pdf")).toBe("pdf"); // a dot file has no ending, so no place takes it
    expect(safeName("x".repeat(300) + ".pdf")).toHaveLength(104);
    expect(safeName("no-ending")).toBe("no-ending");
  });
});

describe("docxText", () => {
  it("reads the paragraphs, tabs and line breaks, and leaves out deleted text", () => {
    const xml = body(
      '<w:p><w:r><w:t>Hello</w:t></w:r><w:r><w:tab/><w:t xml:space="preserve"> W&amp;rld &#233; &#xE9; &lt;b&gt; &quot;q&quot; &apos;a&apos; &nope;</w:t></w:r></w:p>' +
      "<w:p><w:r><w:delText>gone</w:delText><w:t>Second</w:t><w:br/><w:t>line</w:t><w:cr/></w:r></w:p>" +
      "<w:p></w:p><w:p></w:p><w:p></w:p><w:tbl><w:tc><w:p><w:r><w:t>End</w:t></w:r></w:p></w:tc></w:tbl>",
    );
    const expected = "Hello\t W&rld é é <b> \"q\" 'a' &nope;\nSecond\nline\n\nEnd";
    expect(docxText(zip({ "other.xml": "<x/>", "word/document.xml": xml }))).toBe(expected);
    expect(docxText(zip({ "word/document.xml": xml }, { store: true }))).toBe(expected);
  });

  it("is null for anything that isn't a readable Word document", () => {
    expect(docxText(Buffer.from("just text"))).toBeNull();
    expect(docxText(zip({ "word/other.xml": "<x/>" }))).toBeNull();
    expect(docxText(zip({ "word/document.xml": "<w:t>x</w:t>" }, { method: 99 }))).toBeNull();
    const cut = zip({ "word/document.xml": body("<w:p><w:r><w:t>x</w:t></w:r></w:p>") });
    cut.writeUInt32LE(0xffffff, cut.length - 6); // the list of files is said to start past the end
    expect(docxText(cut)).toBeNull();
  });
});

describe("saveFile", () => {
  it("keeps a file in its own folder with what's known about it", async () => {
    const f = await saveFile(root, "/tmp/Plan.PDF", PDF, DOCUMENTS);
    expect(f).toEqual({ id: expect.stringMatching(/^[0-9a-f-]{36}$/), name: "Plan.pdf", size: PDF.length, at: expect.any(String) });
    expect(readFileSync(filePath(root, f))).toEqual(PDF);
    expect(readablePath(root, f)).toBe(join(root, f.id, "Plan.pdf"));
    expect(await getFile(root, f.id)).toEqual(f);
  });

  it("gives a Word document a plain-text copy for agents", async () => {
    const f = await saveFile(root, "Brief.docx", docx("First", "Second"), DOCUMENTS);
    expect(f.text).toBe(true);
    expect(readablePath(root, f)).toBe(join(root, f.id, "Brief.docx.txt"));
    expect(readFileSync(readablePath(root, f), "utf-8")).toBe("First\nSecond");
    expect(fileLines(root, [f])).toBe(`- Brief.docx: ${join(root, f.id, "Brief.docx.txt")}`);
  });

  it("takes only the kinds a place allows, and only files that are what their name says", async () => {
    const refuse = async (name: string, bytes: Buffer, kinds = DOCUMENTS) => saveFile(root, name, bytes, kinds).then(() => "saved", (e: UploadError) => `${e.status} ${e.message}`);
    expect(await refuse("run.sh", Buffer.from("#!/bin/sh"))).toBe("415 .sh files can't be added here. These can: pdf, docx, md, txt.");
    expect(await refuse("README", Buffer.from("x"))).toMatch(/^415 Files without an ending can't be added here/);
    expect(await refuse("photo.png", Buffer.from([0x89, 0x50, 0x4e, 0x47]))).toMatch(/^415 /); // not a document
    expect(await refuse("empty.txt", Buffer.alloc(0))).toBe("400 empty.txt is empty");
    expect(await refuse("big.txt", Buffer.alloc(MAX_FILE_BYTES + 1, 65))).toBe("413 big.txt is bigger than 25 MB");
    expect(await refuse("fake.pdf", Buffer.from("<html>"))).toBe("400 fake.pdf isn't really a .pdf file");
    expect(await refuse("fake.docx", Buffer.from("plain"))).toBe("400 fake.docx isn't really a .docx file");
    expect(await refuse("binary.txt", Buffer.from([65, 0, 66]))).toBe("400 binary.txt isn't really a .txt file");
    expect(await refuse("pictures.docx", zip({ "word/document.xml": body("<w:p></w:p>") }))).toBe("400 No text could be read from pictures.docx. Save it again as .docx, or as a PDF.");
    expect(await refuse("broken.docx", zip({ "word/media.xml": "<x/>" }))).toMatch(/^400 No text could be read/);
    for (const [name, head] of [["a.jpg", "x"], ["a.jpeg", "x"], ["a.gif", "x"], ["a.webp", "RIFFxxxxNOPE"], ["a.png", "x"]]) {
      expect(await refuse(name, Buffer.from(head), ATTACHMENTS), name).toMatch(/isn't really a/);
    }
    expect(existsSync(root)).toBe(false); // nothing refused was written

    const ok = async (name: string, bytes: Buffer) => (await saveFile(root, name, bytes, ATTACHMENTS)).name;
    expect(await ok("a.png", Buffer.from([0x89, 0x50, 0x4e, 0x47, 1]))).toBe("a.png");
    expect(await ok("a.jpg", Buffer.from([0xff, 0xd8, 0xff, 1]))).toBe("a.jpg");
    expect(await ok("a.jpeg", Buffer.from([0xff, 0xd8, 0xff, 1]))).toBe("a.jpeg");
    expect(await ok("a.gif", Buffer.from("GIF89a"))).toBe("a.gif");
    expect(await ok("a.webp", Buffer.from("RIFF\0\0\0\0WEBPVP8 "))).toBe("a.webp");
    expect(await ok("rows.csv", Buffer.from("a,b\n1,2\n"))).toBe("rows.csv");
    expect(await ok("data.json", Buffer.from("{}"))).toBe("data.json");
    expect(await ok("notes.md", Buffer.from("# Notes"))).toBe("notes.md");
  });
});

describe("listing and removing", () => {
  it("lists uploads oldest first and skips anything else in the folder", async () => {
    const a = await saveFile(root, "b.txt", Buffer.from("1"), DOCUMENTS);
    const b = await saveFile(root, "a.txt", Buffer.from("2"), DOCUMENTS);
    // same moment: by name
    for (const f of [a, b]) writeFileSync(join(root, f.id, "meta.json"), JSON.stringify({ ...f, at: "2026-12-01T10:00:00.000Z" }));
    const c = await saveFile(root, "c.txt", Buffer.from("3"), DOCUMENTS);
    mkdirSync(join(root, "not-an-upload"));
    writeFileSync(join(root, "stray.txt"), "x");
    expect((await listFiles(root)).map((f) => f.name)).toEqual(["a.txt", "b.txt", "c.txt"]);
    expect(await listFiles(join(root, "nowhere"))).toEqual([]);

    expect(await removeFile(root, a.id)).toBe(true);
    expect(await removeFile(root, a.id)).toBe(false);
    expect(existsSync(join(root, a.id))).toBe(false);
    expect((await listFiles(root)).map((f) => f.id)).toEqual([b.id, c.id]);
  });

  it("never treats an id as a path, and ignores a meta file that points somewhere else", async () => {
    const f = await saveFile(root, "a.txt", Buffer.from("1"), DOCUMENTS);
    expect(await getFile(root, "../" + f.id)).toBeUndefined();
    expect(await getFile(root, "nope")).toBeUndefined();
    expect(await removeFile(root, "..")).toBe(false);
    writeFileSync(join(root, f.id, "meta.json"), JSON.stringify({ ...f, name: "../../../etc/passwd" }));
    expect(await getFile(root, f.id)).toBeUndefined();
    writeFileSync(join(root, f.id, "meta.json"), JSON.stringify({ size: 1 }));
    expect(await getFile(root, f.id)).toBeUndefined();
    writeFileSync(join(root, f.id, "meta.json"), "not json");
    expect(await getFile(root, f.id)).toBeUndefined();
  });
});
