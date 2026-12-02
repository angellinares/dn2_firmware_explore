// The layers of the glyph editor and animator under node (site/js/glyph-tools/glyph_layers.js):
// the four modes against their truth tables, the fuse of a stack, each layer action, the
// animator's held and moving layers with the frame actions, and the project file.
// Run by test/test_glyph_layers.py.
import { readFileSync } from "node:fs";
import vm from "node:vm";

const ctx = {};
vm.runInNewContext(readFileSync(new URL("../site/js/glyph-tools/glyph_layers.js", import.meta.url), "utf8"), ctx);
const L = ctx.GlyphLayers;
const ok = (name, pass) => { console.log(`${pass ? "OK  " : "FAIL"} ${name}`); if (!pass) process.exitCode = 1; };
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const fails = (fn, word) => { try { fn(); return false; } catch (e) { return String(e.message).includes(word); } };

// 1. The modes. Under "..##" and over ".#.#" give the four input pairs: (0,0) (0,1) (1,0) (1,1).
const U = ["..##"], O = [".#.#"];
ok("Add lights where either is lit", same(L.blend(U, O, "add"), [".###"]));
ok("Cut makes dark where the layer is lit", same(L.blend(U, O, "cut"), ["..#."]));
ok("Mask keeps only where the layer is lit", same(L.blend(U, O, "mask"), ["...#"]));
ok("Invert flips where the layer is lit", same(L.blend(U, O, "invert"), [".##."]));
ok("the four modes are Add, Cut, Mask and Invert, in that order", same(L.MODES.map((m) => m.id), ["add", "cut", "mask", "invert"]));
ok("an unknown mode is refused by name", fails(() => L.blend(U, O, "multiply"), "multiply"));
ok("a blend changes neither picture", same(U, ["..##"]) && same(O, [".#.#"]));

// 2. The fuse.
const W = 4, H = 2;
const pic = (a, b) => [a, b];
const base = L.layer("base", [pic("####", "....")]);
const hole = L.layer("hole", [pic(".##.", ".##.")], { mode: "cut" });
const win = L.layer("win", [pic("##..", "##..")], { mode: "mask" });
const flip = L.layer("flip", [pic("...#", "...#")], { mode: "invert" });
ok("one Add layer fuses to itself", same(L.fuse([base], W, H), pic("####", "....")));
ok("the fuse takes the layers from the bottom up", same(L.fuse([base, hole], W, H), pic("#..#", "....")) && same(L.fuse([hole, base], W, H), pic("####", "....")));
ok("a mask on top shows the lower layers inside its shape only", same(L.fuse([base, win], W, H), pic("##..", "....")));
ok("an invert layer flips lit and dark pixels under it", same(L.fuse([base, flip], W, H), pic("###.", "...#")));
ok("four modes in one stack", same(L.fuse([base, hole, flip, win], W, H), pic("#...", "....")));
ok("a hidden layer does nothing", same(L.fuse([base, { ...hole, visible: false }], W, H), pic("####", "....")));
ok("solo shows one layer alone, whatever its mode or its switch",
   same(L.fuse([base, { ...hole, visible: false }], W, H, 0, 1), pic(".##.", ".##.")));
ok("an empty stack is a dark picture", same(L.fuse([], W, H), pic("....", "....")));

// 3. The layer actions. None changes its argument.
const two = [base, hole];
const frozen = JSON.stringify(two);
const added = L.add(two, 0, W, H);
ok("add puts a dark Add layer above the active one and makes it active",
   added.active === 1 && added.stack.length === 3 && added.stack[1].mode === "add" && same(added.stack[1].frames, [pic("....", "....")])
   && added.stack[0] === base && added.stack[2] === hole);
ok("a new layer gets a name that no layer has", new Set(added.stack.map((l) => l.name)).size === 3);
const dup = L.duplicate(two, 1);
ok("duplicate copies the layer above itself with its mode", dup.active === 2 && dup.stack[2].mode === "cut" && same(dup.stack[2].frames, hole.frames) && dup.stack[2].name !== hole.name);
ok("remove takes the layer out and keeps an active layer", same(L.remove(two, 1).stack, [base]) && L.remove(two, 1).active === 0 && L.remove(two, 0).active === 0);
ok("the last layer stays", fails(() => L.remove([base], 0), "keeps one layer"));
ok("move up and down swap neighbours, and stop at the ends",
   same(L.move(two, 0, 1).stack.map((l) => l.name), ["hole", "base"]) && L.move(two, 0, 1).active === 1
   && L.move(two, 1, 1).stack === two && L.move(two, 0, -1).active === 0);
