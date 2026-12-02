// The Layers panel of the glyph editor and animator under node (site/js/glyph-tools/glyph_layers_panel.js),
// on a small fake page: the rows, the buttons and what each action hands the page, the keys, the
// browser's storage and the project file. Then the files: a layered picture writes the same
// glyphs.js and glyph-anims.js text as the same picture on one layer. Run by test/test_glyph_layers.py.
import { readFileSync } from "node:fs";
import vm from "node:vm";

const ROOT = new URL("../", import.meta.url);
const downloads = [], picks = [];
globalThis.GlyphTools = {
  download: (doc, data, filename, type) => { downloads.push({ data, filename, type }); return filename; },
  pickFile: () => Promise.resolve(picks.shift() ?? null),
};
for (const f of ["glyph_anim_core.js", "glyph_layers.js", "glyph_layers_panel.js"]) {
  vm.runInThisContext(readFileSync(new URL(`site/js/glyph-tools/${f}`, ROOT), "utf8"), { filename: f });
}
const P = globalThis.GlyphLayersPanel, L = globalThis.GlyphLayers, G = globalThis.GlyphAnim;
const ok = (name, pass) => { console.log(`${pass ? "OK  " : "FAIL"} ${name}`); if (!pass) process.exitCode = 1; };
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** A fake page: elements keep their properties; the window keeps its key listeners. */
function page() {
  const keys = [];
  const make = (tag) => {
    const kids = [], classes = new Set();
    const n = {
      tagName: tag.toUpperCase(), kids, value: "", textContent: "", checked: false, disabled: false, hidden: false, title: "",
      classList: { add: (c) => classes.add(c), remove: (c) => classes.delete(c), contains: (c) => classes.has(c),
        toggle: (c, f) => ((f ?? !classes.has(c)) ? classes.add(c) : classes.delete(c)) },
      append: (...k) => kids.push(...k), replaceChildren: (...k) => kids.splice(0, kids.length, ...k),
      setAttribute: (k, v) => { n[`@${k}`] = String(v); },
      getContext: () => ({ fillRect() {} }), focus() { doc.activeElement = n; n.onfocus?.(); }, blur() { if (doc.activeElement === n) doc.activeElement = null; n.onchange?.(); },
    };
    return n;
  };
  const win = { addEventListener: (t, fn) => { if (t === "keydown") keys.push(fn); } };
  const doc = { createElement: make, defaultView: win, activeElement: null };
  const box = make("div");
  box.ownerDocument = doc;
  return { box, doc, key: (k, target = { tagName: "BODY" }) => keys.forEach((fn) => fn({ key: k, target, preventDefault() {} })) };
}
/** The panel's parts, found by what they are. */
function parts(box) {
  const all = [];
  const walk = (n) => { all.push(n); n.kids?.forEach(walk); };
  box.kids.forEach(walk);
  const list = all.find((n) => n.tagName === "OL");
  const rows = list.kids.map((li) => {
    const inner = [];
    const w = (n) => { inner.push(n); n.kids?.forEach(w); };
    w(li);
    const boxes = inner.filter((n) => n.type === "checkbox");
    return { li, pick: inner.find((n) => n.type === "radio"), name: inner.find((n) => n.type === "text"),
      mode: inner.find((n) => n.tagName === "SELECT"), shown: boxes[0], held: boxes[1] };
  });
  return {
    rows, button: (label) => all.find((n) => n.tagName === "BUTTON" && n.textContent === label),
    solo: all.find((n) => n.type === "checkbox" && !list.kids.some((li) => li.kids.includes(n)) && all.find((l) => l.tagName === "LABEL" && l.kids.includes(n) && l.kids.includes(" Solo"))),
    note: all.find((n) => n.className === "muted layer-note"),
  };
}

