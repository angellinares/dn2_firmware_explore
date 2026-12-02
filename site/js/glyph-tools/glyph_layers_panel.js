/**
 * The Layers panel of site/glyph-editor.html and site/glyph-animator.html
 * (docs/design/glyph-layers.md): the stack with the top layer first, the layer actions, solo,
 * and the project file. The browser's storage of the layers is here too.
 *
 * One subject: the panel's elements and the storage. The stack and its actions are the model
 * (glyph_layers.js). The page holds the stack and its undo: each action goes to the page as
 * one new state through `commit`. A classic script; it sets `GlyphLayersPanel`.
 */
(function (root) {
  "use strict";

  const PREFIX = "glyph-tools.layers.";

  /**
   * The layers of each picture in the browser's storage, by KEY. A plain stack (one visible
   * Add layer) is not stored: the file's picture is enough. When the storage fails (it is full,
   * or a private window blocks it), the layers live for this page only, and FAILED(error) runs
   * once so the page can say so.
   */
  function store(win, failed = () => {}) {
    const L = root.GlyphLayers, memory = new Map();
    let broken = false;
    const local = () => { try { return win.localStorage ?? null; } catch { return null; } };
    function lost(e) { if (!broken) { broken = true; failed(e); } }
    return {
      /** The stored project object for KEY, or null. */
      get(key) {
        if (memory.has(key)) return memory.get(key);
        try {
          const text = local()?.getItem(PREFIX + key);
          return text ? JSON.parse(text) : null;
        } catch { return null; }
      },
      /** Keep STACK (W x H pictures) for KEY. */
      put(key, stack, w, h) {
        const data = L.isPlain(stack) ? null : L.toProject(stack, w, h);
        memory.set(key, data);
        if (broken) return;
        const ls = local();
        if (!ls) return lost(new Error("no storage"));
        try {
          if (data) ls.setItem(PREFIX + key, JSON.stringify(data));
          else ls.removeItem(PREFIX + key);
        } catch (e) { lost(e); }
      },
      /** Forget KEY (a deleted animation). */
      drop(key) {
        memory.set(key, null);
        try { local()?.removeItem(PREFIX + key); } catch { /* nothing kept to forget */ }
      },
      get sessionOnly() { return broken; },
    };
  }

  /** The words of an action's status line. */
  const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

  /**
   * The panel in `box`. `o`:
   *   state(): {stack, active, solo} of the picture shown, or null when there is none;
   *   size(): [w, h]; frame(): the frame shown (0 in the glyph editor);
   *   tracks: true in the animator: each layer gets a Held switch;
   *   commit(next, note): the page stores {stack, active, solo} as one undo step and shows the note;
   *   pick(i): layer i is active (not an undo step);
   *   thumb(canvas, rows): draw a small picture;
   *   status(text): the page's status line;
   *   name(): the base of the project file's name;
   *   open(project, fileName): the page puts an opened project ({stack, width, height}) on the picture.
   * Returns { refresh() }.
   */
  function panel(box, o) {
    const L = root.GlyphLayers, doc = box.ownerDocument, win = doc.defaultView;
    const el = (tag, props = {}, ...kids) => { const n = Object.assign(doc.createElement(tag), props); n.append(...kids); return n; };
    const list = el("ol", { className: "layer-list" });
    list.setAttribute("aria-label", "Layers, the top layer first");
    const button = (label, title, run) => {
      const b = el("button", { type: "button", textContent: label, title });
      b.onclick = () => { const s = o.state(); if (s) run(s); };
      return b;
    };
    const commit = (next, note) => o.commit({ solo: false, ...next }, note);

    const add = button("Add", "A new layer above the active layer", (s) => {
      const [w, h] = o.size(), r = L.add(s.stack, s.active, w, h, !!o.tracks);
      commit({ ...r, solo: s.solo }, `Added ${r.stack[r.active].name} above ${s.stack[s.active].name}.`);
    });
    const dup = button("Duplicate", "A copy of the active layer, above it", (s) => {
      const r = L.duplicate(s.stack, s.active);
      commit({ ...r, solo: s.solo }, `${r.stack[r.active].name} is a copy of ${s.stack[s.active].name}.`);
    });
    const del = button("Delete", "Delete the active layer", (s) => {
      const r = L.remove(s.stack, s.active);
      commit({ ...r, solo: s.solo }, `Deleted ${s.stack[s.active].name}. Undo takes it back.`);
    });
    const up = button("Move up", "The active layer one place up", (s) => {
      commit({ ...L.move(s.stack, s.active, 1), solo: s.solo }, `${s.stack[s.active].name} is one place up.`);
    });
    const down = button("Move down", "The active layer one place down", (s) => {
      commit({ ...L.move(s.stack, s.active, -1), solo: s.solo }, `${s.stack[s.active].name} is one place down.`);
    });
    const merge = button("Merge down", "The active layer and the layer under it become one layer", (s) => {
      const top = s.stack[s.active], low = s.stack[s.active - 1], exact = L.mergeIsExact(s.stack, s.active);
      const r = L.mergeDown(s.stack, s.active);
      commit({ ...r, solo: s.solo }, `Merged ${top.name} into ${low.name}.` + (exact ? ""
        : ` The picture can change with this merge, because ${why(s.stack, s.active)}. Look at the canvas. Undo takes it back.`));
    });
    const fuseAll = button("Fuse all", "One layer that holds the picture as it shows", (s) => {
      const [w, h] = o.size();
      commit(L.flatten(s.stack, w, h), `The ${plural(s.stack.length, "layer")} are now one layer.`);
    });
    const soloBox = el("input", { type: "checkbox" });
    soloBox.onchange = () => {
      const s = o.state();
      if (!s) return;
      commit({ ...s, solo: soloBox.checked }, soloBox.checked
        ? `Solo: the canvas shows ${s.stack[s.active].name} alone. The previews and the files keep all the layers.`
        : "Solo is off: the canvas shows all the visible layers.");
    };
    const solo = el("label", { title: "Show the active layer alone on the canvas" }, soloBox, " Solo");
    const save = el("button", { type: "button", textContent: "Save layers", title: "Download the layers as a .json project file" });
    const open = el("button", { type: "button", textContent: "Open layers", title: "Open a .json project file of layers" });
    const note = el("p", { className: "muted layer-note" });

    /** Why a merge down is not exact, in the user's words. */
    function why(stack, at) {
      const top = stack[at], low = stack[at - 1];
      if (!top.visible || !low.visible) return "a hidden layer acts once it is merged";
      if (low.mode !== "add") return `${low.name} is in the mode ${modeName(low.mode)}`;
      return `${top.name} is in the mode ${modeName(top.mode)} and acts on more layers than ${low.name}`;
    }
    const modeName = (id) => L.MODES.find((m) => m.id === id)?.name ?? id;

    save.onclick = () => {
      const s = o.state();
      if (!s) return;
      const [w, h] = o.size();
      const file = root.GlyphTools.download(doc, JSON.stringify(L.toProject(s.stack, w, h), null, 1) + "\n",
        `${o.name()}_layers.json`, "application/json");
      o.status(`Downloaded ${file}: ${plural(s.stack.length, "layer")}. Open layers reads it again.`);
    };
    open.onclick = async () => {
      const f = await root.GlyphTools.pickFile(doc, ".json,application/json");
      if (!f) return;
      try {
        let data;
        try { data = JSON.parse(await f.text()); } catch { throw new Error("This is not a layers file: it is not JSON"); }
        o.open(L.fromProject(data), f.name);
      } catch (e) { o.status(`${f.name}: ${e.message}.`); }
    };

    box.classList.add("layers-panel");
    box.replaceChildren(list,
      el("div", { className: "bar" }, add, dup, del, up, down),
      el("div", { className: "bar" }, merge, fuseAll, solo),
      el("div", { className: "bar" }, save, open), note);

    /* -- the rows: built again when the count changes, else updated in place, so a name keeps its focus -- */
    let rows = [];
    function makeRow() {
      const pick = el("input", { type: "radio", name: "layer-active" });
      const thumb = el("canvas", { className: "px layer-thumb" });
      const name = el("input", { type: "text", className: "layer-name", maxLength: 40, spellcheck: false });
      const mode = el("select", { className: "layer-mode" }, ...L.MODES.map((m) => el("option", { value: m.id, textContent: m.name, title: m.hint })));
      const shown = el("input", { type: "checkbox" });
      const held = el("input", { type: "checkbox" });
      const li = el("li", { className: "layer-row" }, pick, thumb, name, mode,
        el("label", { className: "layer-switch", title: "Show this layer" }, shown, " Shown"));
      if (o.tracks) li.append(el("label", { className: "layer-switch", title: "One picture on every frame" }, held, " Held"));
      const row = { li, pick, thumb, name, mode, shown, held, index: 0 };
      const at = () => row.index;
      pick.onchange = () => o.pick(at());
      li.onclick = (e) => { if (e.target === li || e.target === thumb) o.pick(at()); };
      name.onfocus = () => { if (o.state()?.active !== at()) o.pick(at()); };
      name.onkeydown = (e) => { if (e.key === "Enter") name.blur(); if (e.key === "Escape") { name.value = o.state().stack[at()].name; name.blur(); } };
      name.onchange = () => {
        const s = o.state(), l = s?.stack[at()], text = name.value.trim();
        if (!l || !text || text === l.name) { if (l) name.value = l.name; return; }
        commit({ stack: L.change(s.stack, at(), { name: text }), active: s.active, solo: s.solo }, `${l.name} is now called ${text.slice(0, 40)}.`);
      };
      mode.onchange = () => {
        const s = o.state(), l = s.stack[at()], m = L.MODES.find((x) => x.id === mode.value);
        commit({ stack: L.change(s.stack, at(), { mode: m.id }), active: s.active, solo: s.solo }, `${l.name} is now in the mode ${m.name}: ${m.hint.toLowerCase()}.`);
      };
      shown.onchange = () => {
        const s = o.state(), l = s.stack[at()];
        commit({ stack: L.change(s.stack, at(), { visible: shown.checked }), active: s.active, solo: s.solo },
          shown.checked ? `${l.name} shows.` : `${l.name} is hidden. The files leave it out too.`);
      };
      held.onchange = () => {
        const s = o.state(), l = s.stack[at()], f = o.frame(), before = L.frameCount(s.stack);
        const stack = L.setHeld(s.stack, at(), held.checked, f), after = L.frameCount(stack);
        commit({ stack, active: s.active, solo: s.solo }, (held.checked
          ? `${l.name} is held: it shows the picture of frame ${f + 1} on every frame.`
          : `${l.name} moves: it has its own picture on each of the ${plural(after, "frame")}.`)
          + (after !== before ? ` The animation now has ${plural(after, "frame")}.` : ""));
      };
      return row;
    }

    function refresh() {
      const s = o.state();
      box.hidden = !s;
      if (!s) return;
      const n = s.stack.length;
      if (rows.length !== n) {
        rows = Array.from({ length: n }, makeRow);
        list.replaceChildren(...rows.slice().reverse().map((r) => r.li));
      }
      const f = o.frame();
      rows.forEach((r, i) => {
        const l = s.stack[i];
        r.index = i;
        r.li.classList.toggle("on", i === s.active);
        r.li.classList.toggle("hidden-layer", !l.visible);
        r.pick.checked = i === s.active;
        r.pick.setAttribute("aria-label", `Active layer: ${l.name}`);
        if (doc.activeElement !== r.name) r.name.value = l.name;
        r.name.setAttribute("aria-label", `Name of layer ${i + 1}`);
        r.mode.value = l.mode;
        r.mode.setAttribute("aria-label", `Mode of ${l.name}`);
        r.shown.checked = l.visible;
        r.shown.setAttribute("aria-label", `Show ${l.name}`);
        r.held.checked = l.held;
        r.held.setAttribute("aria-label", `${l.name} is held`);
        o.thumb(r.thumb, L.pictureAt(l, f));
      });
      const full = n >= L.MAX_LAYERS, limit = `A picture has ${L.MAX_LAYERS} layers at most.`;
      add.disabled = dup.disabled = full;
      add.title = full ? limit : "A new layer above the active layer";
      dup.title = full ? limit : "A copy of the active layer, above it";
      del.disabled = n <= 1;
      up.disabled = s.active >= n - 1;
      down.disabled = merge.disabled = s.active <= 0;
      fuseAll.disabled = n <= 1;
      soloBox.checked = !!s.solo;
      const a = s.stack[s.active];
      note.textContent = `${plural(n, "layer")}. The tools draw on ${a.name}` + (s.solo ? ", shown alone." : ".")
        + (a.visible || s.solo ? "" : ` ${a.name} is hidden, so what you draw does not show.`)
        + (full ? ` ${limit}` : "");
    }

    // [ and ] pick the layer under or over the active one, as the other tools' keys do: not while typing
    win.addEventListener("keydown", (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey || (e.key !== "[" && e.key !== "]")) return;
      if (/^(INPUT|TEXTAREA|SELECT)$/.test(e.target?.tagName ?? "") || e.target?.isContentEditable) return;
      const s = o.state();
      if (!s) return;
      const i = s.active + (e.key === "]" ? 1 : -1);
      if (i < 0 || i >= s.stack.length) return;
      e.preventDefault?.();
      o.pick(i);
    });

    refresh();
    return { refresh };
  }

  /** The rows the shortcut help gets for the layers. */
  const SHORTCUTS = [["[ and ]", "Make the layer under or over the active layer active"]];

  /** What the page says once when the storage fails. */
  const LOST = "This browser does not keep the layers, so they last until the page closes. Save layers keeps them in a file.";

  const api = { panel, store, SHORTCUTS, PREFIX, LOST };
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.GlyphLayersPanel = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
