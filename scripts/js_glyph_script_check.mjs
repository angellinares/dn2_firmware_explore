// The glyph script and the centre action of the glyph editor and animator under node: the
// parser, the interpreter, its errors and its limits (site/js/glyph-tools/glyph_script.js), and
// the centre move (centreShift in glyph_tools.js). Run by test/test_glyph_script.py.
import { readFileSync } from "node:fs";
import vm from "node:vm";

const ROOT = new URL("../", import.meta.url);
// The files run in this context, as in a page: a separate vm context makes each look-up of a
// global such as Math slow, and the time checks below would then measure the sandbox.
for (const f of ["glyph_anim_core.js", "glyph_font3x5.js", "glyph_text.js", "glyph_icons.js", "glyph_tools.js", "glyph_script.js"]) {
  vm.runInThisContext(readFileSync(new URL(`site/js/glyph-tools/${f}`, ROOT), "utf8"), { filename: f });
}
const ctx = globalThis;
const G = ctx.GlyphAnim, S = ctx.GlyphScript, T = ctx.GlyphTools, X = ctx.GlyphText, I = ctx.GlyphIcons;
const ok = (name, pass) => { console.log(`${pass ? "OK  " : "FAIL"} ${name}`); if (!pass) process.exitCode = 1; };
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const lit = (rows) => rows.reduce((n, r) => n + (r.match(/#/g)?.length ?? 0), 0);
const at = (rows) => rows.flatMap((r, y) => [...r].flatMap((c, x) => (c === "#" ? [[x, y]] : [])));
const one = (src, w = 8, h = 5) => S.run(src, { width: w, height: h });
const last = (src, w, h) => one(src, w, h).frames.at(-1);
const err = (src, w, h) => one(src, w, h).error ?? {};

// 1. The owner's example.
const ex = S.run(S.EXAMPLE, { width: 17, height: 17 });
ok("the example makes 12 frames of 17 x 17; frame 1 is the centre pixel and the line's one pixel, moved 1 right",
   !ex.error && ex.frames.length === 12 && ex.frames.every((f) => f.length === 17 && f.every((r) => /^[.#]{17}$/.test(r)))
   && same(at(ex.frames[0]), [[1, 8], [9, 8]]));
ok("on the last frame the circle has radius 6 (11/2 rounded up) and the line runs from 1 to 12",
   ex.frames[11][8].slice(1, 13) === "#".repeat(12) && ex.frames[11][2][9] === "#" && ex.frames[11][1][9] === ".");

// 2. Shapes, text and the picture commands.
ok("rect: an outline and a filled box, by two corners or by a size",
   same(last("rect 1,1 to 4,3"), ["........", ".####...", ".#..#...", ".####...", "........"])
   && same(last("rect 1,1 size 4,3 filled"), ["........", ".####...", ".####...", ".####...", "........"])
   && same(last("rectangle 4,3 to 1,1"), last("rect 1,1 to 4,3")));
ok("circle: the same pixels as the Ellipse tool, outline and filled; r=0 is one pixel",
   same(last("circle 4,4 r=3", 9, 9), G.plot(G.blank(9, 9), G.ellipse(1, 1, 7, 7)))
   && same(last("circle 4,4 r=3 filled", 9, 9), G.plot(G.blank(9, 9), G.ellipse(1, 1, 7, 7, true)))
   && lit(last("circle 2,2 r=0")) === 1);
ok("line and pixel; dark draws dark", same(last("line 0,0 to 7,0\npixel 2,2\nline 1,0 to 2,0 dark"), ["#..#####", "........", "..#.....", "........", "........"]));
const font = X.builtInFonts().find((f) => f.id === "3x5"), hi = X.layout("HI", font).rows;
ok("text uses the 3 x 5 font at its top left; at center the text is centred",
   same(last('text "HI" at 0,0', 7, 5), hi)
   && same(last('text "HI" at center', 11, 7), G.paste(G.blank(11, 7), hi, 2, 1)));
ok("mirror, flip and invert",
   same(last("pixel 0,0\nmirror"), G.OPS.flipx(last("pixel 0,0"))) && same(last("pixel 0,0\nflip"), G.OPS.flipy(last("pixel 0,0")))
   && lit(last("pixel 0,0\ninvert")) === 39);
ok("shift moves the picture and drops what leaves it; with wrap it comes in at the other side",
   same(at(last("pixel 7,4\nshift x=1")), []) && same(at(last("pixel 7,4\nshift x=1 y=-1 wrap")), [[0, 3]])
   && same(at(last("pixel 2,2\nshift y=2")), [[2, 4]]));
ok("a shape far off the canvas costs little: a huge outline leaves the canvas dark, a huge filled box lights it all",
   lit(last("rect -1000,-1000 to 1000,1000", 128, 64)) === 0 && lit(last("rect -1000,-1000 to 1000,1000 filled", 128, 64)) === 8192
   && lit(last("circle center r=1000 filled", 128, 64)) === 8192);

// 3. Numbers, names, center, frames and easing.
ok("arithmetic: * before +, ( ), the sign, and % that stays 0 or more",
   same(at(last("let a = 1+3*2\npixel a,0")), [[7, 0]]) && same(at(last("pixel (1+1)*2,-(0-1)")), [[4, 1]])
   && same(at(last("pixel -1 % 4, 7 % 4")), [[3, 3]]) && same(at(last("pixel 2.5, 1.49")), [[3, 1]]));
ok("width, height and center: center is (floor((w-1)/2), floor((h-1)/2)), the rule of the centre action",
   same(at(last("pixel width-1,height-1")), [[7, 4]]) && same(at(last("pixel center", 17, 17)), [[8, 8]])
   && same(at(last("pixel center", 16, 16)), [[7, 7]]));
ok("each runs once for each frame with f from 0; without clear the picture carries on",
   same(one("frames 3\neach f:\n  pixel f,0").frames.map((f) => f[0]), ["#.......", "##......", "###....."]));
ok("without each, the script makes one frame, or frames copies of it",
   one("pixel 0,0").frames.length === 1 && one("frames 4\npixel 0,0").frames.length === 4);
const ease = one("frames 11\neach f:\n  clear\n  let x = ease 0 to 10\n  pixel x,0", 11, 1).frames;
const sine = one("frames 5\neach f:\n  clear\n  let x = ease 0 to 40 sine-in\n  pixel 0,0\n  let y = x", 41, 1);
ok("ease goes from the first value on frame 1 to the second on the last frame, along the curve",
   ease.every((f, i) => f[0].indexOf("#") === i)
   && same(one("frames 3\neach f:\n  clear\n  let x = ease 0 to 40 sine-in\n  pixel x,0", 41, 1).frames.map((f) => f[0].indexOf("#")),
     [0, Math.floor(40 * G.EASE["sine-in"](0.5) + 0.5), 40]) && !sine.error);
ok("repeat runs its block n times with its name from 0; blocks nest",
   same(at(last("repeat 3 as i:\n  repeat 2 as j:\n    pixel i*2,j")), [[0, 0], [2, 0], [4, 0], [0, 1], [2, 1], [4, 1]]));
ok("a # starts a note, blank lines and tabs are fine",
   same(last("# a note\n\npixel 1,1 # here\nrepeat 1:\n\tpixel 2,2"), last("pixel 1,1\npixel 2,2")));

// 4. Errors: the line and a plain message.
const cases = [
  ["lin 0,0", 1, /"lin" is not a command/],
  ["clear\ncircle 1,2", 2, /Give the radius/],
  ["pixel q,1", 1, /"q" has no value/],
  ["pixel 1/0,1", 1, /division by 0/],
  ['text "HI at 0,0', 1, /no closing/],
  ["frames 2\neach f:\n  clear\n pixel 1,1", 4, /does not line up/],
  ["  clear", 1, /no each or repeat above it/],
  ["frames 2\neach f:\nclear", 2, /lines of the each block are missing/],
  ["each f:\n  clear", 1, /how many frames/],
  ["let x = ease 0 to 9", 1, /only in the each block/],
  ["frames 2\neach f:\n  let x = ease 0 to 9 wobbly", 3, /no curve called wobbly/],
  ["frames 0", 1, /Give 1 to 128/],
  ["frames 129", 1, /Give 1 to 128/],
  ["let width = 3", 1, /word of the language/],
  ["frames 2\neach f:\n  clear\npixel 0,0", 4, /before the each block/],
  ["circle center r=2000", 1, /Keep it between -1024 and 1024/],
  ["line 0,0 8,8", 1, /Put to between the two ends/],
  ["pixel 1,1 big", 1, /"big" does not go here/],
  ['text "é" at 0,0', 1, /no é/],
  ["pixel 1;1", 1, /sign ";"/],
  ["circle center+1 r=2", 1, /center is a point/],
];
const bad = cases.filter(([src, line, re]) => { const e = err(src); return e.line !== line || !re.test(e.message) || e.text !== `Line ${line}: ${e.message}`; });
ok(`every error names its line and says what is wrong (${cases.length} cases)`, bad.length === 0);
if (bad.length) for (const [src] of bad) console.log("     ", JSON.stringify(src), JSON.stringify(err(src)));

// 5. Limits: frames, loop passes, commands and time. Never eval.
ok("a loop that does not end stops at the pass limit, with its line",
   /more than 20000 times/.test(err("pixel 0,0\nrepeat 1000000000:\n  clear").message) && err("pixel 0,0\nrepeat 1000000000:\n  clear").line === 2);
ok("nested loops stop at the command or the pass limit",
   /more than/.test(err("repeat 1000:\n  repeat 1000:\n    clear").message));
let clock = 0;
const slow = S.run("repeat 100:\n  clear", { width: 8, height: 8, now: () => (clock += 50) });
ok("a script that runs too long stops at the time limit", /longer than 400 ms/.test(slow.error?.message ?? ""));
const t0 = Date.now(), heavy = S.run("frames 128\neach f:\n  clear\n  circle center r=f filled\n  text \"HELLO\" at f,1\n  shift x=1 wrap", { width: 128, height: 64 });
ok("128 frames of 128 x 64 run inside the limits", !heavy.error && heavy.frames.length === 128 && Date.now() - t0 < 2000);
const src = readFileSync(new URL("site/js/glyph-tools/glyph_script.js", ROOT), "utf8");
ok("the interpreter never runs text as JavaScript: no eval and no Function", !/\beval\s*\(|\bFunction\s*\(|new\s+Function/.test(src));
ok("an empty script, or one of notes only, makes no frames and says so without a line",
   ["", "\n  \n", "# a note\n# another"].every((t) => { const e = err(t); return e.empty === true && e.line === 0 && /empty/.test(e.message); })
   && !one("pixel 0,0").error);

// 6. The centre action (glyph_tools.js).
const dot = G.plot(G.blank(17, 17), [[0, 0]]);
ok("one pixel centres exactly on an odd canvas; on an even one the extra cell goes right and down",
   same(T.centreShift(dot, null), [8, 8]) && same(T.centreShift(G.resize(dot, 16, 16), null), [7, 7])
   && same(T.centreShift(G.plot(G.blank(16, 16), [[0, 0], [1, 1]]), null), [7, 7]));
ok("across moves only x, up and down only y",
   same(T.centreShift(dot, null, "x"), [8, 0]) && same(T.centreShift(dot, null, "y"), [0, 8]));
const two = G.plot(G.blank(17, 9), [[0, 0], [1, 0], [16, 8]]), left = G.maskRect(17, 9, 0, 0, 3, 3);
ok("with a selection only its lit pixels count; a selection with none centres its own box; nothing lit is no move",
   same(T.centreShift(two, left), [7, 4]) && same(T.centreShift(G.blank(17, 9), left), [6, 2])
   && T.centreShift(G.blank(17, 9), null) === null && same(T.centreShift(two, null), [0, 0]));
const moved = G.stamp(G.lift(dot, G.maskAll(17, 17)).base, G.lift(dot, G.maskAll(17, 17)).layer, ...T.centreShift(dot, null)).frame;
ok("the move lands the pixel on the script's center", same(moved, last("pixel center", 17, 17)));
const keys = [...T.TOOLS, ...T.TOGGLES, ...T.ACTIONS].map((t) => t.key).filter(Boolean);
ok("the centre actions have 16 x 16 icons, C is their key, no tool shares it, and the help lists it",
   T.ACTIONS.length === 3 && T.ACTIONS.every((a) => I.ICONS[a.id]?.length === 16 && I.ICONS[a.id].every((r) => /^[.#]{16}$/.test(r)))
   && T.ACTIONS[0].key === "C" && new Set(keys).size === keys.length && T.SHORTCUTS.some(([k]) => k === "C"));