const W = 4, H = 2;
const pic = (a, b) => [a, b];
/** A panel on a fake page, over a page state that each commit replaces. */
function setup(stack, { tracks = false, frame = 0, active = stack.length - 1 } = {}) {
  const pg = page(), log = { commits: [], picks: [], status: [], opened: [] };
  let state = { stack, active, solo: false };
  const panel = P.panel(pg.box, {
    state: () => state, size: () => [W, H], frame: () => frame, tracks,
    commit: (next, note) => { log.commits.push({ next, note }); state = next; panel.refresh(); },
    pick: (i) => { log.picks.push(i); state = { ...state, active: i }; panel.refresh(); },
    thumb: () => {}, status: (t) => log.status.push(t), name: () => "dial",
    open: (p, file) => log.opened.push([p, file]),
  });
  return { pg, panel, log, p: () => parts(pg.box), get state() { return state; } };
}
const base = L.layer("base", [pic("####", "....")]);
const hole = L.layer("hole", [pic(".##.", ".##.")], { mode: "cut" });
const more = L.layer("more", [pic("#...", "#...")]);

// 1. The rows: the top layer first, each with its name, mode and switch; the active one marked.
{
  const t = setup([base, hole]);
  const { rows } = t.p();
  ok("the rows list the top layer first, with each name, mode and visible switch, and the active row marked",
     rows.length === 2 && rows[0].name.value === "hole" && rows[0].mode.value === "cut" && rows[1].name.value === "base"
     && rows[0].shown.checked && rows[0].pick.checked && !rows[1].pick.checked && rows[0].li.classList.contains("on")
     && rows[0].mode.kids.map((o) => o.textContent).join() === "Add,Cut,Mask,Invert");
  ok("the glyph editor's rows have no Held switch", rows.every((r) => r.held === undefined));
}

// 2. Add, duplicate, delete, move: one commit each, with the model's result and a note.
{
  const t = setup([base, hole], { active: 0 });
  t.p().button("Add").onclick();
  const c = t.log.commits.at(-1);
  ok("Add commits one new dark layer above the active one, makes it active and says so",
     t.log.commits.length === 1 && c.next.stack.length === 3 && c.next.active === 1 && c.next.stack[2] === hole && /^Added Layer 3 above base\.$/.test(c.note));
  t.p().button("Duplicate").onclick();
  const copied = t.state.stack.map((l) => l.name);
  t.p().button("Delete").onclick();
  ok("Duplicate and Delete are one commit each: the copy goes above, and Delete takes it out again",
     t.log.commits.length === 3 && same(copied, ["base", "Layer 3", "Layer 3 copy", "hole"])
     && same(t.state.stack.map((l) => l.name), ["base", "Layer 3", "hole"]) && t.state.active === 2);
  t.p().button("Move down").onclick();
  const down = t.state.stack.map((l) => l.name), downAt = t.state.active;
  t.p().button("Move up").onclick();
  ok("Move down and Move up take the active layer one place, and it stays active",
     same(down, ["base", "hole", "Layer 3"]) && downAt === 1 && same(t.state.stack.map((l) => l.name), ["base", "Layer 3", "hole"]) && t.state.active === 2);
}

// 3. What is off: one layer, the bottom, the top, 16 layers.
{
  const t = setup([base]);
  const b = (x) => t.p().button(x).disabled;
  ok("with one layer, Delete, Move up, Move down, Merge down and Fuse all are off; Add and Duplicate are on",
     b("Delete") && b("Move up") && b("Move down") && b("Merge down") && b("Fuse all") && !b("Add") && !b("Duplicate"));
  const full = setup(Array.from({ length: 16 }, (_, i) => L.layer(`l${i}`, [pic("....", "....")])));
  const f = (x) => full.p().button(x);
  ok("with 16 layers, Add and Duplicate are off and their tips and the note give the limit",
     f("Add").disabled && f("Duplicate").disabled && /16 layers at most/.test(f("Add").title) && /16 layers at most/.test(full.p().note.textContent));
}

