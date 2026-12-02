// The Script panel of the glyph editor and animator under node (site/js/glyph-tools/glyph_script_panel.js),
// on a small fake page: what the caption, the slider, Play, the message and the page's buttons show
// after each run. Run by test/test_glyph_script.py.
import { readFileSync } from "node:fs";
import vm from "node:vm";

const ROOT = new URL("../", import.meta.url);
for (const f of ["glyph_anim_core.js", "glyph_font3x5.js", "glyph_text.js", "glyph_script.js", "glyph_script_panel.js"]) {
  vm.runInThisContext(readFileSync(new URL(`site/js/glyph-tools/${f}`, ROOT), "utf8"), { filename: f });
}
const P = globalThis.GlyphScriptPanel, S = globalThis.GlyphScript;
const ok = (name, pass) => { console.log(`${pass ? "OK  " : "FAIL"} ${name}`); if (!pass) process.exitCode = 1; };

/** A fake page: the elements keep their properties, the timers wait until tick(). */
function page({ theme = "light" } = {}) {
  const timers = new Map(), scheme = [];
  let id = 0, dark = theme === "dark";
  const palette = () => (dark ? { "--cell-off": "#1d2024", "--ink": "#e8e6e1" } : { "--cell-off": "#dcdad3", "--ink": "#16181c" });
  const fills = [];
  const make = (tag) => {
    const kids = [], on = {}, classes = new Set();
    const n = {
      tagName: tag.toUpperCase(), kids, width: 300, height: 150, disabled: false, value: "", textContent: "",
      classList: { add: (c) => classes.add(c), remove: (c) => classes.delete(c), contains: (c) => classes.has(c),
        toggle: (c, f) => (f ?? !classes.has(c) ? classes.add(c) : classes.delete(c)) },
      append: (...k) => kids.push(...k), replaceChildren: (...k) => kids.splice(0, kids.length, ...k),
      setAttribute: (k, v) => { n[`@${k}`] = String(v); },
      addEventListener: (t, fn) => (on[t] ??= []).push(fn),
      dispatchEvent: (e) => { for (const fn of on[e.type] ?? []) fn(e); n[`on${e.type}`]?.(e); },
      focus() {}, select() {}, setSelectionRange(a, b) { n.sel = [a, b]; },
      getContext: () => ({ set fillStyle(v) { this._s = v; }, get fillStyle() { return this._s; }, fillRect(x, y, w, h) { fills.push([this._s, w, h]); } }),
    };
    return n;
  };
  const store = new Map();
  const win = {
    setTimeout: (fn) => { timers.set(++id, fn); return id; }, clearTimeout: (t) => timers.delete(t),
    setInterval: () => 0, clearInterval: () => {},
    localStorage: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) },
    getComputedStyle: () => ({ getPropertyValue: (v) => palette()[v] ?? "" }),
    matchMedia: () => ({ addEventListener: (t, fn) => scheme.push(fn) }),
    Event: class { constructor(type) { this.type = type; } },
  };
  const doc = { createElement: make, defaultView: win, documentElement: make("html") };
  win.document = doc;
  const box = make("div");
  box.ownerDocument = doc;
  return {
    box, fills, store,
    tick: () => { const fns = [...timers.values()]; timers.clear(); fns.forEach((fn) => fn()); },
    pending: () => timers.size,
    setTheme: (t) => { dark = t === "dark"; scheme.forEach((fn) => fn()); },
  };
}

/** The panel's parts, found by what they are. */
function parts(box) {
  const all = [];
  const walk = (n) => { all.push(n); n.kids?.forEach(walk); };
  box.kids.forEach(walk);
  const by = (pred) => all.find(pred);
  return {
    text: by((n) => n.tagName === "TEXTAREA"), msg: by((n) => n.className === "script-msg"),
    caption: by((n) => n.className?.includes("script-frame")), pick: by((n) => n.type === "range"),
    view: by((n) => n.tagName === "CANVAS"), examples: by((n) => n.tagName === "SELECT"),
    button: (label) => by((n) => n.tagName === "BUTTON" && n.textContent === label),
  };
}
const type = (pg, p, value) => { p.text.value = value; p.text.dispatchEvent({ type: "input" }); };

