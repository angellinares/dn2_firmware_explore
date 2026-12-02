/**
 * The glyph script of site/glyph-editor.html and site/glyph-animator.html: a small language of
 * our own that draws frames, one command on each line.
 *
 * One subject: script text to frames. `parse(text)` gives a program or an error with its line;
 * `run(text, {width, height})` gives the frames (rows of `#` and `.`, as in glyph_anim_core.js)
 * or the error. The text never runs as JavaScript: a tokenizer, a parser and a tree-walking
 * interpreter read it. A script has limits on its frames, its loop passes, its commands and
 * its run time, so it cannot stop the page. The shapes come from glyph_anim_core.js and the
 * text from the 3 x 5 font (glyph_font3x5.js). The random numbers and the noise come from a
 * seed, so a script gives the same frames on every run and in every browser (no Math.random).
 * A classic script; it sets `GlyphScript`.
 */
(function (root) {
  "use strict";

  const LIMITS = { frames: 128, passes: 20000, steps: 200000, ms: 400, reach: 1024, text: 200 };
  const COMMANDS = ["frames", "each", "repeat", "let", "seed", "clear", "invert", "mirror", "flip", "pixel", "line",
    "rect", "rectangle", "circle", "text", "shade", "shift"];
  /** The functions, with the counts of values that each one takes. */
  const FUNCTIONS = { rand: [0, 2], randint: [2], noise: [1, 2, 3] };
  const BUILT_IN = ["width", "height", "center", "centre", ...Object.keys(FUNCTIONS)];
  /** The words inside commands: a name cannot be one of them. */
  const WORDS = ["to", "at", "as", "size", "filled", "dark", "wrap", "ease", "dither"];
  /** The seed of a script that has no seed line. */
  const DEFAULT_SEED = 1;

  /* ---- random numbers and noise ---- */

  /**
   * The mulberry32 generator (Tommy Ettinger's public-domain 32-bit generator): a function that
   * gives the next number from 0 up to 1 (never 1) on each call. It uses integer arithmetic
   * only, so all browsers give the same numbers for the same seed.
   */
  function generator(seed) {
    let a = seed >>> 0;
    return () => {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = Math.imul(a ^ (a >>> 15), a | 1);
      t = (t + Math.imul(t ^ (t >>> 7), t | 61)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  /**
   * Ken Perlin's improved gradient noise (2002) in 3 dimensions. The generator shuffles the
   * permutation table (Fisher-Yates) from `seed`. Returns noise(x, y, z) from 0 to 1: the
   * classic value n as (n + 1) / 2, held inside 0 to 1. It is 0.5 at each whole-number point.
   */
  function noiseField(seed) {
    const next = generator(seed), q = Array.from({ length: 256 }, (_, i) => i);
    for (let i = 255; i > 0; i--) { const j = Math.floor(next() * (i + 1)); [q[i], q[j]] = [q[j], q[i]]; }
    const p = new Uint8Array(512);
    for (let i = 0; i < 512; i++) p[i] = q[i & 255];
    const fade = (t) => t * t * t * (t * (t * 6 - 15) + 10);
    const lerp = (t, a, b) => a + t * (b - a);
    const grad = (h, x, y, z) => {
      h &= 15;
      const u = h < 8 ? x : y, v = h < 4 ? y : h === 12 || h === 14 ? x : z;
      return ((h & 1) ? -u : u) + ((h & 2) ? -v : v);
    };
    return (x, y = 0, z = 0) => {
      const fx = Math.floor(x), fy = Math.floor(y), fz = Math.floor(z);
      const X = fx & 255, Y = fy & 255, Z = fz & 255;
      x -= fx; y -= fy; z -= fz;
      const u = fade(x), v = fade(y), w = fade(z);
      const A = p[X] + Y, AA = p[A] + Z, AB = p[A + 1] + Z, B = p[X + 1] + Y, BA = p[B] + Z, BB = p[B + 1] + Z;
      const n = lerp(w,
        lerp(v, lerp(u, grad(p[AA], x, y, z), grad(p[BA], x - 1, y, z)),
          lerp(u, grad(p[AB], x, y - 1, z), grad(p[BB], x - 1, y - 1, z))),
        lerp(v, lerp(u, grad(p[AA + 1], x, y, z - 1), grad(p[BA + 1], x - 1, y, z - 1)),
          lerp(u, grad(p[AB + 1], x, y - 1, z - 1), grad(p[BB + 1], x - 1, y - 1, z - 1))));
      return Math.min(1, Math.max(0, (n + 1) / 2));
    };
  }

  /** An error that names its line. */
  class ScriptError extends Error {
    constructor(line, message) { super(`Line ${line}: ${message}`); this.line = line; this.plain = message; }
  }

  /* ---- tokens ---- */

  /** The tokens of one line: numbers, words, "text" and the signs. A # starts a comment. */
  function tokens(src, line) {
    const out = [];
    let i = 0;
    while (i < src.length) {
      const c = src[i];
      if (c === " " || c === "\t") { i++; continue; }
      if (c === "#") break;
      if (/[0-9.]/.test(c)) {
        const m = src.slice(i).match(/^(\d+(\.\d*)?|\.\d+)/);
        if (!m) throw new ScriptError(line, `"${c}" is not a number.`);
        out.push({ t: "num", v: +m[0] }); i += m[0].length; continue;
      }
      if (/[A-Za-z_]/.test(c)) {
        const m = src.slice(i).match(/^[A-Za-z_][A-Za-z0-9_-]*/)[0].replace(/-+$/, "");
        // a hyphen joins a curve name (quad-in); "a-b" between two names is a subtraction
        const word = root.GlyphAnim?.EASE[m] ? m : m.split("-")[0];
        out.push({ t: "word", v: word }); i += word.length; continue;
      }
      if (c === '"') {
        const end = src.indexOf('"', i + 1);
        if (end < 0) throw new ScriptError(line, "The text has no closing \" mark.");
        out.push({ t: "str", v: src.slice(i + 1, end) }); i = end + 1; continue;
      }
      if ("+-*/%(),=:".includes(c)) { out.push({ t: c }); i++; continue; }
      throw new ScriptError(line, `The sign "${c}" is not part of the language.`);
    }
    return out;
  }

  /* ---- the parser: lines to a tree ---- */

  /** A reader over the tokens of one line. */
  function reader(toks, line) {
    let p = 0;
    const r = {
      line,
      peek: (k = 0) => toks[p + k],
      next: () => toks[p++],
      done: () => p >= toks.length,
      isWord: (v, k = 0) => toks[p + k]?.t === "word" && toks[p + k].v === v,
      fail: (msg) => { throw new ScriptError(line, msg); },
      word(what) {
        const t = toks[p];
        if (t?.t !== "word") r.fail(`Give ${what} here.`);
        p++; return t.v;
      },
      expect(sign, what) { if (toks[p]?.t !== sign) r.fail(`Put ${what} here.`); p++; },
      /** An expression: + and - over * / and %, then a sign, a number, a name or ( ). */
      expr() {
        let left = r.term();
        while (toks[p]?.t === "+" || toks[p]?.t === "-") { const op = toks[p++].t; left = { op, a: left, b: r.term() }; }
        return left;
      },
      term() {
        let left = r.unary();
        while (toks[p]?.t === "*" || toks[p]?.t === "/" || toks[p]?.t === "%") { const op = toks[p++].t; left = { op, a: left, b: r.unary() }; }
        return left;
      },
      unary() {
        if (toks[p]?.t === "-") { p++; return { op: "neg", a: r.unary() }; }
        if (toks[p]?.t === "+") { p++; return r.unary(); }
        const t = toks[p];
        if (!t) r.fail("A number or a name is missing at the end of the line.");
        if (t.t === "num") { p++; return { num: t.v }; }
        if (t.t === "(") {
          p++;
          const e = r.expr();
          if (toks[p]?.t !== ")") r.fail("A \"(\" has no closing \")\".");
          p++; return e;
        }
        if (t.t === "word") {
          if (t.v === "center" || t.v === "centre") r.fail("center is a point. Use it in place of x,y, or use width/2 and height/2.");
          if (toks[p + 1]?.t === "(") return r.call();
          if (FUNCTIONS[t.v]) r.fail(`${t.v} is a function. Put its values in ( ), as in ${t.v === "noise" ? "noise(x/4, y/4)" : t.v + "(0, 10)"}`);
          p++; return { name: t.v };
        }
        r.fail(`Put a number or a name here, not "${t.t === "str" ? t.v : t.t}".`);
      },
      /** A function and its values in ( ), as in noise(x/4, y/4). */
      call() {
        const fn = toks[p].v, counts = FUNCTIONS[fn];
        if (!counts) r.fail(`There is no function called ${fn}. The functions are ${Object.keys(FUNCTIONS).join(", ")}.`);
        p += 2;
        const args = [];
        if (toks[p]?.t !== ")") {
          for (;;) {
            args.push(r.expr());
            if (toks[p]?.t !== ",") break;
            p++;
          }
        }
        if (toks[p]?.t !== ")") r.fail(`The ( after ${fn} has no closing ).`);
        p++;
        if (!counts.includes(args.length)) {
          const usage = { rand: "no values or two, as in rand() or rand(0, 10)", randint: "two values, as in randint(0, 15)",
            noise: "one, two or three values, as in noise(x/4, y/4, f/8)" }[fn];
          r.fail(`${fn} takes ${usage}.`);
        }
        return { fn, args };
      },
      /** A point: x,y or the word center. */
      point() {
        if (r.isWord("center") || r.isWord("centre")) {
          if ("+-*/%".includes(toks[p + 1]?.t)) r.fail("center is a point, and it takes no sums. Use width/2 and height/2 for sums.");
          p++; return { center: true };
        }
        const x = r.expr();
        r.expect(",", "a comma between x and y");
        return { x, y: r.expr() };
      },
      /** The words and name=value options after the main part of a command. */
      options(words, named) {
        const out = {};
        while (p < toks.length) {
          const t = toks[p];
          if (t.t === "word" && toks[p + 1]?.t === "=" && named.includes(t.v)) {
            if (t.v in out) r.fail(`${t.v}= is there twice.`);
            p += 2; out[t.v] = r.expr(); continue;
          }
          if (t.t === "word" && words.includes(t.v)) { out[t.v] = true; p++; continue; }
          const known = [...words, ...named.map((n) => n + "=")];
          r.fail(`"${t.v ?? t.t}" does not go here.` + (known.length ? ` This command takes ${known.join(", ")}.` : ""));
        }
        return out;
      },
    };
    return r;
  }

  const SHAPE_WORDS = ["filled", "dark"];

  /** One command from one line's tokens. */
  function statement(r) {
    const cmd = r.word("a command");
    const s = { cmd, line: r.line };
    switch (cmd) {
      case "frames": s.n = r.expr(); r.options([], []); break;
      case "seed": if (r.done()) r.fail("Give the seed, as in seed 7"); s.n = r.expr(); r.options([], []); break;
      case "shade":
        if (r.done()) r.fail("Give a value for each pixel, as in shade noise(x/4, y/4) dither");
        s.e = r.expr(); s.o = r.options(["dither", "dark"], []);
        break;
      case "each": s.v = r.word("a name for the frame number, for example each f:"); r.expect(":", "a colon at the end, as in each f:"); break;
      case "repeat":
        s.n = r.expr();
        if (r.isWord("as")) { r.next(); s.v = r.word("a name after as"); }
        r.expect(":", "a colon at the end, as in repeat 4 as i:");
        break;
      case "let": {
        s.v = r.word("a name after let");
        if (BUILT_IN.includes(s.v) || COMMANDS.includes(s.v) || WORDS.includes(s.v)) r.fail(`${s.v} is a word of the language. Use another name.`);
        r.expect("=", "= after the name, as in let r = 3");
        if (r.isWord("ease")) {
          r.next();
          s.from = r.expr();
          if (!r.isWord("to")) r.fail("Put to between the two values, as in let x = ease 0 to 10");
          r.next();
          s.to = r.expr();
          s.curve = "linear";
          if (!r.done()) {
            s.curve = r.word("the name of a curve");
            if (!root.GlyphAnim.EASE[s.curve]) r.fail(`There is no curve called ${s.curve}. Use one of ${Object.keys(root.GlyphAnim.EASE).join(", ")}.`);
          }
        } else s.e = r.expr();
        break;
      }
      case "clear": case "invert": case "mirror": case "flip": break;
      case "pixel": s.at = r.point(); s.o = r.options(["dark"], []); break;
      case "line":
        s.at = r.point();
        if (!r.isWord("to")) r.fail("Put to between the two ends, as in line 0,0 to 8,8");
        r.next(); s.to = r.point(); s.o = r.options(["dark"], []);
        break;
      case "rect": case "rectangle":
        s.cmd = "rect"; s.at = r.point();
        if (r.isWord("to")) { r.next(); s.to = r.point(); }
        else if (r.isWord("size")) { r.next(); s.size = { x: r.expr() }; r.expect(",", "a comma between the width and the height"); s.size.y = r.expr(); }
        else r.fail("Put to and the other corner, or size and the width and height, as in rect 1,1 to 8,6");
        s.o = r.options(SHAPE_WORDS, []);
        break;
      case "circle":
        s.at = r.point(); s.o = r.options(SHAPE_WORDS, ["r"]);
        if (!s.o.r) r.fail("Give the radius, as in circle center r=4");
        break;
      case "text": {
        const t = r.next();
        if (t?.t !== "str") r.fail('Put the text in " marks, as in text "HI" at 1,1');
        if (t.v.length > LIMITS.text) r.fail(`The text is longer than ${LIMITS.text} characters.`);
        s.text = t.v;
        if (!r.isWord("at")) r.fail('Say where the text goes, as in text "HI" at 1,1');
        r.next(); s.at = r.point(); s.o = r.options(["dark"], []);
        break;
      }
      case "shift": s.o = r.options(["wrap"], ["x", "y"]); if (!s.o.x && !s.o.y) r.fail("Give x= or y=, as in shift x=1"); break;
      default: r.fail(`"${cmd}" is not a command. The commands are ${COMMANDS.filter((c) => c !== "rectangle").join(", ")}.`);
    }
    if (!r.done()) r.fail(`"${r.peek().v ?? r.peek().t}" does not go here.`);
    return s;
  }

  /** The script as a tree: {body, frames}. Throws a ScriptError. */
  function parse(text) {
    const lines = String(text).replace(/\r/g, "").split("\n");
    const top = { body: [], indent: 0 }, stack = [top];
    let each = null, open = null;               // `open`: a block line that waits for its first line
    lines.forEach((raw, i) => {
      const line = i + 1, toks = tokens(raw, line);
      if (!toks.length) return;
      const indent = raw.match(/^[ \t]*/)[0].replace(/\t/g, "  ").length;
      if (open) {
        if (indent <= open.indent) throw new ScriptError(open.line, `The lines of the ${open.cmd} block are missing. Indent them under it.`);
        open.block.indent = indent; stack.push(open.block); open = null;
      }
      const depth = stack.length;
      while (stack.length > 1 && indent < stack[stack.length - 1].indent) stack.pop();
      const blk = stack[stack.length - 1];
      if (indent !== blk.indent) {
        throw new ScriptError(line, depth === 1 ? "This line is indented, but there is no each or repeat above it."
          : "This line does not line up with the lines above it.");
      }
      const s = statement(reader(toks, line));
      if (each && blk === top) throw new ScriptError(line, "Put this line before the each block, or indent it to put it in the block.");
      if (s.cmd === "frames" && blk !== top) throw new ScriptError(line, "Put frames at the start of the script, not in a block.");
      if (s.cmd === "each") {
        if (blk !== top) throw new ScriptError(line, "each goes at the left edge. It cannot go in a block.");
        each = s;
      }
      if (s.cmd === "each" || s.cmd === "repeat") { s.block = { body: [] }; open = { block: s.block, indent, line, cmd: s.cmd }; }
      blk.body.push(s);
    });
    if (open) throw new ScriptError(open.line, `The lines of the ${open.cmd} block are missing. Indent them under it.`);
    return { body: top.body };
  }

  /* ---- the interpreter ---- */

  /** Run the script on a width x height canvas. Returns {frames} or {error: {line, message}}. */
  function run(text, { width, height, now = () => Date.now(), limits = {} } = {}) {
    const L = { ...LIMITS, ...limits }, G = root.GlyphAnim;
    let prog;
    try { prog = parse(text); } catch (e) { return fail(e); }
    const W = width, H = height, cx = Math.floor((W - 1) / 2), cy = Math.floor((H - 1) / 2);
    let pic = new Uint8Array(W * H);
    const vars = new Map(), out = [];
    let count = null, frame = null, steps = 0, passes = 0;
    const start = now();
    if (!prog.body.length) {
      const message = "The script is empty. Type a command, or pick an example.";
      return { error: { line: 0, message, text: message, empty: true } };
    }
    // The seed: a seed line sets it. rand goes on along one sequence. noise reads a table made from it.
    let seed = DEFAULT_SEED, random = generator(seed), field = null;
    const fields = new Map();
    const roundWhole = (v) => Math.floor(v + 0.5);
    const finite = (v, fn, line) => { if (!Number.isFinite(v)) throw new ScriptError(line, `A value of ${fn} is too large.`); return v; };
    function noiseAt(x, y, z) {
      if (!field) {
        field = fields.get(seed) ?? noiseField(seed);
        if (fields.size < 256) fields.set(seed, field);
      }
      return field(x, y, z);
    }

    /**
     * An expression as a JavaScript closure, made once for each node of the tree. This is not
     * eval: the closures are fixed code, and the tree only picks which ones join. A shade runs
     * its value once for each pixel, so the speed counts.
     */
    const code = new Map();
    function compile(e, line) {
      if ("num" in e) { const v = e.num; return () => v; }
      if ("fn" in e) {
        const [a, b, c] = e.args.map((x) => compile(x, line)), fn = e.fn;
        if (fn === "rand") return a ? () => { const lo = finite(a(), fn, line); return lo + (finite(b(), fn, line) - lo) * random(); } : () => random();
        if (fn === "randint") {
          return () => {
            const p = finite(a(), fn, line), q = finite(b(), fn, line);
            const lo = roundWhole(Math.min(p, q)), hi = roundWhole(Math.max(p, q));
            return lo + Math.floor(random() * (hi - lo + 1));
          };
        }
        return () => noiseAt(finite(a(), fn, line), b ? finite(b(), fn, line) : 0, c ? finite(c(), fn, line) : 0);
      }
      if ("name" in e) {
        const n = e.name;
        if (n === "width") return () => W;
        if (n === "height") return () => H;
        return () => {
          const v = vars.get(n);
          if (v === undefined) throw new ScriptError(line, `The name "${n}" has no value. Set it first, as in let ${n} = 1`);
          return v;
        };
      }
      const a = compile(e.a, line);
      if (e.op === "neg") return () => -a();
      const b = compile(e.b, line);
      const nonZero = (v) => { if (v === 0) throw new ScriptError(line, "A division by 0 has no answer."); return v; };
      switch (e.op) {
        case "+": return () => a() + b();
        case "-": return () => a() - b();
        case "*": return () => a() * b();
        case "/": return () => { const p = a(); return p / nonZero(b()); };
        default: return () => { const p = a(), q = nonZero(b()); return p - q * Math.floor(p / q); };
      }
    }
    const num = (e, line) => {
      let f = code.get(e);
      if (!f) { f = compile(e, line); code.set(e, f); }
      return f();
    };
    /** A whole number: rounded to the nearest, .5 up, and kept near the canvas. */
    const whole = (e, line, what) => {
      const v = Math.floor(num(e, line) + 0.5);
      if (!Number.isFinite(v) || Math.abs(v) > L.reach) throw new ScriptError(line, `The ${what} is ${Number.isFinite(v) ? v : "too large"}. Keep it between -${L.reach} and ${L.reach}.`);
      return v;
    };
    const pt = (p, line) => (p.center ? [cx, cy] : [whole(p.x, line, "x"), whole(p.y, line, "y")]);
    const plot = (pts, on) => { const v = on ? 1 : 0; for (const [x, y] of pts) if (x >= 0 && y >= 0 && x < W && y < H) pic[y * W + x] = v; };
    const clip = (v, hi) => Math.max(-1, Math.min(hi, v));

    function circle(x, y, r, filled) {
      if (r === 0) return [[x, y]];
      const ring = G.ellipse(x - r, y - r, x + r, y + r, false);
      if (!filled) return ring;
      const spans = new Map();
      for (const [px, py] of ring) { const s = spans.get(py); spans.set(py, s ? [Math.min(s[0], px), Math.max(s[1], px)] : [px, px]); }
      const pts = [];
      for (const [py, [l, rr]] of spans) if (py >= 0 && py < H) for (let px = Math.max(0, l); px <= Math.min(W - 1, rr); px++) pts.push([px, py]);
      return pts;
    }

    let font = null;
    function textRows(s) {
      font ??= root.GlyphText.builtInFonts().find((f) => f.id === "3x5");
      return root.GlyphText.layout(s.text, font, { spacing: 1 });
    }

    function exec(body) {
      for (const s of body) {
        if (++steps > L.steps) throw new ScriptError(s.line, `The script ran more than ${L.steps} commands. Make the loops smaller.`);
        if (now() - start > L.ms) throw new ScriptError(s.line, `The script took longer than ${L.ms} ms. Make it smaller.`);
        const line = s.line, o = s.o ?? {};
        switch (s.cmd) {
          case "frames": {
            const n = whole(s.n, line, "frame count");
            if (n < 1 || n > L.frames) throw new ScriptError(line, `The frame count is ${n}. Give 1 to ${L.frames}.`);
            count = n; break;
          }
          case "let":
            if (s.e) { vars.set(s.v, num(s.e, line)); break; }
            if (frame === null) throw new ScriptError(line, "ease works only in the each block. It needs the frame number.");
            {
              const t = count > 1 ? frame / (count - 1) : 1, a = num(s.from, line), b = num(s.to, line);
              vars.set(s.v, a + (b - a) * G.EASE[s.curve](t));
            }
            break;
          case "seed": {
            const v = num(s.n, line);
            if (!Number.isFinite(v)) throw new ScriptError(line, "The seed is too large.");
            seed = roundWhole(v) >>> 0; random = generator(seed); field = null;
            break;
          }
          case "shade": {
            // x and y are the pixel's place while the value runs. The script's own x and y come back after.
            const kept = ["x", "y"].filter((n) => vars.has(n)).map((n) => [n, vars.get(n)]);
            const v = o.dark ? 0 : 1;
            for (let y = 0; y < H; y++) {
              if (now() - start > L.ms) throw new ScriptError(line, `The script took longer than ${L.ms} ms. Make it smaller.`);
              vars.set("y", y);
              for (let x = 0; x < W; x++) {
                vars.set("x", x);
                if (num(s.e, line) > (o.dither ? G.threshold(x, y) : 0.5)) pic[y * W + x] = v;
              }
            }
            vars.delete("x"); vars.delete("y");
            for (const [n, val] of kept) vars.set(n, val);
            break;
          }
          case "clear": pic.fill(0); break;
          case "invert": for (let i = 0; i < pic.length; i++) pic[i] ^= 1; break;
          case "mirror": { const next = new Uint8Array(W * H); for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) next[y * W + x] = pic[y * W + W - 1 - x]; pic = next; break; }
          case "flip": { const next = new Uint8Array(W * H); for (let y = 0; y < H; y++) next.set(pic.subarray((H - 1 - y) * W, (H - y) * W), y * W); pic = next; break; }
          case "pixel": plot([pt(s.at, line)], !o.dark); break;
          case "line": { const [a, b] = pt(s.at, line), [c, d] = pt(s.to, line); plot(G.line(a, b, c, d), !o.dark); break; }
          case "rect": {
            const [a, b] = pt(s.at, line);
            let c, d;
            if (s.to) [c, d] = pt(s.to, line);
            else {
              const w = whole(s.size.x, line, "width"), h = whole(s.size.y, line, "height");
              if (w < 1 || h < 1) throw new ScriptError(line, "The width and the height of a rectangle are 1 or more.");
              c = a + w - 1; d = b + h - 1;
            }
            // corners one cell past the canvas keep an outline's edges off the canvas
            plot(G.rect(clip(a, W), clip(b, H), clip(c, W), clip(d, H), !!o.filled), !o.dark);
            break;
          }
          case "circle": {
            const [x, y] = pt(s.at, line), r = whole(o.r, line, "radius");
            if (r < 0) throw new ScriptError(line, "The radius is less than 0. Give 0 or more.");
            plot(circle(x, y, r, !!o.filled), !o.dark);
            break;
          }
          case "text": {
            const l = textRows(s);
            if (l.missing.length) throw new ScriptError(line, `The 3 x 5 font has no ${l.missing.join(" ")}.`);
            let [x, y] = pt(s.at, line);
            if (s.at.center) { x = Math.floor((W - l.width) / 2); y = Math.floor((H - l.height) / 2); }
            const pts = [];
            l.rows.forEach((row, dy) => { for (let dx = 0; dx < row.length; dx++) if (row[dx] === "#") pts.push([x + dx, y + dy]); });
            plot(pts, !o.dark);
            break;
          }
          case "shift": {
            const dx = o.x ? whole(o.x, line, "x shift") : 0, dy = o.y ? whole(o.y, line, "y shift") : 0;
            const next = new Uint8Array(W * H);
            for (let y = 0; y < H; y++) {
              for (let x = 0; x < W; x++) {
                let nx = x + dx, ny = y + dy;
                if (o.wrap) { nx = ((nx % W) + W) % W; ny = ((ny % H) + H) % H; }
                if (nx >= 0 && ny >= 0 && nx < W && ny < H) next[ny * W + nx] = pic[y * W + x];
              }
            }
            pic = next;
            break;
          }
          case "repeat": {
            const n = Math.floor(num(s.n, line) + 0.5);
            if (!(n >= 0)) throw new ScriptError(line, "The repeat count is less than 0.");
            for (let i = 0; i < n; i++) {
              if (++passes > L.passes) throw new ScriptError(line, `The loops ran more than ${L.passes} times. Make them smaller.`);
              if (s.v) vars.set(s.v, i);
              exec(s.block.body);
            }
            break;
          }
          case "each": {
            if (count === null) throw new ScriptError(line, "Say how many frames there are before each, as in frames 12");
            for (let f = 0; f < count; f++) {
              if (++passes > L.passes) throw new ScriptError(line, `The loops ran more than ${L.passes} times. Make them smaller.`);
              frame = f; vars.set(s.v, f);
              exec(s.block.body);
              out.push(rows());
            }
            frame = null;
            break;
          }
          default: break;
        }
      }
    }
    const rows = () => Array.from({ length: H }, (_, y) => Array.from(pic.subarray(y * W, (y + 1) * W), (v) => (v ? "#" : ".")).join(""));

    try {
      exec(prog.body);
    } catch (e) { return fail(e); }
    if (!out.length) { const f = rows(); for (let i = 0; i < (count ?? 1); i++) out.push(f.slice()); }
    return { frames: out };
  }

  function fail(e) {
    if (e instanceof ScriptError) return { error: { line: e.line, message: e.plain, text: e.message } };
    return { error: { line: 0, message: "The script stopped: " + e.message, text: "The script stopped: " + e.message } };
  }

  /** The reference: [syntax, what it does] pairs, for the panel's help and the design issue. */
  const REFERENCE = [
    ["frames 12", "Make 12 frames. Put it before each."],
    ["each f:", "Draw the indented lines once for each frame. f is 0 on the first frame."],
    ["repeat 4 as i:", "Do the indented lines 4 times. i is 0, 1, 2 and 3."],
    ["let r = f/2 + 1", "Give a name to a value. Use + - * / % and ( )."],
    ["let x = ease 0 to 10 sine-inout", "In each, a value that goes from 0 on the first frame to 10 on the last."],
    ["seed 7", "Start the random numbers and the noise from 7. Without a seed line, the seed is 1."],
    ["rand(0, 10)", "A random number from 0 up to 10, never 10. rand() goes from 0 up to 1."],
    ["randint(0, 15)", "A random whole number from 0 to 15, both included."],
    ["noise(x/4, y/4, f/8)", "Smooth noise from 0 to 1, with one, two or three values. It is 0.5 at whole numbers, so divide them."],
    ["clear", "Make all pixels dark."],
    ["pixel 3,4", "Light one pixel."],
    ["line 0,8 to 15,8", "A line from one point to another."],
    ["rect 2,2 to 9,6", "A rectangle from one corner to the other. Also: rect 2,2 size 8,5"],
    ["circle center r=4", "A circle round a point, with the radius r."],
    ['text "HI" at 1,1', "Text in the 3 x 5 font, its top left at the point. At center, the text is centred."],
    ["shade noise(x/4, y/4) dither", "Light each pixel where the value is more than 0.5. x and y are the pixel's place. dither gives grey levels."],
    ["filled, dark", "After a shape: filled fills it, dark draws it dark."],
    ["shift x=1 y=-1", "Move the picture. Add wrap to bring the pixels in at the other side."],
    ["mirror, flip, invert", "Mirror left to right, flip top to bottom, or swap lit and dark."],
    ["width, height, center", "The size of the canvas, and its centre point."],
    ["# a note", "The rest of the line is a note, and the script does not read it."],
  ];

  const EXAMPLE = "frames 12\neach f:\n  clear\n  circle center r=f/2\n  line 0,8 to f,8\n  shift x=1\n";

  /** The examples of the panel: [name, script]. */
  const EXAMPLES = [
    ["Growing circle", EXAMPLE],
    ["Moving cloud", "# noise in x, y and time: a cloud that moves\n# add dither for grey levels\nframes 32\neach f:\n  clear\n  shade noise(x/4, y/4, f/8)\n"],
    ["Stars", "# the same stars on each frame, and a new spark on each frame\nframes 8\neach f:\n  clear\n  seed 3\n"
      + "  repeat 10:\n    pixel randint(0, width - 1), randint(0, height - 1)\n  seed 3 + f\n  circle randint(2, width - 3), randint(2, height - 3) r=1\n"],
  ];

  const api = { LIMITS, COMMANDS, FUNCTIONS, WORDS, DEFAULT_SEED, REFERENCE, EXAMPLE, EXAMPLES, ScriptError, tokens, parse, run, generator, noiseField };
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.GlyphScript = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