// 4. Merge down: exact or not, one commit, and the status line says when the picture can change.
{
  const t = setup([base, more]);
  t.p().button("Merge down").onclick();
  ok("an exact merge down commits once and says no more", t.log.commits.length === 1 && t.log.commits[0].note === "Merged more into base.");
  const u = setup([base, more, hole]);
  const before = L.fuse(u.state.stack, W, H);
  u.p().button("Merge down").onclick();
  const n = u.log.commits[0].note;
  ok("a merge down that is not exact is still one commit, and the note says the picture can change and why",
     u.log.commits.length === 1 && /can change/.test(n) && /Undo takes it back/.test(n) && /mode Cut/.test(n)
     && !same(L.fuse(u.state.stack, W, H), before));
  const v = setup([base, { ...more, visible: false }]);
  v.p().button("Merge down").onclick();
  ok("merging a hidden layer is not exact, and the note names the hidden layer as the cause", /hidden layer/.test(v.log.commits[0].note));
  const w = setup([base, more, hole]);
  w.p().button("Fuse all").onclick();
  ok("Fuse all commits one Add layer with the picture as shown",
     w.state.stack.length === 1 && same(L.fuse(w.state.stack, W, H), L.fuse([base, more, hole], W, H)) && /3 layers are now one layer/.test(w.log.commits[0].note));
}

// 5. A row's own controls: mode, visible switch, name.
{
  const t = setup([base, more]);
  const r = t.p().rows[0];
  r.mode.value = "invert"; r.mode.onchange();
  ok("a new mode is one commit, and the note gives the mode and what it does",
     t.state.stack[1].mode === "invert" && /mode Invert: lit pixels flip the picture/.test(t.log.commits.at(-1).note));
  t.p().rows[1].shown.checked = false; t.p().rows[1].shown.onchange();
  ok("the visible switch hides the layer in one commit", t.state.stack[0].visible === false && t.log.commits.length === 2
     && t.p().rows[1].li.classList.contains("hidden-layer"));
  const name = t.p().rows[0].name;
  name.focus(); name.value = "  hand "; name.blur();
  ok("a new name is one commit, without the spaces round it", t.state.stack[1].name === "hand" && t.log.commits.length === 3);
  name.focus(); name.value = "   "; name.blur();
  ok("an empty name changes nothing and the box shows the old name again", t.log.commits.length === 3 && name.value === "hand");
  name.focus(); t.panel.refresh();
  ok("a refresh keeps the row elements, so a name being typed keeps its focus", t.p().rows[0].name === name && t.pg.doc.activeElement === name);
  t.pg.doc.activeElement = null;
  t.p().rows[1].name.focus();
  ok("a click in a name makes that layer active", t.log.picks.at(-1) === 0 && t.state.active === 0);
}

// 6. Solo, and the active layer by its radio button and by the [ and ] keys.
{
  const t = setup([base, more, hole], { active: 2 });
  const p = t.p();
  p.solo.checked = true; p.solo.onchange();
  ok("Solo is one commit, keeps the stack, and says the files keep all the layers",
     t.state.solo === true && t.state.stack.length === 3 && /files keep all the layers/.test(t.log.commits[0].note) && /alone/.test(t.p().note.textContent));
  t.p().rows[2].pick.onchange();
  ok("the radio button of a row makes that layer active, and that is no commit", t.state.active === 0 && t.log.commits.length === 1);
  t.pg.key("]"); t.pg.key("]"); t.pg.key("]");
  ok("] goes one layer up each time, and stops at the top", same(t.log.picks.slice(-2), [1, 2]) && t.state.active === 2);
  t.pg.key("[", { tagName: "INPUT" });
  ok("[ in a text box is typing, not a layer change", t.state.active === 2);
  t.pg.key("[");
  ok("[ goes one layer down", t.state.active === 1);
}