const renamed = L.change(two, 1, { name: "gap", mode: "invert", visible: false });
ok("change sets the name, the mode and the switch of one layer", renamed[1].name === "gap" && renamed[1].mode === "invert" && renamed[1].visible === false && renamed[0] === base);
ok("change refuses an unknown mode", fails(() => L.change(two, 0, { mode: "x" }), "not a layer mode"));
ok("paint replaces the active layer's picture only", same(L.fuse(L.paint(two, 0, 0, pic("....", "####")), W, H), pic("....", "#..#")));
const full = Array.from({ length: L.MAX_LAYERS }, (_, i) => L.layer(`l${i}`, [pic("....", "....")]));
ok("16 layers is the limit, for add and for duplicate", L.MAX_LAYERS === 16 && fails(() => L.add(full, 0, W, H), "16 layers") && fails(() => L.duplicate(full, 0), "16 layers"));
ok("the actions leave the caller's stack as it was", JSON.stringify(two) === frozen);

// 4. Merge down and fuse all.
for (const m of L.MODES) {
  const top = L.layer("top", [pic(".##.", "#..#")], { mode: m.id });
  const merged = L.mergeDown([base, top], 1);
  ok(`merge down in the mode ${m.name} keeps the picture of a two-layer stack`,
     merged.stack.length === 1 && merged.active === 0 && merged.stack[0].name === "base" && merged.stack[0].mode === "add"
     && same(L.fuse(merged.stack, W, H), L.fuse([base, top], W, H)) && L.mergeIsExact([base, top], 1));
}
const three = [base, L.layer("more", [pic("....", "#...")]), hole];
ok("merge down of two Add layers keeps the picture anywhere in the stack",
   L.mergeIsExact([base, three[1], three[1]], 2) && same(L.fuse(L.mergeDown([base, three[1], three[1]], 2).stack, W, H), L.fuse([base, three[1], three[1]], W, H)));
ok("merge down of a Cut layer above the bottom is reported as not exact, and it does change the picture here",
   !L.mergeIsExact(three, 2) && !same(L.fuse(L.mergeDown(three, 2).stack, W, H), L.fuse(three, W, H)));
ok("the bottom layer has nothing to merge into", fails(() => L.mergeDown(two, 0), "bottom layer"));
const flat = L.flatten([base, hole, flip, win], W, H);
ok("fuse all gives one Add layer with the picture as shown",
   flat.stack.length === 1 && flat.stack[0].mode === "add" && flat.stack[0].held && same(flat.stack[0].frames[0], pic("#...", "....")));

// 5. The animator: held and moving layers.
const f3 = [pic("#...", "...."), pic(".#..", "...."), pic("..#.", "....")];
const dot = L.layer("dot", f3, { held: false });
const ground = L.layer("ground", [pic("....", "####")]);
const scene = [ground, dot];
ok("a stack is as long as its moving layers, and 1 with held layers only", L.frameCount(scene) === 3 && L.frameCount([ground]) === 1);
ok("a held layer shows on every frame under the moving one",
   same(L.fuseAll(scene, W, H), [pic("#...", "####"), pic(".#..", "####"), pic("..#.", "####")]));
ok("a held mask cuts every frame", same(L.fuseAll([dot, L.layer("m", [pic("##..", "....")], { mode: "mask" })], W, H),
                                        [pic("#...", "...."), pic(".#..", "...."), pic("....", "....")]));
const ins = L.insertFrame(scene, 0, W, H);
ok("a new frame is a copy on each moving layer, and held layers keep one picture",
   ins[1].frames.length === 4 && same(ins[1].frames[1], f3[0]) && ins[0].frames.length === 1);
ok("a new dark frame", same(L.insertFrame(scene, 2, W, H, false)[1].frames[3], pic("....", "....")));
ok("delete takes the frame from each moving layer, and the last frame stays",
   same(L.deleteFrame(scene, 1)[1].frames, [f3[0], f3[2]]) && L.deleteFrame([L.layer("one", [f3[0]], { held: false })], 0)[0].frames.length === 1);
