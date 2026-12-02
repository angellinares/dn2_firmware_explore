/**
 * Layers for site/glyph-editor.html and site/glyph-animator.html (docs/design/glyph-layers.md).
 *
 * One subject: a picture as a stack of 1-bit layers, and the fuse of the stack into one picture.
 * A picture is rows of the same length, `#` lit and `.` dark, as everywhere in the glyph tools.
 * A stack is an array of layers, the bottom layer first. A layer is {name, mode, visible, held,
 * frames}: `frames` holds one picture for each frame of an animation, or one picture when the
 * layer is held (every frame shows it). The glyph editor's layers are held layers.
 *
 * The fuse starts from a dark picture and takes the visible layers from the bottom up:
 *   add     a lit pixel of the layer lights the pixel            result OR layer
 *   cut     a lit pixel of the layer makes the pixel dark        result AND NOT layer
 *   mask    the pixel stays lit only where the layer is lit      result AND layer
 *   invert  a lit pixel of the layer flips the pixel             result XOR layer
 * Every function returns new values and changes none of its arguments, so a caller's undo can
 * keep the old stack. No DOM here. A classic script; it sets `GlyphLayers`.
 */
(function (root) {
  "use strict";

  const MODES = [
    { id: "add", name: "Add", hint: "Lit pixels light the picture" },
    { id: "cut", name: "Cut", hint: "Lit pixels make the picture dark" },
    { id: "mask", name: "Mask", hint: "The picture shows only where this layer is lit" },
    { id: "invert", name: "Invert", hint: "Lit pixels flip the picture" },
  ];
  const MAX_LAYERS = 16;
  const MAX_SIDE = 128;
  const PROJECT_KIND = "glyph-layers";
  const PROJECT_VERSION = 1;
  /** [result, layer] -> lit, for each mode */
  const RULE = {
    add: (r, l) => r || l,
    cut: (r, l) => r && !l,
    mask: (r, l) => r && l,
    invert: (r, l) => r !== l,
  };

  const isMode = (id) => Object.prototype.hasOwnProperty.call(RULE, id);
  const blank = (w, h) => Array.from({ length: h }, () => ".".repeat(w));
  const sizeOf = (rows) => [rows.length ? rows[0].length : 0, rows.length];
  const isPicture = (rows, w, h) => Array.isArray(rows) && rows.length === h
    && rows.every((r) => typeof r === "string" && r.length === w && /^[.#]*$/.test(r));

  /** UNDER with OVER on it by MODE. The two pictures have one size. */
  function blend(under, over, mode) {
    const rule = RULE[mode];
    if (!rule) throw new Error(`"${mode}" is not a layer mode`);
    return under.map((row, y) => {
      const top = over[y];
      let out = "";
      for (let x = 0; x < row.length; x++) out += rule(row[x] === "#", top[x] === "#") ? "#" : ".";
      return out;
    });
  }

  /** A new layer. PICTURES is one picture (a held layer) or one for each frame. */
  function layer(name, pictures, { mode = "add", visible = true, held = true } = {}) {
    if (!isMode(mode)) throw new Error(`"${mode}" is not a layer mode`);
    const frames = held ? [pictures[0]] : pictures.slice();
    return { name: String(name), mode, visible: !!visible, held: !!held, frames };
  }

  /** A one-layer stack that shows PICTURES: what a file with no layers opens as. */
  const fromFrames = (pictures, name = "Layer 1") => [layer(name, pictures, { held: pictures.length === 1 })];

  /** The frames of an animation: the longest moving layer, or 1 when every layer is held. */
  const frameCount = (stack) => Math.max(1, ...stack.filter((l) => !l.held).map((l) => l.frames.length));

  /** Layer L's picture on frame F. A moving layer shorter than F shows its last picture. */
  const pictureAt = (l, f) => l.frames[l.held ? 0 : Math.min(f, l.frames.length - 1)];

  /** The stack as one picture on frame F. SOLO: that layer alone, as Add, hidden or not. */
  function fuse(stack, w, h, f = 0, solo = -1) {
    if (solo >= 0 && solo < stack.length) return blend(blank(w, h), pictureAt(stack[solo], f), "add");
    let out = blank(w, h);
    for (const l of stack) if (l.visible) out = blend(out, pictureAt(l, f), l.mode);
    return out;
  }

  /** Every frame of the stack, fused. */
  const fuseAll = (stack, w, h) => Array.from({ length: frameCount(stack) }, (_, f) => fuse(stack, w, h, f));

  const nameFree = (stack, base) => {
    const names = new Set(stack.map((l) => l.name));
    if (!names.has(base)) return base;
    for (let n = 2; ; n++) if (!names.has(`${base} ${n}`)) return `${base} ${n}`;
  };

  /** -> {stack, active}: a dark Add layer above layer AT. A moving layer when MOVING, as long as the animation. */
  function add(stack, at, w, h, moving = false) {
    if (stack.length >= MAX_LAYERS) throw new Error(`A picture has ${MAX_LAYERS} layers at most`);
    const n = moving ? frameCount(stack) : 1;
    const fresh = layer(nameFree(stack, `Layer ${stack.length + 1}`), Array.from({ length: n }, () => blank(w, h)), { held: !moving });
    const i = Math.min(Math.max(at + 1, 0), stack.length);
    return { stack: [...stack.slice(0, i), fresh, ...stack.slice(i)], active: i };
  }

  /** -> {stack, active}: a copy of layer AT above it. */
  function duplicate(stack, at) {
    if (stack.length >= MAX_LAYERS) throw new Error(`A picture has ${MAX_LAYERS} layers at most`);
    const l = stack[at];
    const copy = { ...l, name: nameFree(stack, `${l.name} copy`), frames: l.frames.slice() };
    return { stack: [...stack.slice(0, at + 1), copy, ...stack.slice(at + 1)], active: at + 1 };
  }

  /** -> {stack, active}: without layer AT. The last layer stays. */
  function remove(stack, at) {
    if (stack.length <= 1) throw new Error("A picture keeps one layer");
    const out = stack.filter((_, i) => i !== at);
    return { stack: out, active: Math.min(at, out.length - 1) };
  }

  /** -> {stack, active}: layer AT one place up (DIR 1) or down (DIR -1). At an end it stays. */
  function move(stack, at, dir) {
    const to = at + (dir > 0 ? 1 : -1);
    if (to < 0 || to >= stack.length) return { stack, active: at };
    const out = stack.slice();
    [out[at], out[to]] = [out[to], out[at]];
    return { stack: out, active: to };
  }

  /** -> stack: layer AT with the fields of CHANGE (name, mode, visible). */
  function change(stack, at, changes) {
    if (changes.mode !== undefined && !isMode(changes.mode)) throw new Error(`"${changes.mode}" is not a layer mode`);
    const next = { ...stack[at] };
    if (changes.name !== undefined) next.name = String(changes.name).slice(0, 40) || stack[at].name;
    if (changes.mode !== undefined) next.mode = changes.mode;
    if (changes.visible !== undefined) next.visible = !!changes.visible;
    return stack.map((l, i) => (i === at ? next : l));
  }

  /** -> stack: layer AT's picture on frame F replaced by ROWS (a tool drew on it). */
  function paint(stack, at, f, rows) {
    const l = stack[at];
    const i = l.held ? 0 : Math.min(f, l.frames.length - 1);
    return stack.map((x, k) => (k === at ? { ...l, frames: l.frames.map((p, j) => (j === i ? rows : p)) } : x));
  }

  /**
   * -> {stack, active}: layer AT and the layer under it as one layer, by layer AT's mode. The new
   * layer keeps the lower layer's name, mode and visible switch. The fused picture stays the same
   * when the lower layer is the bottom one in the mode Add, or when both are Add. In other cases
   * the layers under the two can show through in another way: the caller tells the user.
   */
  function mergeDown(stack, at) {
    if (at <= 0) throw new Error("The bottom layer has no layer under it");
    const top = stack[at], low = stack[at - 1];
    const held = top.held && low.held;
    const n = held ? 1 : Math.max(top.held ? 1 : top.frames.length, low.held ? 1 : low.frames.length);
    const frames = Array.from({ length: n }, (_, f) => blend(pictureAt(low, f), pictureAt(top, f), top.mode));
    const merged = { ...low, held, frames };
    return { stack: [...stack.slice(0, at - 1), merged, ...stack.slice(at + 1)], active: at - 1 };
  }

  /** Merge down keeps the fused picture for certain: see mergeDown. */
  const mergeIsExact = (stack, at) => at > 0 && stack[at - 1].mode === "add" && stack[at - 1].visible && stack[at].visible
    && (stack[at].mode === "add" || at === 1);

  /** -> {stack, active}: one Add layer that holds the picture as shown, on every frame. */
  function flatten(stack, w, h) {
    const frames = fuseAll(stack, w, h);
    const still = stack.every((l) => l.held);
    return { stack: [layer("Layer 1", still ? [frames[0]] : frames, { held: still })], active: 0 };
  }

  /** -> stack: layer AT held (its picture on frame F for every frame) or moving (a copy on each frame). */
  function setHeld(stack, at, held, f = 0) {
    const l = stack[at];
    if (l.held === !!held) return stack;
    const n = frameCount(stack);
    const frames = held ? [pictureAt(l, f)] : Array.from({ length: n }, () => l.frames[0]);
    return stack.map((x, k) => (k === at ? { ...l, held: !!held, frames } : x));
  }

  /* Frame actions of the animator: they act on every moving layer, so the layers keep one length. */

  /** -> stack: each moving layer's frames through FN(frames, layer). A stack of held layers only gets no change. */
  const eachMoving = (stack, fn) => stack.map((l) => (l.held ? l : { ...l, frames: fn(l.frames.slice(), l) }));

  /** A new frame after frame AT: a copy of frame AT (COPY) or a dark one. */
  const insertFrame = (stack, at, w, h, copy = true) => eachMoving(stack, (fr) => {
    const src = fr[Math.min(at, fr.length - 1)];
    fr.splice(at + 1, 0, copy ? src : blank(w, h));
    return fr;
  });

  /** Without frame AT. The last frame stays. */
  const deleteFrame = (stack, at) => (frameCount(stack) <= 1 ? stack : eachMoving(stack, (fr) => {
    if (fr.length > 1 && at < fr.length) fr.splice(at, 1);
    return fr;
  }));

  /** Frame FROM to the place TO. */
  const moveFrame = (stack, from, to) => eachMoving(stack, (fr) => {
    if (from >= fr.length || to >= fr.length) return fr;
    fr.splice(to, 0, fr.splice(from, 1)[0]);
    return fr;
  });

  /** Frame FROM's pictures copied onto frame TO (the animator's "Copy previous"). */
  const copyFrame = (stack, from, to) => eachMoving(stack, (fr) => {
    if (from < fr.length && to < fr.length) fr[to] = fr[from];
    return fr;
  });

  /** Each moving layer as long as the animation: a short layer gets its last picture again, so the fuse stays the same. */
  const evenOut = (stack) => {
    const n = frameCount(stack);
    return eachMoving(stack, (fr) => { while (fr.length < n) fr.push(fr[fr.length - 1]); return fr; });
  };

  /** A moving layer AT as long as the animation: a held one gets its picture on each frame. */
  const moving = (stack, at) => (stack[at].held ? setHeld(stack, at, false) : evenOut(stack));

  /**
   * -> stack: layer AT holds PICTURES, one for each frame, and is moving. The other moving layers
   * get the same length: dark frames at their end, or their last frames dropped. Held layers stay.
   */
  function setFrames(stack, at, pictures, w, h) {
    const n = pictures.length;
    return stack.map((l, i) => {
      if (i === at) return { ...l, held: false, frames: pictures.slice() };
      if (l.held) return l;
      const fr = l.frames.slice(0, n);
      while (fr.length < n) fr.push(blank(w, h));
      return { ...l, frames: fr };
    });
  }

  /**
   * -> stack: PICTURES as new frames after frame AFTER, on layer AT (made moving when it is held).
   * Each other moving layer gets a dark frame at each new place, so the layers keep one length.
   */
  function insertFrames(stack, at, after, pictures, w, h) {
    const even = moving(stack, at);
    return even.map((l, i) => {
      if (l.held) return l;
      const fr = l.frames.slice(), add = i === at ? pictures : pictures.map(() => blank(w, h));
      fr.splice(Math.min(after + 1, fr.length), 0, ...add);
      return { ...l, frames: fr };
    });
  }

  /** -> stack: every layer held, with its picture on frame F (the glyph editor's still pictures). */
  const toStill = (stack, f = 0) => stack.map((l) => ({ ...l, held: true, frames: [pictureAt(l, f)] }));

  /** A stack that a file with no layers opens as too: one visible Add layer. It needs no storage. */
  const isPlain = (stack) => stack.length === 1 && stack[0].mode === "add" && stack[0].visible;

  /** Every picture of the stack at another size: the top left corner stays, the rest is cut or dark. */
  function resize(stack, w, h) {
    const fit = (rows) => Array.from({ length: h }, (_, y) => ((rows[y] ?? "").slice(0, w)).padEnd(w, "."));
    return stack.map((l) => ({ ...l, frames: l.frames.map(fit) }));
  }

  /** The project file's object for a stack of W x H pictures. */
  const toProject = (stack, w, h) => ({
    kind: PROJECT_KIND, version: PROJECT_VERSION, width: w, height: h,
    layers: stack.map((l) => ({ name: l.name, mode: l.mode, visible: l.visible, held: l.held, frames: l.frames })),
  });

  /** A project object (from a file or from the browser's storage) -> {stack, width, height}, or an Error with a plain reason. */
  function fromProject(data) {
    const bad = (why) => { throw new Error(`This is not a layers file: ${why}`); };
    if (!data || typeof data !== "object" || data.kind !== PROJECT_KIND) bad("it has no glyph-layers mark");
    if (data.version !== PROJECT_VERSION) bad(`it has version ${data.version}, and this page reads version ${PROJECT_VERSION}`);
    const w = data.width, h = data.height;
    if (!Number.isInteger(w) || !Number.isInteger(h) || w < 1 || h < 1 || w > MAX_SIDE || h > MAX_SIDE) bad("its size is not 1 to 128 a side");
    if (!Array.isArray(data.layers) || !data.layers.length || data.layers.length > MAX_LAYERS) bad(`it does not have 1 to ${MAX_LAYERS} layers`);
    const stack = data.layers.map((l, i) => {
      if (!l || typeof l !== "object" || !isMode(l.mode)) bad(`layer ${i + 1} has no known mode`);
      if (!Array.isArray(l.frames) || !l.frames.length || l.frames.length > 128) bad(`layer ${i + 1} does not have 1 to 128 pictures`);
      if (!l.frames.every((p) => isPicture(p, w, h))) bad(`a picture of layer ${i + 1} is not ${w} x ${h}`);
      if (l.held && l.frames.length !== 1) bad(`the held layer ${i + 1} has more than one picture`);
      return { name: String(l.name ?? `Layer ${i + 1}`).slice(0, 40), mode: l.mode, visible: l.visible !== false, held: !!l.held, frames: l.frames.slice() };
    });
    return { stack, width: w, height: h };
  }

  /** The stored layers still give the file's pictures: the file did not change outside the tool. */
  function matches(stack, pictures, w, h) {
    const mine = fuseAll(stack, w, h);
    return mine.length === pictures.length && mine.every((p, f) => p.join("\n") === pictures[f].join("\n"));
  }

  /**
   * -> {stack, kept, stale}: the stack to open for a file's PICTURES (W x H, one for each frame).
   * DATA is the stored project object, or null. The stored layers open when they still fuse to
   * the pictures (kept); otherwise the pictures open as one Add layer, and stale says that stored
   * layers were there. STILL: the glyph editor's held layers; else the animator's moving layer.
   */
  function reopen(data, pictures, w, h, { still = false } = {}) {
    const plain = () => (still ? [layer("Layer 1", [pictures[0]])] : [layer("Layer 1", pictures, { held: false })]);
    if (!data) return { stack: plain(), kept: false, stale: false };
    let p = null;
    try { p = fromProject(data); } catch { p = null; }
    if (!p || p.width !== w || p.height !== h) return { stack: plain(), kept: false, stale: true };
    const stack = still ? toStill(p.stack) : evenOut(p.stack);
    if (!matches(stack, pictures, w, h)) return { stack: plain(), kept: false, stale: true };
    return { stack, kept: true, stale: false };
  }

  const api = {
    MODES, MAX_LAYERS, PROJECT_KIND, PROJECT_VERSION, isMode, blank, sizeOf, blend, layer, fromFrames, frameCount, pictureAt,
    fuse, fuseAll, add, duplicate, remove, move, change, paint, mergeDown, mergeIsExact, flatten, setHeld,
    insertFrame, deleteFrame, moveFrame, copyFrame, mapMoving: eachMoving, evenOut, setFrames, insertFrames, toStill, isPlain,
    resize, toProject, fromProject, matches, reopen,
  };
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.GlyphLayers = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