// 7. The animator's Held switch.
{
  const dot = L.layer("dot", [pic("#...", "...."), pic(".#..", "...."), pic("..#.", "....")], { held: false });
  const t = setup([L.layer("ground", [pic("....", "####")]), dot], { tracks: true, frame: 1 });
  const r = t.p().rows;
  ok("each row of the animator has a Held switch that shows the layer's kind", r[0].held.checked === false && r[1].held.checked === true);
  r[0].held.checked = true; r[0].held.onchange();
  const n = t.log.commits[0].note;
  ok("Held on the only moving layer keeps the frame shown, and the note says the animation now has 1 frame",
     t.state.stack[1].held && same(t.state.stack[1].frames, [dot.frames[1]]) && /frame 2 on every frame/.test(n) && /now has 1 frame\./.test(n));
}

// 8. The browser's storage.
{
  const items = new Map();
  const good = { localStorage: { getItem: (k) => items.get(k) ?? null, setItem: (k, v) => items.set(k, v), removeItem: (k) => items.delete(k) } };
  let told = 0;
  const s = P.store(good, () => told++);
  s.put("editor.glyph.lfo4", [base, hole], W, H);
  const kept = items.get("glyph-tools.layers.editor.glyph.lfo4");
  ok("a stack of layers is kept as a project object by its key, and read back", !!kept && same(L.fromProject(JSON.parse(kept)).stack, [base, hole])
     && same(L.fromProject(P.store(good).get("editor.glyph.lfo4")).stack, [base, hole]));
  s.put("editor.glyph.lfo4", [base], W, H);
  ok("a plain stack of one Add layer takes its entry out: the file's picture is enough", !items.has("glyph-tools.layers.editor.glyph.lfo4") && s.get("editor.glyph.lfo4") === null && told === 0);
  const full = { localStorage: { getItem: () => null, setItem: () => { throw new Error("QuotaExceededError"); }, removeItem: () => {} } };
  let fails = 0;
  const f = P.store(full, () => fails++);
  f.put("anim.dial", [base, hole], W, H); f.put("anim.dial", [base, more, hole], W, H); f.put("anim.other", [base, hole], W, H);
  ok("a full storage tells the page once, and the layers stay for this page", fails === 1 && f.sessionOnly && f.get("anim.dial").layers.length === 3);
  const blocked = { get localStorage() { throw new Error("SecurityError"); } };
  let said = 0;
  const b = P.store(blocked, () => said++);
  ok("a blocked storage (a private window) reads as no layers and does not throw",
     b.get("editor.canvas") === null && (b.put("editor.canvas", [base, hole], W, H), said === 1 && b.get("editor.canvas").layers.length === 2));
  items.set("glyph-tools.layers.anim.bad", "{not json");
  ok("a stored entry that is not JSON reads as no layers", P.store(good).get("anim.bad") === null);
}

// 9. The project file: Save layers and Open layers.
{
  const t = setup([base, hole]);
  t.p().button("Save layers").onclick();
  const d = downloads.at(-1);
  ok("Save layers downloads a .json project file named after the picture, that the model reads back",
     d.filename === "dial_layers.json" && d.type === "application/json" && same(L.fromProject(JSON.parse(d.data)).stack, [base, hole])
     && /2 layers/.test(t.log.status.at(-1)));
  const file = (name, text) => ({ name, text: () => Promise.resolve(text) });
  picks.push(file("dial_layers.json", d.data));
  await t.p().button("Open layers").onclick();
  ok("Open layers hands the page the project and the file's name", t.log.opened.length === 1 && t.log.opened[0][1] === "dial_layers.json"
     && same(t.log.opened[0][0].stack, [base, hole]) && t.log.opened[0][0].width === W);
  picks.push(file("notes.json", "{\"kind\":\"other\"}"));
  await t.p().button("Open layers").onclick();
  picks.push(file("broken.json", "not json"));
  await t.p().button("Open layers").onclick();
  ok("a file that is not a layers file opens nothing, and the status line gives the file and the reason",
     t.log.opened.length === 1 && /^notes\.json: This is not a layers file: it has no glyph-layers mark\.$/.test(t.log.status.at(-2))
     && /^broken\.json: This is not a layers file: it is not JSON\.$/.test(t.log.status.at(-1)));
}

