// Pictures of the demo dashboard for the films, at twice the pixels so close-ups stay sharp.
// The same throwaway demo as the README screenshots (see scripts/screenshots.mjs):
// 1. bash scripts/demo.sh "$PWD" <empty folder>
// 2. start it on :3999 with HOME, MCP_HUB_HOME, MCP_HUB_SKILLS_DIRS and MCP_HUB_MEMORY_DIR
//    pointed into that folder (and GITHUB_TOKEN="$(gh auth token)" for the GitHub page)
// 3. node video/shots.mjs
// Each shot in shots.json: { name, hash, wait?, js?, after?, noShot?, rects? }. `rects` names
// parts of the page (a CSS selector each); where they are goes into build/shots/rects.json, so
// a film scene can move in on one of them.
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { launch, sleep } from "./chrome.mjs";

const here = (p) => fileURLToPath(new URL(p, import.meta.url));
const shots = JSON.parse(readFileSync(here("shots.json"), "utf-8"));
const BASE = "http://localhost:3999/";
const W = 1440, H = 835;
mkdirSync(here("build/shots"), { recursive: true });

const chrome = await launch({ width: W, height: H, scale: 2 });
const rects = {};
for (const s of shots) {
  await chrome.send("Page.navigate", { url: BASE + "#" + s.hash });
  await chrome.run("location.reload()");
  await sleep(s.wait ?? 2500);
  if (s.js) {
    try { await chrome.run(`(async () => { ${s.js} })()`); } catch (err) { console.error(s.name, err.message); }
    await sleep(s.after ?? 1500);
  }
  if (s.noShot) { console.log("step", s.name); continue; }
  if (s.rects) {
    rects[s.name] = JSON.parse(await chrome.run(`JSON.stringify(Object.fromEntries(Object.entries(${JSON.stringify(s.rects)}).map(([k, sel]) => {
      const b = document.querySelector(sel)?.getBoundingClientRect();
      return [k, b ? { x: Math.round(b.x), y: Math.round(b.y), w: Math.round(b.width), h: Math.round(b.height) } : null];
    })))`));
  }
  const r = await chrome.send("Page.captureScreenshot", { format: "jpeg", quality: 92 });
  writeFileSync(here(`build/shots/${s.name}.jpg`), Buffer.from(r.result.data, "base64"));
  console.log("shot", s.name);
}
writeFileSync(here("build/shots/rects.json"), JSON.stringify({ page: { w: W, h: H }, ...rects }, null, 1) + "\n");
chrome.close();
