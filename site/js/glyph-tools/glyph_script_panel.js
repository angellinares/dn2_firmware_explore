/**
 * The Script panel of site/glyph-editor.html and site/glyph-animator.html: a text box for a
 * glyph script (glyph_script.js), a live preview of the frames it makes, and the page's
 * buttons that take the frames.
 *
 * One subject: the panel's elements. The script runs again a moment after each change, and
 * when the page's canvas size changes. The text stays in the browser's storage. The frames
 * are ordinary frames: the page puts them in its own list, with its own undo. A classic
 * script; it sets `GlyphScriptPanel`.
 */
(function (root) {
  "use strict";

  const STORE = "glyph-tools.script";

  /**
   * The panel in `box`. `o`:
   *   size(): the canvas size [w, h], or null when there is no canvas yet;
   *   actions: [{label, title, run(frames, shown)}]: the page's buttons (`shown`: the index of
   *   the frame in the preview).
   * Returns { refresh(), run(), get result() }.
   */
  function panel(box, o) {
    const S = root.GlyphScript, doc = box.ownerDocument, win = doc.defaultView;
    const el = (tag, props = {}, ...kids) => { const n = Object.assign(doc.createElement(tag), props); n.append(...kids); return n; };
    const css = (v) => win.getComputedStyle(doc.documentElement).getPropertyValue(v).trim();
    let saved = null;
    try { saved = win.localStorage?.getItem(STORE); } catch { /* no storage: the example */ }

    const text = el("textarea", { className: "script-text", spellcheck: false, value: saved ?? S.EXAMPLE, rows: 10 });
    text.setAttribute("aria-label", "Script");
    text.setAttribute("autocapitalize", "off");
    text.setAttribute("autocomplete", "off");
    const msg = el("p", { className: "script-msg" });
    msg.setAttribute("role", "status");
    const view = el("canvas", { className: "px script-view" });
    view.setAttribute("role", "img");
    const pick = el("input", { type: "range", min: 1, max: 1, value: 1 });
    pick.setAttribute("aria-label", "Frame in the preview");
    const caption = el("span", { className: "muted script-frame" });
    const play = el("button", { type: "button", textContent: "Pause" });
    const example = el("select", { className: "script-examples", title: "Put an example script in the box" },
      el("option", { value: "", textContent: "Examples" }),
      ...S.EXAMPLES.map(([name], i) => el("option", { value: String(i), textContent: name })));
    example.setAttribute("aria-label", "Example scripts");
    const buttons = (o.actions ?? []).map((a) => {
      const b = el("button", { type: "button", textContent: a.label });
      if (a.title) b.title = a.title;
      // a click in the wait after typing runs the new text first, so the button never takes old frames
      b.onclick = () => { flush(); if (result?.frames) a.run(result.frames.map((f) => f.slice()), shown); };
      return b;
    });
    const ref = el("dl", { className: "script-ref" });
    for (const [code, what] of S.REFERENCE) ref.append(el("dt", {}, el("code", { textContent: code })), el("dd", { textContent: what }));
    const help = el("details", { className: "script-help" }, el("summary", { textContent: "Script reference" }), ref,
      el("p", { className: "muted", textContent: `One command on each line. Indent the lines of a block under its each or repeat line. `
        + `The script rounds a position or a size to the nearest whole number. `
        + `The random numbers and the noise come from the seed, so a script makes the same frames each time. `
        + `A script makes at most ${S.LIMITS.frames} frames, runs its loops at most ${S.LIMITS.passes} times `
        + `and stops after ${S.LIMITS.ms} ms.` }));
    box.classList.add("script-panel");
    box.replaceChildren(text, msg,
      el("div", { className: "script-preview" }, view, el("div", { className: "bar" }, play, pick, caption)),
      el("div", { className: "bar" }, ...buttons, example), help);

    let result = null, key = "", shown = 0, timer = null, wait = null, playing = true;

    /** The preview, the slider and the caption, from the result of the last run. */
    function draw() {
      const all = result?.frames, f = all?.[shown], n = all?.length ?? 0;
      pick.disabled = n < 2; play.disabled = n < 2;
      // without frames the box keeps the canvas size, so the page does not jump while the user types
      const [w, h] = f ? [f[0].length, f.length] : o.size() ?? [1, 1];
      const s = Math.max(1, Math.min(8, Math.floor(256 / Math.max(w, h * 2))));
      view.width = w * s; view.height = h * s;
      const c = view.getContext("2d");
      c.fillStyle = css("--cell-off"); c.fillRect(0, 0, view.width, view.height);
      if (!f) {
        caption.textContent = "No frames";
        view.setAttribute("aria-label", "Preview, no frames");
        return;
      }
      c.fillStyle = css("--ink");
      f.forEach((r, y) => { for (let x = 0; x < w; x++) if (r[x] === "#") c.fillRect(x * s, y * s, s, s); });
      caption.textContent = `Frame ${shown + 1} of ${n}`;
      pick.max = n; pick.value = shown + 1;
      view.setAttribute("aria-label", `Preview, frame ${shown + 1} of ${n}`);
    }
    function animate() {
      win.clearInterval(timer); timer = null;
      if (playing && result?.frames?.length > 1) timer = win.setInterval(() => { shown = (shown + 1) % result.frames.length; draw(); }, 125);
      play.textContent = playing ? "Pause" : "Play";
    }

    /** Run the script now, at the canvas size. */
    function run() {
      win.clearTimeout(wait); wait = null;
      const size = o.size();
      if (!size) {
        result = null; key = "";
        msg.textContent = "Make or open a drawing first."; msg.classList.remove("error"); msg.title = "";
      } else {
        key = `${size[0]}x${size[1]}\n${text.value}`;
        result = S.run(text.value, { width: size[0], height: size[1] });
        if (result.error) {
          const line = result.error.line > 0;
          msg.textContent = result.error.text;
          msg.classList.toggle("error", !result.error.empty);
          msg.title = line ? "Click to go to the line" : "";
        } else {
          const n = result.frames.length;
          msg.textContent = `${n} frame${n === 1 ? "" : "s"} of ${size[0]} x ${size[1]}.`;
          msg.classList.remove("error"); msg.title = "";
          shown = Math.min(shown, n - 1);
        }
      }
      for (const b of buttons) b.disabled = !result?.frames;
      draw(); animate();
    }
    /** Run again when the text or the size changed since the last run. */
    function refresh() {
      const size = o.size();
      if (!size || key !== `${size[0]}x${size[1]}\n${text.value}`) run();
    }
    /** Run a change that still waits for its timer now. */
    function flush() { if (wait !== null) run(); else refresh(); }

    text.addEventListener("input", () => {
      try { win.localStorage?.setItem(STORE, text.value); } catch { /* kept for this page only */ }
      win.clearTimeout(wait);
      wait = win.setTimeout(run, 200);
    });
    // the colours of the preview follow the theme, also when the preview does not play
    const scheme = win.matchMedia?.("(prefers-color-scheme: dark)");
    scheme?.addEventListener?.("change", () => draw());
    if (win.MutationObserver) new win.MutationObserver(() => draw()).observe(doc.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    msg.onclick = () => {
      const line = result?.error?.line;
      if (!line) return;
      const lines = text.value.split("\n"), from = lines.slice(0, line - 1).join("\n").length + (line > 1 ? 1 : 0);
      text.focus();
      text.setSelectionRange(from, from + (lines[line - 1] ?? "").length);
    };
    pick.oninput = () => { playing = false; shown = +pick.value - 1; draw(); animate(); };
    play.onclick = () => { playing = !playing; animate(); };
    example.onchange = () => {
      const picked = S.EXAMPLES[+example.value];
      example.value = "";
      if (!picked) return;
      // an edit through the browser keeps its undo, so Ctrl+Z brings the user's own script back
      text.focus(); text.select();
      let typed = false;
      try { typed = doc.execCommand?.("insertText", false, picked[1]) && text.value === picked[1]; } catch { /* no edit command */ }
      if (!typed) { text.value = picked[1]; text.dispatchEvent(new win.Event("input")); }
      run();
    };

    run();
    return { refresh, run, flush, get result() { return result; }, get shown() { return shown; }, text, examples: example };
  }

  const api = { panel };
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.GlyphScriptPanel = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
