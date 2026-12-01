// Renders the films to video/out.
//   node video/render.mjs                 both films
//   node video/render.mjs 30              one of them
//   node video/render.mjs 30 --frames=0,4500,29000    stills of those moments (ms) in build/check, to look at
//   node video/render.mjs --data          only the data and the narration, to watch film.html?v=30&play
//   node video/render.mjs --sound         the films again from the frames already rendered, after a change of voice
// Before this: node video/shots.mjs (the pictures) and uv run video/voice.py (the spoken lines).
//
// How: film.html draws any moment on demand. Each frame is asked for, photographed in headless
// Chrome and piped to ffmpeg; the narration is laid under it afterwards, so a change of voice
// needs no new frames.
import { spawn, execFileSync } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { launch, sleep } from "./chrome.mjs";

const here = (p) => fileURLToPath(new URL(p, import.meta.url));
const json = (p) => JSON.parse(readFileSync(here(p), "utf-8"));
const FPS = 30, SIZE = 1080;
/** A breath before each line and after it, in ms. */
const LEAD = 200, TAIL = 250;

const script = json("script.json");
const timings = json("build/audio/timings.json");
const rects = json("build/shots/rects.json");

/**
 * When each scene starts and ends, in ms. A scene lasts as long as its spoken line (measured by
 * voice.py) plus a breath either side; the time left over is shared out by each scene's
 * `breathe`, so the film is exactly as long as it says.
 */
function timeline(name) {
  const film = script.films[name];
  const total = film.seconds * 1000;
  const said = film.scenes.map((s) => Math.round((timings[name][s.id] ?? 0) * 1000));
  const needs = film.scenes.map((s, i) => LEAD + said[i] + TAIL + (s.hold ?? 0) * 1000);
  const spare = total - needs.reduce((a, b) => a + b, 0);
  if (spare < 0) throw new Error(`The ${name} s film is ${(-spare / 1000).toFixed(1)} s too long: shorten a line in script.json`);
  const weight = film.scenes.reduce((n, s) => n + (s.breathe ?? 1), 0);
  let at = 0;
  return film.scenes.map((s, i) => {
    const start = Math.round(at);
    at += needs[i] + (spare * (s.breathe ?? 1)) / weight;
    return { ...s, start, end: i === film.scenes.length - 1 ? total : Math.round(at), sayStart: start + LEAD, sayEnd: start + LEAD + said[i] };
  });
}

const timelines = Object.fromEntries(Object.keys(script.films).map((name) => [name, timeline(name)]));
mkdirSync(here("build/check"), { recursive: true });
mkdirSync(here("out"), { recursive: true });
writeFileSync(here("build/film-data.js"), `window.FILM = ${JSON.stringify({ script, rects, timelines })};\n`);

/** Every spoken line placed where its scene says it, as one track as long as the film. */
function narration(name) {
  const lines = timelines[name].filter((s) => s.say);
  const out = here(`build/audio/narration-${name}.wav`);
  const graph = lines.map((s, i) => `[${i}:a]adelay=${s.sayStart}:all=1[a${i}]`).join(";")
    + `;${lines.map((_, i) => `[a${i}]`).join("")}amix=inputs=${lines.length}:normalize=0,apad[mix]`;
  execFileSync("ffmpeg", ["-y", "-loglevel", "error", ...lines.flatMap((s) => ["-i", here(`build/audio/${name}-${s.id}.wav`)]),
    "-filter_complex", graph, "-map", "[mix]", "-ar", "48000", "-ac", "2", "-t", String(script.films[name].seconds), out]);
  return out;
}

/** The same lines as a subtitle file. The film already shows its words; this is for screen readers. */
function captions(name) {
  const stamp = (ms) => new Date(ms).toISOString().slice(11, 23).replace(".", ",");
  writeFileSync(here(`out/meshora-linkedin-${name}s.srt`),
    timelines[name].filter((s) => s.say).map((s, i) => `${i + 1}\n${stamp(s.sayStart)} --> ${stamp(s.sayEnd)}\n${s.show ?? s.say}\n`).join("\n"));
}