// 10. The files: a layered picture writes the same text as the same picture on one layer.
{
  const source = readFileSync(new URL("site/js/mods/glyphs.js", ROOT), "utf8");
  const glyphs = {};
  for (const m of source.matchAll(G.GLYPH_EDIT_RE)) glyphs[m[2]] = m[3].match(/[.#]{16}/g);
  // the still editor's own write of glyphs.js before the layers, to compare with
  const OLD_RE = /(\n  (?:\/\/[^\n]*\n  )?([a-z0-9]+): \[\n)((?:    "[.#]{16}",\n){16})(  \],)/g;
  const oldWrite = (gs) => source.replace(OLD_RE, (all, head, id, rows, tail) => head + gs[id].map((r) => `    "${r}",\n`).join("") + tail);
  const id = Object.keys(glyphs)[0], pictureNow = glyphs[id];
  // the same picture as four layers: a ring, a hole cut in it, a masked window and a flipped corner
  const ring = L.layer("ring", [pictureNow.map((r) => r.replace(/\./g, "#"))]);
  const cut = L.layer("cut", [pictureNow.map((r) => r.replace(/#/g, "x").replace(/\./g, "#").replace(/x/g, "."))], { mode: "cut" });
  const keep = L.layer("keep", [Array.from({ length: 16 }, () => "#".repeat(16))], { mode: "mask" });
  const flip = L.layer("flip", [Array.from({ length: 16 }, (_, y) => (y === 0 ? "#" + ".".repeat(15) : ".".repeat(16)))], { mode: "invert" });
  const flipBack = { ...flip, name: "flip back" };
  const stack = [ring, cut, keep, flip, flipBack];
  const layered = { ...glyphs, [id]: L.fuse(stack, 16, 16) }, plain = { ...glyphs, [id]: L.fuse(L.fromFrames([pictureNow]), 16, 16) };
  ok(`glyphs.js: the ${id} glyph on five layers writes the same text as on one layer, and as the editor wrote it before`,
     same(L.fuse(stack, 16, 16), pictureNow) && G.writeStill(source, layered) === G.writeStill(source, plain)
     && G.writeStill(source, plain) === oldWrite(plain) && G.writeStill(source, glyphs) === source);
  const edited = { ...glyphs, [id]: L.fuse([ring], 16, 16) };
  ok("glyphs.js: an edited glyph is written as the editor wrote it before", G.writeStill(source, edited) === oldWrite(edited) && G.writeStill(source, edited) !== source);
  const anims = G.parse(readFileSync(new URL("site/js/mods/glyph-anims.js", ROOT), "utf8"));
  const [an, a] = Object.entries(anims)[0];
  const blankFrames = a.frames.map(() => G.blank(a.width, a.height));
  // the frames split over a held dark mask, a moving copy and a moving invert that flips twice
  const track = [L.layer("bg", [Array.from({ length: a.height }, () => "#".repeat(a.width))], { mode: "add" }),
    L.layer("frames", a.frames, { held: false, mode: "mask" }),
    L.layer("blink", a.frames, { held: false, mode: "invert" }), L.layer("blink 2", a.frames, { held: false, mode: "invert" }),
    L.layer("none", blankFrames, { held: false, mode: "add" })];
  const one = [L.layer("Layer 1", a.frames, { held: false })];
  const text = (st) => G.serialise({ ...anims, [an]: { ...a, frames: L.fuseAll(st, a.width, a.height) } });
  ok(`glyph-anims.js: the ${an} animation on five tracks writes the same text as on one layer, and as the file has it`,
     text(track) === text(one) && G.serialise({ ...anims }) === text(one) && L.matches(track, a.frames, a.width, a.height));
}