ok("move puts a frame at another place on each moving layer", same(L.moveFrame(scene, 0, 2)[1].frames, [f3[1], f3[2], f3[0]]));
const freed = L.setHeld(scene, 0, false);
ok("a held layer made moving gets its picture on every frame", !freed[0].held && freed[0].frames.length === 3 && freed[0].frames.every((p) => same(p, pic("....", "####"))));
const pinned = L.setHeld(scene, 1, true, 1);
ok("a moving layer made held keeps the picture of the frame shown", pinned[1].held && same(pinned[1].frames, [f3[1]]));
ok("add of a moving layer is as long as the animation", L.add(scene, 1, W, H, true).stack[2].frames.length === 3 && !L.add(scene, 1, W, H, true).stack[2].held);
ok("paint on a moving layer changes one frame", same(L.paint(scene, 1, 2, pic("####", "####"))[1].frames.slice(0, 2), f3.slice(0, 2)));
const mergedAnim = L.mergeDown(scene, 1);
ok("merge down of a moving layer on a held one gives a moving layer with every frame",
   !mergedAnim.stack[0].held && same(mergedAnim.stack[0].frames, L.fuseAll(scene, W, H)));
ok("fuse all of an animation keeps every frame", same(L.flatten(scene, W, H).stack[0].frames, L.fuseAll(scene, W, H)) && !L.flatten(scene, W, H).stack[0].held);
ok("copy previous puts frame 1's pictures on frame 2 of each moving layer, and the held layer stays",
   same(L.copyFrame(scene, 0, 1)[1].frames, [f3[0], f3[0], f3[2]]) && L.copyFrame(scene, 0, 1)[0] === ground);
const short = [ground, dot, L.layer("short", [pic("#...", "...."), pic("....", "....")], { held: false })];
ok("even out gives a short moving layer its last picture again, and the fuse stays",
   L.evenOut(short)[2].frames.length === 3 && same(L.fuseAll(L.evenOut(short), W, H), L.fuseAll(short, W, H)));
const two4 = [ground, dot, L.layer("blink", [pic("....", "#..."), pic("....", ".#.."), pic("....", "..#.")], { held: false, mode: "invert" })];
const morphed = L.mapMoving(two4, (fr) => [fr[0], fr[0], ...fr.slice(1)]);
ok("map moving runs once for each moving layer by itself, and keeps the held layer",
   morphed[0] === ground && same(morphed[1].frames, [f3[0], f3[0], f3[1], f3[2]]) && morphed[2].frames.length === 4);
const script5 = Array.from({ length: 5 }, (_, i) => pic("....", "#...".slice(0, 4 - (i % 4)).padStart(4, ".")));
const replaced = L.setFrames(two4, 1, script5, W, H);
ok("replace all frames: the layer gets the new frames, the other moving layer gets dark frames at its end, the held layer stays",
   same(replaced[1].frames, script5) && replaced[2].frames.length === 5 && same(replaced[2].frames[4], pic("....", "....")) && replaced[0] === ground
   && same(L.setFrames(two4, 2, script5.slice(0, 2), W, H)[1].frames, f3.slice(0, 2)) && !L.setFrames(two4, 0, script5, W, H)[0].held);
const inserted = L.insertFrames(two4, 2, 0, [pic("####", "####")], W, H);
ok("add frames after a frame: the active layer gets them, the other moving layer gets a dark frame there",
   inserted[2].frames.length === 4 && same(inserted[2].frames[1], pic("####", "####")) && same(inserted[1].frames[1], pic("....", "....")) && inserted[0] === ground);
const intoHeld = L.insertFrames(two4, 0, 2, [pic("#...", "#...")], W, H);
ok("add frames to a held layer makes it moving first, with its picture on every old frame",
   !intoHeld[0].held && intoHeld[0].frames.length === 4 && same(intoHeld[0].frames[3], pic("#...", "#...")) && same(intoHeld[0].frames[0], pic("....", "####")));
ok("the still form of a stack holds frame F of each layer, every layer held",
   L.toStill(two4, 2).every((l) => l.held && l.frames.length === 1) && same(L.fuse(L.toStill(two4, 2), W, H), L.fuse(two4, W, H, 2)));