// 1. After an error the panel shows no frame of an old run.
{
  const pg = page(), took = [];
  const panel = P.panel(pg.box, { size: () => [16, 16], actions: [{ label: "Take", run: (fs, i) => took.push([fs, i]) }] });
  const p = parts(pg.box);
  type(pg, p, "frames 12\neach f:\n  clear\n  pixel f,0"); pg.tick();
  p.pick.value = "5"; p.pick.oninput();
  const good = [p.caption.textContent, p.pick.disabled, (p.button("Play") ?? p.button("Pause")).disabled];
  type(pg, p, "frames 12\neach f:\n  clear\n  pixl f,0"); pg.tick();
  const play = p.button("Play") ?? p.button("Pause");
  ok("after an error the caption, the slider, Play and the page's button show no frame of the old run",
     good[0] === "Frame 5 of 12" && !good[1] && !good[2]
     && p.caption.textContent === "No frames" && p.pick.disabled && play.disabled && p.button("Take").disabled
     && p.msg.classList.contains("error") && /^Line 4:/.test(p.msg.textContent) && p.view.width === 128);
  type(pg, p, "frames 3\neach f:\n  clear\n  pixel f,0"); pg.tick();
  ok("after the fix the panel counts the new frames, and the message is not an error",
     p.caption.textContent === "Frame 3 of 3" && !p.pick.disabled && p.pick.max === 3 && !p.msg.classList.contains("error")
     && p.msg.textContent === "3 frames of 16 x 16." && p.msg.title === "" && panel.result.frames.length === 3);

  // 2. A click in the wait after typing takes the frames of the new text.
  type(pg, p, "pixel 0,0"); pg.tick();
  type(pg, p, "pixel 5,5");
  const waiting = pg.pending();
  p.button("Take").onclick();
  ok("a click in the 200 ms wait after typing runs the new text first, and the button takes its frame",
     waiting === 1 && pg.pending() === 0 && took.at(-1)[0][0][5][5] === "#" && took.at(-1)[0][0][0][0] === ".");

  // 3. An empty script, or one of notes only, gives no frames and turns the button off, without red.
  for (const t of ["", "# a note only\n"]) {
    type(pg, p, t); pg.tick();
    const before = took.length;
    p.button("Take").onclick();
    ok(`an empty script (${JSON.stringify(t)}) turns the page's button off and says so, not as an error`,
       p.button("Take").disabled && took.length === before && /empty/.test(p.msg.textContent) && !p.msg.classList.contains("error")
       && p.caption.textContent === "No frames");
  }
}

// 4. The paused preview follows a change of theme.
{
  const pg = page();
  P.panel(pg.box, { size: () => [8, 8], actions: [] });
  const p = parts(pg.box);
  type(pg, p, "pixel 0,0"); pg.tick();
  const n = pg.fills.length;
  pg.setTheme("dark");
  ok("a change of theme draws the preview again in the dark colours, also with one frame and no play",
     pg.fills.length > n && pg.fills.slice(n).some(([c]) => c === "#1d2024") && pg.fills.slice(n).some(([c]) => c === "#e8e6e1"));
}

// 5. The size: a new canvas size runs the script again.
{
  const pg = page();
  let size = [16, 16];
  const panel = P.panel(pg.box, { size: () => size, actions: [] });
  const p = parts(pg.box);
  type(pg, p, "pixel width-1,height-1"); pg.tick();
  size = [11, 7];
  panel.refresh();
  ok("refresh after a resize runs the script at the new size", p.msg.textContent === "1 frame of 11 x 7." && panel.result.frames[0][6][10] === "#");
  size = null;
  panel.refresh();
  ok("with no drawing the panel asks for one, and nothing is red", p.msg.textContent === "Make or open a drawing first." && !p.msg.classList.contains("error"));
}

// 6. The examples: each one runs, and the picker goes back to its label.
{
  const pg = page();
  const panel = P.panel(pg.box, { size: () => [16, 16], actions: [] });
  const p = parts(pg.box);
  const good = S.EXAMPLES.every(([name, text], i) => {
    p.examples.value = String(i); p.examples.onchange();
    return p.text.value === text && p.examples.value === "" && panel.result.frames?.length > 0 && pg.store.get("glyph-tools.script") === text;
  });
  ok(`each of the ${S.EXAMPLES.length} examples goes in the box, runs at once and is kept; the picker goes back to its label`,
     good && S.EXAMPLES.length >= 3 && p.examples.kids.length === S.EXAMPLES.length + 1);
}