/** The rendered frames with the narration under them, levelled to -16 LUFS: the finished film. */
function sound(name) {
  const out = here(`out/meshora-linkedin-${name}s.mp4`);
  execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-i", here(`build/${name}.video.mp4`), "-i", narration(name),
    // The picture is copied as it is; its header says BT.709 in full, for players that read it
    "-c:v", "copy", "-bsf:v", "h264_metadata=colour_primaries=1:transfer_characteristics=1:matrix_coefficients=1",
    "-af", "loudnorm=I=-16:TP=-1.5:LRA=11", "-c:a", "aac", "-b:a", "192k", "-ar", "48000", "-ac", "2",
    "-t", String(script.films[name].seconds), "-movflags", "+faststart", out]);
  captions(name);
  console.log(`${name} s film: ${out}`);
}

async function render(name, stills) {
  const film = script.films[name];
  const chrome = await launch({ width: SIZE, height: SIZE });
  try {
    await chrome.send("Page.navigate", { url: `${pathToFileURL(here("film.html"))}?v=${name}` });
    let ready;
    for (let i = 0; i < 100 && !ready; i++) {
      await sleep(100);
      ready = await chrome.run("window.filmReady ?? null");
    }
    if (!ready) throw new Error("The film page didn't load");

    const frame = async (ms) => {
      await chrome.run(`seek(${ms})`);
      const shot = await chrome.send("Page.captureScreenshot", { format: "png", optimizeForSpeed: true });
      if (shot.error) throw new Error(shot.error.message);
      return Buffer.from(shot.result.data, "base64");
    };

    if (stills) {
      for (const ms of stills) writeFileSync(here(`build/check/${name}-${String(ms).padStart(5, "0")}.png`), await frame(ms));
      console.log(`${name} s film: ${stills.length} stills in video/build/check`);
      return;
    }

    const video = here(`build/${name}.video.mp4`);
    // Colours are tagged BT.709, which is what a player assumes at this size
    const ffmpeg = spawn("ffmpeg", ["-y", "-loglevel", "error", "-f", "image2pipe", "-framerate", String(FPS), "-c:v", "png", "-i", "-",
      "-vf", "scale=out_color_matrix=bt709:out_range=tv,format=yuv420p,setparams=colorspace=bt709:color_primaries=bt709:color_trc=bt709", "-c:v", "libx264", "-profile:v", "high", "-preset", "slow", "-crf", "17", "-g", "60",
      "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", video], { stdio: ["pipe", "inherit", "inherit"] });
    const frames = film.seconds * FPS;
    for (let f = 0; f < frames; f++) {
      const png = await frame((f * 1000) / FPS);
      if (f === 0 && (png.readUInt32BE(16) !== SIZE || png.readUInt32BE(20) !== SIZE)) throw new Error("The frames aren't 1080 x 1080");
      if (!ffmpeg.stdin.write(png)) await once(ffmpeg.stdin, "drain");
      if (f % 150 === 0) console.log(`${name} s film: ${Math.round(f / FPS)} of ${film.seconds} s`);
    }
    ffmpeg.stdin.end();
    const [code] = await once(ffmpeg, "close");
    if (code) throw new Error(`ffmpeg stopped with ${code}`);
    writeFileSync(here(`out/meshora-linkedin-${name}s-poster.png`), await frame(film.seconds * 1000 - 200));
    sound(name);
  } finally {
    chrome.close();
  }
}

const args = process.argv.slice(2);
const names = args.filter((a) => script.films[a]);
const stills = args.find((a) => a.startsWith("--frames="))?.slice(9).split(",").map(Number);
if (args.includes("--data")) {
  for (const name of Object.keys(script.films)) narration(name);
  console.log("data and narration written: open video/film.html?v=30&play");
} else {
  for (const name of names.length ? names : Object.keys(script.films)) {
    if (args.includes("--sound")) sound(name);
    else await render(name, stills);
  }
}