ok("a plain stack is one visible Add layer", L.isPlain([base]) && !L.isPlain([hole]) && !L.isPlain([{ ...base, visible: false }]) && !L.isPlain(two));

// 6. Size, the project file and the match with a file's picture.
const grown = L.resize([base], 6, 3);
ok("a larger size keeps the top left corner and adds dark pixels", same(grown[0].frames[0], ["####..", "......", "......"]));
ok("a smaller size cuts the right and the bottom", same(L.resize([base], 2, 1)[0].frames[0], ["##"]));
const project = L.toProject(scene, W, H);
const back = L.fromProject(JSON.parse(JSON.stringify(project)));
ok("a project file gives the same stack back", back.width === W && back.height === H && same(back.stack, scene));
const broken = (edit) => { const p = JSON.parse(JSON.stringify(project)); edit(p); return p; };
ok("a file of another kind is refused with a reason", fails(() => L.fromProject({ GLYPHS: {} }), "not a layers file"));
ok("a wrong version, mode, size or picture is refused",
   fails(() => L.fromProject(broken((p) => { p.version = 9; })), "version 9")
   && fails(() => L.fromProject(broken((p) => { p.layers[0].mode = "glow"; })), "no known mode")
   && fails(() => L.fromProject(broken((p) => { p.width = 400; })), "1 to 128")
   && fails(() => L.fromProject(broken((p) => { p.layers[1].frames[0][0] = "#"; })), "not 4 x 2")
   && fails(() => L.fromProject(broken((p) => { p.layers = []; })), "1 to 16 layers")
   && fails(() => L.fromProject(broken((p) => { p.layers[0].frames.push(p.layers[0].frames[0]); })), "held layer 1"));
ok("stored layers match the file's pictures, and a file changed elsewhere does not",
   L.matches(scene, L.fuseAll(scene, W, H), W, H) && !L.matches(scene, [pic("....", "....")], W, H)
   && !L.matches(scene, L.fuseAll(L.paint(scene, 0, 0, pic("#...", "####")), W, H), W, H));
ok("a file with no layers opens as one layer that shows it", same(L.fuseAll(L.fromFrames(f3), W, H), f3) && L.fromFrames([f3[0]])[0].held);

const kept = L.reopen(L.toProject(scene, W, H), L.fuseAll(scene, W, H), W, H);
ok("reopen gives the stored layers back when they still fuse to the file's frames", kept.kept && !kept.stale && same(kept.stack, scene));
const changed = L.reopen(L.toProject(scene, W, H), [pic("#...", "...."), pic("....", "...."), pic("....", "....")], W, H);
const resized = L.reopen(L.toProject(scene, W, H), L.fuseAll(scene, W, H).map((p) => p.map((r) => r + ".")), W + 1, H);
const junk = L.reopen({ kind: "glyph-layers", version: 1 }, [pic("#...", "....")], W, H, { still: true });
ok("reopen opens the file's frames as one layer, and says layers were there, when the file changed, the size changed or the entry is bad",
   changed.stale && !changed.kept && changed.stack.length === 1 && !changed.stack[0].held && changed.stack[0].frames.length === 3
   && resized.stale && junk.stale && junk.stack[0].held && same(junk.stack[0].frames, [pic("#...", "....")]));
const none = L.reopen(null, [pic("#...", "....")], W, H, { still: true });
ok("reopen with nothing stored is one Add layer and no note: the page as it was", !none.stale && !none.kept && L.isPlain(none.stack) && none.stack[0].name === "Layer 1");

// 7. The limit case: 16 layers of 128 x 64 over 128 frames fuse in well under a second.
const big = Array.from({ length: 16 }, (_, i) => L.layer(`b${i}`, Array.from({ length: 128 }, (_, f) =>
  Array.from({ length: 64 }, (_, y) => Array.from({ length: 128 }, (_, x) => ((x * 7 + y * 3 + f + i) % 5 ? "." : "#")).join(""))),
  { held: false, mode: L.MODES[i % 4].id }));
const t0 = performance.now();
const one = L.fuse(big, 128, 64, 5);
const oneMs = performance.now() - t0;
ok(`one fuse of 16 layers of 128 x 64 takes under 50 ms (${oneMs.toFixed(1)} ms)`, one.length === 64 && one[0].length === 128 && oneMs < 50);
