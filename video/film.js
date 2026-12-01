// Draws one film at any moment. Everything on screen is worked out from the time passed to
// seek(ms): nothing runs on a clock, so a frame can be drawn on its own, twice, or out of order.
// The data (script, scene times, where things are in the screenshots) is build/film-data.js,
// written by render.mjs.
(() => {
  const F = window.FILM;
  const params = new URLSearchParams(location.search);
  const which = params.get("v") || "30";
  const film = F.script.films[which];
  const scenes = F.timelines[which];
  const PAGE = F.rects.page;
  const stage = document.getElementById("stage");

  /** What to draw at a moment; each is given the time in ms. A scene's own show/hide comes before its parts. */
  const tracks = [];
  /** Work that needs the page laid out first, such as where each letter sits. */
  const measured = [];

  const clamp = (x, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, x));
  const out3 = (t) => 1 - (1 - clamp(t)) ** 3;
  const inOut = (t) => ((t = clamp(t)) < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2);
  /** Overshoots a little before it settles, for dots that pop in. */
  const back = (t) => { t = clamp(t); return 1 + 2.70158 * (t - 1) ** 3 + 1.70158 * (t - 1) ** 2; };
  const mix = (a, b, t) => a + (b - a) * t;
  const el = (tag, cls, text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  };
  const picture = (shot) => { const img = el("img"); img.decoding = "sync"; img.src = `build/shots/${shot}.jpg`; return img; };
  const brandMark = () => { const m = el("span", "brand-mark"); for (let i = 0; i < 4; i++) m.append(el("i")); return m; };

  /** Fades in and rises into place from `at`. */
  const appear = (node, at, { ms = 420, rise = 18 } = {}) => tracks.push((t) => {
    const p = out3((t - at) / ms);
    node.style.opacity = p;
    node.style.transform = `translateY(${(1 - p) * rise}px)`;
  });

  /** A prompt typed key by key between t0 and t1, with a caret, pausing after a sentence or a comma. */
  function typed(node, text, t0, t1) {
    node.classList.add("f-typed");
    const chars = [];
    text.split(" ").forEach((word, i) => {
      if (i) node.append(" ");
      const w = el("span", "w");
      for (const ch of word) { const c = el("span", "c", ch); w.append(c); chars.push(c); }
      node.append(w);
    });
    const caret = el("i", "f-caret");
    node.append(caret);
    measured.push(() => {
      const base = node.getBoundingClientRect();
      const pos = chars.map((c) => { const r = c.getBoundingClientRect(); return { left: r.left - base.left, right: r.right - base.left, top: r.top - base.top, h: r.height }; });
      let sum = 0;
      const due = chars.map((c, i) => {
        const before = chars[i - 1]?.textContent ?? "";
        sum += 1 + (/[.?!]/.test(before) ? 6 : /[,:]/.test(before) ? 3 : 0);
        return sum;
      });
      let shown = -1;
      tracks.push((t) => {
        const p = clamp((t - t0) / (t1 - t0));
        let n = 0;
        while (n < due.length && due[n] <= p * sum + 1e-6) n++;
        if (n !== shown) { chars.forEach((c, i) => { c.style.opacity = i < n ? 1 : 0; }); shown = n; }
        const at = n ? pos[n - 1] : { ...pos[0], right: pos[0].left - 4 };
        caret.style.left = `${at.right + 3}px`;
        caret.style.top = `${at.top + at.h * 0.1}px`;
        caret.style.height = `${at.h * 0.8}px`;
        // Steady while typing, blinking once it's done
        caret.style.opacity = p < 1 || Math.floor((t - t1) / 480) % 2 === 0 ? 1 : 0;
      });
    });
  }

  /** An answer that arrives a few words at a time between t0 and t1, a cursor leading it. */
  function streamed(node, text, t0, t1) {
    const words = text.split(" ").map((word, i) => {
      if (i) node.append(" ");
      const w = el("span", "w", word);
      node.append(w);
      return w;
    });
    const cursor = el("i", "f-cursor");
    node.append(cursor);
    measured.push(() => {
      const base = node.getBoundingClientRect();
      const pos = words.map((w) => { const r = w.getBoundingClientRect(); return { left: r.left - base.left, right: r.right - base.left, top: r.top - base.top, h: r.height }; });
      const all = words.reduce((n, w) => n + w.textContent.length + 1, 0);
      let before = 0;
      const due = words.map((w) => { const at = t0 + (t1 - t0) * (before / all); before += w.textContent.length + 1; return at; });
      tracks.push((t) => {
        let last = -1;
        words.forEach((w, i) => { const p = clamp((t - due[i]) / 170); w.style.opacity = p; if (p > 0) last = i; });
        const at = last < 0 ? { ...pos[0], right: pos[0].left - 10 } : pos[last];
        cursor.style.left = `${at.right + 10}px`;
        cursor.style.top = `${at.top + at.h * 0.12}px`;
        cursor.style.height = `${at.h * 0.76}px`;
        cursor.style.opacity = t >= t0 - 200 && t < t1 + 260 ? 0.9 : 0;
      });
    });
  }

  /** The mark's four dots pop in one after another, then the name slides in beside them. */
  function lockup(from) {
    const lock = el("div", "f-mark");
    const m = brandMark();
    const name = el("span", "", "Meshora");
    lock.append(m, name);
    [...m.children].forEach((dot, i) => tracks.push((t) => { dot.style.transform = `scale(${back((t - (from + i * 90)) / 440)})`; }));
    tracks.push((t) => {
      const p = out3((t - (from + 260)) / 520);
      name.style.opacity = p;
      name.style.transform = `translateX(${(1 - p) * -26}px)`;
    });
    return lock;
  }

  // What stands beside the words. Each is given its part of the scene: from p0 to p1.
  const parts = {
    /** Six editors, each with its own config file, some with a token written into it. */
    editors(host, part, p0, p1, s) {
      const grid = el("div", "f-editors");
      const tilt = [-1.4, 1.1, 0.9, -1.2, -1.0, 1.3];
      const gap = Math.min(700, (s.sayEnd - s.start) * 0.13);
      F.script.editors.forEach((e, i) => {
        const card = el("div", "f-file");
        card.append(el("b", "", e.name), el("span", "p", e.path));
        grid.append(card);
        card.style.transform = `rotate(${tilt[i]}deg)`;
        if (!e.token) return;
        const token = el("span", "t", '"API_TOKEN": "••••••••••••"');
        card.append(token);
        const at = p0 + 700 + i * gap;
        tracks.push((t) => {
          const p = back((t - at) / 420);
          token.style.opacity = clamp((t - at) / 160);
          token.style.transform = `scale(${0.8 + 0.2 * p})`;
        });
      });
      host.append(grid);
    },

    mark(host, part, p0) {
      host.append(lockup(p0 + 140));
    },

    /** `meshora sync` typed in a terminal, its real output arriving line by line, each line filling its dot. */
    sync(host, part, p0, p1) {
      const S = F.script.sync;
      const LINE = 36;
      const term = el("div", "f-term");
      const cmd = el("div", "cmd");
      const typedCmd = el("span");
      cmd.append(el("i", "", "$ "), typedCmd);
      const view = el("div", "view");
      const out = el("div", "out");
      view.append(out);
      term.append(cmd, view);

      const matrix = el("div", "f-matrix");
      matrix.append(el("div", "h", "Server"), ...S.editors.map((e) => el("div", "h", e)));
      const dots = {};
      for (const server of S.servers) {
        matrix.append(el("div", "s", server));
        S.editors.forEach((_, col) => {
          const cell = el("div", "d");
          const dot = el("i", "f-dot");
          cell.append(dot);
          matrix.append(cell);
          dots[`${server}/${col}`] = dot;
        });
      }
      for (const [server, col] of S.before.filled) dots[`${server}/${col}`].classList.add("on");
      for (const [server, col] of S.before.kept) dots[`${server}/${col}`].classList.add("kept");

      const wrap = el("div", "f-sync");
      wrap.append(term, matrix);
      host.append(wrap);

      const typeFrom = p0 + 220, typeFor = 520;
      tracks.push((t) => { typedCmd.textContent = S.command.slice(0, Math.round(clamp((t - typeFrom) / typeFor) * S.command.length)); });
      const from = typeFrom + typeFor + 260;
      const step = Math.min(150, (p1 - from - 700) / S.output.length);
      const rows = S.output.map(([text, server, col], i) => {
        const head = text.startsWith("→");
        const row = el("div", head ? "hd" : text.startsWith("+") ? "add" : text.startsWith("~") ? "upd" : "dim", (head ? "" : "  ") + text);
        out.append(row);
        return { row, at: from + i * step, dot: server ? dots[`${server}/${col}`] : null, added: text.startsWith("+") };
      });
      measured.push(() => {
        const fits = Math.floor(view.clientHeight / LINE);
        tracks.push((t) => {
          let shown = 0;
          for (const r of rows) {
            const p = clamp((t - r.at) / 120);
            r.row.style.opacity = p;
            if (p > 0) shown++;
            if (!r.dot) continue;
            const q = (t - r.at) / 380;
            if (r.added) r.dot.classList.toggle("on", q > 0);
            r.dot.style.transform = q > 0 && q < 1 ? `scale(${1 + 0.55 * Math.sin(q * Math.PI)})` : "";
          }
          // The window follows the last line, as a terminal does
          out.style.transform = `translateY(${-Math.max(0, shown - fits) * LINE}px)`;
        });
      });
    },

    /** The dashboard, moving in on one part of a page after another. */
    shots(host, part, p0, p1) {
      const card = el("div", "f-shot");
      const imgs = {};
      for (const m of part.moves) {
        if (imgs[m.shot]) continue;
        imgs[m.shot] = picture(m.shot);
        imgs[m.shot].style.opacity = 0;
        card.append(imgs[m.shot]);
      }
      host.append(card);
      measured.push(() => {
        const cw = card.clientWidth, ch = card.clientHeight;
        /** Where the page sits in the card to show this move: its scale and offset. */
        const frame = (m) => {
          // The whole page: fills the card from its top left corner
          if (m.focus === "page") return { s: Math.max(cw / PAGE.w, ch / PAGE.h), x: 0, y: 0 };
          // A named part of the page (from build/shots/rects.json), or its own x, y, width, height
          const r = Array.isArray(m.focus) ? { x: m.focus[0], y: m.focus[1], w: m.focus[2], h: m.focus[3] } : F.rects[m.shot][m.focus];
          const pad = m.pad ?? 28;
          const s = Math.min(cw / (r.w + pad * 2), ch / (r.h + pad * 2), 2.6);
          const x = cw / 2 - (r.x + r.w / 2) * s, y = ch / 2 - (r.y + r.h / 2) * s;
          // Never past the edge of the page
          return {
            s,
            x: PAGE.w * s > cw ? clamp(x, cw - PAGE.w * s, 0) : (cw - PAGE.w * s) / 2,
            y: PAGE.h * s > ch ? clamp(y, ch - PAGE.h * s, 0) : (ch - PAGE.h * s) / 2,
          };
        };
        const frames = part.moves.map(frame);
        const count = part.moves.length;
        const each = (p1 - p0) / count;
        const TURN = Math.min(760, each * 0.5);
        const place = (img, f, opacity) => {
          img.style.opacity = opacity;
          img.style.transform = `translate(${f.x}px, ${f.y}px) scale(${f.s})`;
        };
        tracks.push((t) => {
          const i = Math.floor(clamp((t - p0) / each, 0, count - 0.0001));
          const next = Math.min(i + 1, count - 1);
          // It starts to move on shortly before this part's time is up
          const turn = i < count - 1 ? inOut((t - (p0 + (i + 1) * each - TURN)) / TURN) : 0;
          // Meanwhile it creeps in, about the middle of the card, so the picture is never quite still
          const k = 1 + 0.03 * clamp((t - (p0 + i * each)) / each);
          const a = { s: frames[i].s * k, x: cw / 2 - (cw / 2 - frames[i].x) * k, y: ch / 2 - (ch / 2 - frames[i].y) * k };
          const b = frames[next];
          for (const img of Object.values(imgs)) img.style.opacity = 0;
          if (part.moves[i].shot === part.moves[next].shot) {
            place(imgs[part.moves[i].shot], { s: mix(a.s, b.s, turn), x: mix(a.x, b.x, turn), y: mix(a.y, b.y, turn) }, 1);
          } else {
            place(imgs[part.moves[i].shot], a, 1);
            place(imgs[part.moves[next].shot], b, turn);
          }
        });
      });
    },

    /** Every other page as a labelled tile, and what has no page of its own as a row of chips. */
    wall(host, part, p0, p1, s) {
      const W = F.script.wall;
      const tiles = el("div", "f-tiles");
      const chips = el("div", "f-chips");
      const gap = clamp((s.sayEnd - s.sayStart) * 0.8 / W.tiles.length, 90, 240);
      W.tiles.forEach((tile, i) => {
        const card = el("div", "f-tile");
        const th = el("div", "th");
        const img = picture(tile.shot);
        th.append(img);
        card.append(th, el("b", "", tile.label));
        tiles.append(card);
        const at = p0 + 160 + i * gap;
        tracks.push((t) => {
          const p = out3((t - at) / 380);
          card.style.opacity = p;
          card.style.transform = `translateY(${(1 - p) * 16}px) scale(${0.96 + 0.04 * p})`;
        });
        // The top left of the page's own content, without the sidebar
        measured.push(() => { const k = th.clientWidth / 760; img.style.transform = `translate(${-216 * k}px, ${-8 * k}px) scale(${k})`; });
      });
      W.chips.forEach((c, i) => {
        const chip = el("span", "", c);
        chips.append(chip);
        appear(chip, p0 + 160 + W.tiles.length * gap + i * 70, { ms: 300, rise: 10 });
      });
      const wrap = el("div", "f-wall");
      wrap.append(tiles, chips);
      host.append(wrap);
    },

    /** The closing card: the mark and name, the last line, where to find it. */
    close(host, part, p0, p1, s) {
      const C = F.script.close;
      const end = el("div", "f-end");
      const line = el("div", "f-line");
      const link = el("div", "f-link", C.link);
      const small = el("div", "f-small", C.small);
      end.append(lockup(p0 + 120), line, link, small);
      host.append(end);
      const shown = s.show ?? s.say;
      // When the name is spoken first and only the rest is shown, the words wait for it
      const lead = s.say.endsWith(shown) ? (1 - shown.length / s.say.length) * (s.sayEnd - s.sayStart) : 0;
      streamed(line, shown, s.sayStart + lead - 120, s.sayStart + lead + (s.sayEnd - s.sayStart - lead) * 0.92);
      const after = Math.min(s.sayEnd + 120, s.end - 1500);
      appear(link, after, { ms: 420, rise: 12 });
      appear(small, after + 160, { ms: 420, rise: 12 });
    },
  };

  // The brand in the corner, gone for the closing card (which has it large)
  const brand = el("div", "f-brand");
  brand.append(brandMark(), "Meshora");
  stage.append(brand);
  const large = scenes.filter((s) => s.visual.some((v) => v.type === "mark" || v.type === "close"));
  tracks.push((t) => {
    const s = large.find((x) => t >= x.start - 220 && t < x.end);
    brand.style.opacity = s ? Math.max(1 - clamp((t - (s.start - 220)) / 220), s === scenes.at(-1) ? 0 : clamp((t - s.end + 220) / 220)) : 1;
  });

  scenes.forEach((s, n) => {
    const root = el("section", `f-scene k-${s.kind}`);
    stage.append(root);
    const first = n === 0, last = n === scenes.length - 1;
    tracks.push((t) => {
      const on = t >= s.start && (last || t < s.end);
      root.style.display = on ? "flex" : "none";
      if (!on) return;
      // The first frame is the film's picture in a feed, so it starts already there
      const fadeIn = first ? 1 : out3((t - s.start) / 280);
      const fadeOut = last ? 1 : 1 - clamp((t - (s.end - 220)) / 220);
      root.style.opacity = Math.min(fadeIn, fadeOut);
      root.style.transform = `translateY(${(1 - fadeIn) * 14}px)`;
    });

    const shown = s.show ?? s.say;
    const spoken = s.sayEnd - s.sayStart;
    if (s.kind !== "close") {
      const text = el("div", "f-text");
      if (s.kind === "ask") {
        const box = el("div", "f-composer");
        const line = el("div");
        line.style.fontSize = `${shown.length <= 110 ? 52 : 44}px`;
        const send = el("div", "f-send");
        const button = el("span", "", "Send");
        send.append(button);
        box.append(line, send);
        text.append(el("div", "f-who", "You"), box);
        const done = s.sayEnd - 250;
        typed(line, shown, s.sayStart - 150, done);
        // Sent: the button is pressed once the prompt is typed
        tracks.push((t) => {
          const press = Math.sin(clamp((t - (done + 220)) / 280) * Math.PI);
          button.style.transform = `scale(${1 - 0.07 * press})`;
          button.style.background = press > 0.15 ? "var(--accent-fill-active)" : "";
        });
      } else {
        const line = el("div", "f-line");
        if (s.kind === "answer") {
          line.style.fontSize = `${shown.length <= 45 ? 76 : 60}px`;
          text.append(line);
        } else {
          const row = el("div", "f-point");
          row.style.fontSize = `${shown.length <= 56 ? 52 : shown.length <= 100 ? 46 : 42}px`;
          const arrow = el("span", "f-arrow", "→");
          row.append(arrow, line);
          text.append(row);
          appear(arrow, s.start + 40, { ms: 300, rise: 0 });
        }
        streamed(line, shown, s.sayStart - 120, s.sayStart + spoken * 0.92);
      }
      root.append(text);
    }

    const visual = el("div", "f-visual");
    root.append(visual);
    let at = s.start;
    s.visual.forEach((part, i) => {
      const p0 = at, p1 = at + (s.end - s.start) * (part.share ?? 1 / s.visual.length);
      const host = el("div", "f-part");
      visual.append(host);
      if (s.visual.length > 1) tracks.push((t) => {
        const fadeIn = i === 0 ? 1 : clamp((t - (p0 - 150)) / 300);
        const fadeOut = i === s.visual.length - 1 ? 1 : 1 - clamp((t - (p1 - 150)) / 300);
        host.style.opacity = Math.min(fadeIn, fadeOut);
      });
      parts[part.type](host, part, p0, p1, s);
      at = p1;
    });
  });

  const draw = (ms) => { for (const track of tracks) track(ms); };

  /** Draw the film as it is at `ms`, and resolve once the browser has painted it. */
  window.seek = (ms) => {
    draw(ms);
    return new Promise((done) => {
      let over = false;
      const end = () => { if (!over) { over = true; done(true); } };
      requestAnimationFrame(() => requestAnimationFrame(end));
      setTimeout(end, 500); // a stalled page mustn't hang the render
    });
  };

  /** Resolves when every picture is decoded and everything is measured: only then is a frame right. */
  window.filmReady = Promise.all([...document.images].map((img) => img.decode()))
    .then(() => document.fonts.ready)
    .then(() => {
      for (const m of measured) m();
      draw(0);
      return { film: which, ms: film.seconds * 1000, scenes: scenes.length };
    });

  // Watching it here with the sound: the picture follows the sound's own clock
  if (params.has("play")) {
    const audio = new Audio(`build/audio/narration-${which}.wav`);
    const button = el("button", "btn btn-primary f-play", "Play with sound");
    document.body.append(button);
    button.onclick = async () => {
      await window.filmReady;
      button.remove();
      await audio.play();
      const tick = () => { draw(audio.currentTime * 1000); if (!audio.ended) requestAnimationFrame(tick); };
      tick();
    };
  }
})();
