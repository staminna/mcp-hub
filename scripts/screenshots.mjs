// README screenshots of the demo dashboard, through Chrome's DevTools protocol (macOS Chrome).
// 1. bash scripts/demo.sh "$PWD" <empty folder>     builds a throwaway demo (never your real hub)
// 2. start it on :3999 with HOME, MCP_HUB_HOME, MCP_HUB_SKILLS_DIRS and MCP_HUB_MEMORY_DIR
//    pointed into that folder (and GITHUB_TOKEN="$(gh auth token)" for the GitHub shots)
// 3. node scripts/screenshots.mjs docs/screenshots scripts/screenshots.json
// Each shot: { name, hash, wait?, js?, clip?, noShot?, theme? }  (theme: "dark" takes it in night vision; js runs in the page after load; clip = {x,y,width,height};
// noShot runs the js without taking a picture, e.g. to create the owner account and log in)
import { spawn } from "node:child_process";
import { readFileSync, writeFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const [outDir, listFile] = process.argv.slice(2);
const shots = JSON.parse(readFileSync(listFile, "utf-8"));
const BASE = "http://localhost:3999/";
const W = 1440, H = 835;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const chrome = spawn("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", [
  "--headless=new", "--disable-gpu", "--hide-scrollbars", "--remote-debugging-port=9333", "--lang=en-US",
  `--user-data-dir=${mkdtempSync(join(tmpdir(), "shot-"))}`, `--window-size=${W},${H}`, "about:blank",
], { stdio: "ignore" });

let ws;
for (let i = 0; i < 50 && !ws; i++) {
  await sleep(200);
  try {
    const pages = await (await fetch("http://127.0.0.1:9333/json/list")).json();
    const page = pages.find((p) => p.type === "page");
    if (page) ws = new WebSocket(page.webSocketDebuggerUrl);
  } catch { /* not up yet */ }
}
await new Promise((r) => ws.addEventListener("open", r, { once: true }));
let id = 0;
const pending = new Map();
ws.addEventListener("message", (e) => {
  const m = JSON.parse(e.data);
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
});
const send = (method, params = {}) => new Promise((r) => { const n = ++id; pending.set(n, r); ws.send(JSON.stringify({ id: n, method, params })); });

await send("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: 1, mobile: false });
await send("Emulation.setLocaleOverride", { locale: "en-US" });
await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "light" }] });
await send("Page.enable");
await send("Runtime.enable");

for (const s of shots) {
  await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: s.theme ?? "light" }] });
  await send("Page.navigate", { url: BASE + "#" + s.hash });
  await send("Runtime.evaluate", { expression: "location.reload()" });
  await sleep(s.wait ?? 2500);
  if (s.js) {
    const r = await send("Runtime.evaluate", { expression: `(async () => { ${s.js} })()`, awaitPromise: true });
    if (r.result?.exceptionDetails) console.error(s.name, r.result.exceptionDetails.text);
    await sleep(s.after ?? 1500);
  }
  if (s.noShot) { console.log("step", s.name); continue; }
  let clip = s.clip;
  if (s.clipSelector) {
    const q = await send("Runtime.evaluate", { expression: `JSON.stringify(document.querySelector(${JSON.stringify(s.clipSelector)}).getBoundingClientRect())`, returnByValue: true });
    const b = JSON.parse(q.result.result.value);
    clip = { x: b.x, y: b.y, width: Math.min(b.width, s.maxWidth ?? b.width), height: Math.min(b.height, s.maxHeight ?? b.height), scale: s.scale ?? 1 };
  }
  const r = await send("Page.captureScreenshot", { format: "jpeg", quality: 85, ...(clip ? { clip: { ...clip, scale: clip.scale ?? 1 } } : {}) });
  writeFileSync(join(outDir, `${s.name}.jpg`), Buffer.from(r.result.data, "base64"));
  console.log("shot", s.name);
}
ws.close();
chrome.kill();
