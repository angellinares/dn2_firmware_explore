# Firmware mods: the model, and the first one

`dnfw mods` is the user-facing half of this project. Everything else in `docs/`
is how things were found out; this is what someone who owns a Digitone II can
actually do with it.

## What a mod is

A named, declared change to one or more container sections, expressed as bytes
written at known offsets. Deliberately a larger idea than `dnfw.patch`, which
models one same-length edit with `expect` guards — a mod may rewrite hundreds of
kilobytes and carries its own notion of what the user supplies.

Two rules, both enforced rather than remembered:

- **No section's *unpacked content* changes length.** Every address after a
  resized payload moves and nothing here fixes up the code that refers to them.
  A mod needing more room is a code-cave or new-section problem
  (`docs/ideas-backlog.md` §1a, §6).

  **Sharpened 2026-09-14.** This used to read "no section changes length",
  which is wrong in a way that only became visible once a section's *stored*
  length actually changed. The two lengths are different things. The **stored**
  length is the compressed bytes in the container, and the section table records
  where each section sits, so changing it moves nothing an address ever points
  at — `ele3.assemble` rewrites the offsets, and a rebuild re-signs over the
  result. The **unpacked** length is what lands at `dest`, and that is the one
  the code's addresses are relative to. The old wording forbade both.

  This matters beyond pedantry: every replacement of a compressed section
  changes its stored length a little, because compression depends on content.
  Reading the rule as forbidding that would rule out the whole mods system.

  **Sharpened again 2026-09-17, on hardware.** The unpacked length of MAIN OS
  *may* grow — **only by appending past its last byte**, into one shared area.
  Nothing addresses that space, so nothing moves; the boot hook that copies it
  above BSS is the only reader. `intro-bang_DN2_1.11.syx` did exactly that and
  booted on the instrument. The area is a directory of named chunks
  (`scripts/gen_bootscreen_code.py`), so several data-carrying mods can share one
  copy hook instead of each appending their own; merging chunks from two mods is
  the next piece of the compatibility system, and until it exists a mod that
  appends refuses an image that already has an area.
- **Integrity is not the mod's business.** A mod produces section payloads;
  `dnfw build` recomputes the section byte-sum, the content checksum and the
  HMAC-SHA256 trailer, and re-verifies before anything is written.

## Compatibility, and what it does not promise

The goal is mixing mods. That only works if each declares, *before* writing,
which bytes it will touch — so every mod implements `extents()` and
`check_compatible()` compares every pair.

**Byte-range overlap is the whole test.** Two mods writing disjoint bytes can
still fight over the same feature, and nothing here detects that. It is the
weakest useful guarantee; it is enforced because it is the part that is
checkable, and the limit is written down rather than glossed.

Every pair is compared, not each against the last: "A is fine with B" and "B is
fine with C" says nothing about A and C.

**A real check is filed as `docs/ideas-backlog.md` §11**, to be built when two
mods first share a section or a processor. Until then the two that exist cannot
collide — `moddest` writes ColdFire data in section 3, `transients` writes SHARC
data in section 7 — so the overlap test returns the right answer and would
return the right answer if it did nothing at all. That is worth knowing about a
check before trusting it.

**Superseded 2026-09-26: the check now bites, and it is run on every pair.**
Eight mods exist, six of them in section 3, and `dnfw mods matrix` tries every
pair in both orders (`docs/mods-compatibility.md`, generated). It found:
- three real overlaps: two mods in one cave, and three appending mods on one
  start-up hook;
- one pair that combines only in one order;
- one trap that byte overlap cannot see. A mod that copies part of the image
  (lfo4 copies the parameter table) silently loses a later mod's edit to that
  part, so mods now declare what they copy (`COPIES`).

## Mod 1: `transients`

Replaces the FM drum transient bank (`docs/pcm-hunt.md` §14).

| | |
|---|---|
| section | 7, the SHARC image |
| bank | DDR `0x8045b000`–`0x804ac000`, bounded by float32 tables either side |
| entries | **34**, each 4,800 samples = exactly 100.0 ms at 48 kHz, 16-bit mono LE |
| phase | 2,496 samples into the region |

The load address is mapped to a file offset by walking the boot stream for the
block that covers it — the payloads are scattered across L1, L2 and DDR, so an
offset into the section is not an address, and writing to the wrong one would
corrupt an unrelated region.

### What validates it

**Extracting the factory bank and writing it straight back produces a
byte-identical section 7.** That is a strong check rather than a pleasant one:
a wrong offset, entry size, count, endianness or sample width would each corrupt
bytes, and none does. Rebuilds pass 21 of 21 integrity checks.

### CONFIRMED ON HARDWARE — 2026-09-14

An image carrying marker samples at five known slots
(`scripts/make_marker_transients.py`) was flashed to a Digitone II, and **every
marker played back from `TRAN`.**

That closes both questions this section previously listed as open:

| was open | now |
|---|---|
| never flashed — a file transformation, not a proven firmware change | **flashed and heard** |
| not traced from `TRAN` (id 286) to these bytes | **`TRAN` plays them** — an empirical trace, which is the stronger kind |

It validates the whole chain in one step: locate a bank by statistics, map its
load address to a file offset through the boot stream, replace entries, rebuild,
re-sign, flash, hear. No part of that sequence was previously known to work end
to end.

### What the flashed image actually differs by

Measured 2026-09-14 by rebuilding the marker image and diffing it against stock
1.11, on unpacked content:

| id | name | unpacked | result |
|---|---|---|---|
| 5 | meta | 15 | identical |
| 2 | bootstrap | 30,302 | identical |
| 3 | MAIN OS | 3,192,192 | **identical** |
| 4 | updater | 32,768 | identical |
| 7 | blob (SHARC) | 836,956 | 47,529 bytes differ, offsets 497,108..823,506 |
| 8 | ? | 159,948 | identical |

The bank runs from section-7 offset 497,108 to 823,508, so the diff stops two
bytes inside its end: **the mod wrote nothing outside the bank.** 47,529 bytes
is right for five replaced entries of 34 — 5 × 9,600 = 48,000 less the bytes
that coincide, mostly zeros.

This was measured to answer a question from the `DNX` session, which read all
16 patterns of bank A as **storage version 4** over the dump protocol while
+Drive project files from the same OS decode as version 3, and could not tell
whether that was 1.11 or our build. It is not ours: every storage-format
decision lives in MAIN OS, and MAIN OS is byte-identical. One hypothesis
eliminated by measurement rather than by argument.

Worth keeping for its own sake too: it is the evidence that **a mod's declared
extents match what it actually writes.** `extents()` is the whole basis of mod
compatibility, and until this it was a promise the code made about itself.

**What stays conditional:** the bank's location, format, entry length and count
are *measured*, not documented by Elektron, so another OS release could move
them. The mod resolves the address through the boot stream at apply time and
refuses an image whose layout it does not recognise, rather than trusting a
constant.

### The count, resolved

`docs/pcm-hunt.md` §14 recorded a disagreement: the measured extent gives 34
entries, while `TRAN` spanning 0..124 with 4-step interpolation implies 32.

**34 is right.** The owner auditioned the cut bank and entries 32 and 33 are
both good transients. So the interpolation model's step count or mapping is
wrong, not the measurement — and the mapping from `TRAN`'s 125 positions onto 34
entries is still unknown.

## Mod 3: `bootscreen`

The start-up animation: a user-supplied 128×64 mark written into the intro's
source bitmap every frame, static or flashing, and the tunnel's texture scale.
All choices are data in a `BOOT` chunk of the appended area; the 200 bytes of
code are assembled once into `src/dnfw/mods/bootscreen_code.json` and shared with
the site. `src/dnfw/mods/bootscreen.py` carries the evidence.

    dnfw mods apply <image> --mod bootscreen --boot-image mark.pgm --boot-invert         --boot-slow 4 --boot-fast 3 --boot-rush 48 --boot-stop 72 --tunnel 128 64 -o out.syx

Built through this command, it behaves identically to the hand-built
`intro-bang` that passed on hardware: filmed under the emulator from the same
snapshot, every frame whose intro frame number matches is byte-identical — the
only differences are slices that land on a different frame, because the
directory lookup spends a few more instructions per frame.

## Adding a mod

Implement in `src/dnfw/mods/<id>.py`: `ID`, `NAME`, `SUMMARY`, `DEVICE`,
`SECTION`, `extents(firmware)`, and `apply(firmware, ...) -> Result`. Register it
in `src/dnfw/cli/mods.py`'s `REGISTRY`. Declare extents honestly — a mod that
under-declares breaks the only compatibility guarantee the system offers.

## The site

`site/index.html`, published to GitHub Pages by `.github/workflows/pages.yml`.

It lives in `site/` rather than `docs/` on purpose: `docs/` is the research
record, and Pages would turn ~40 files of measurements and retractions into
public pages. The site is a small front door that points back here for detail.

---

## The browser tool

**Status: built, and live at `site/transients.html`.** The page loads a real
`.syx`, derives its signing key, depacks and repacks section 7, replaces any of
the 34 transients with the user's own audio, reassembles the container,
re-signs, re-verifies, and offers the result for download — and the image it
produces is **byte-identical to the one the Python tool builds**, and 4,608
bytes **smaller** than stock 1.11.

What remains untested is the page's *layout* — the logic behind it is checked
against real firmware in `test/test_js_{codec,firmware,mod}.py`, but nobody has
looked at it in a browser yet.

**The requirement, from the owner: zero CLI, zero cloning.** A user opens a web
page, picks their own firmware file and their own samples, adjusts each one,
hears the result, and downloads a firmware image. Everything client-side —
GitHub Pages is static, and nothing should be uploaded anywhere, which is also
what `transientsplit` does and the right posture for someone's firmware.

### What the browser has to do

| step | difficulty | state |
|---|---|---|
| SysEx transport decode/encode (8-in-7) | easy | **done** — `syx/` |
| ELE3 container parse and rebuild | moderate | **done** — `container/` |
| aPLib **depack** of section 7 | moderate — port of `codec/aplib.py` | **done** |
| aPLib **pack** of section 7 | was **the blocker** | **done** — full parse port, plus a store-only fallback |
| content checksum + HMAC-SHA256 | easy, `SubtleCrypto` | **done** — `integrity/` |
| the transients mod itself | moderate — bank offset through the boot stream | **done** — `mods/transients.js`, `bootstream.js` |
| audio decode, fit, preview | easy, Web Audio | **done** — `audio.js` |
| the UI | — | **done** — `transients.html`, not yet seen in a browser |
| transient/tonal separation | **not ours** — link to `transientsplit` | n/a |

`site/js/` mirrors `src/dnfw/`'s module layout deliberately — `syx/`,
`container/`, `integrity/`, `mods/`, `aplib.js` and `aplibpack.js` split the
same way the Python is, and one `firmware.js` for the order they go in. Two
implementations that drift are a liability; two that sit side by side with the
same names make the drift visible.

### The decision on packing: store-only first, then the real packer

**[SUPERSEDED 2026-09-14 — store-only shipped, then was replaced. Kept because
the reasoning that led to it was sound and the failure was in what it left
unmeasured.]**

The original decision was a literal-only encoder. Only section 7 is modified,
so sections 2, 3 and 8 keep their original stored bytes and never need
repacking; that reduces the problem to one section, and a store-only stream is
the easiest kind of aPLib stream to be sure of — one token type and the
terminator, no offsets, no lengths, no reuse state. Porting the real packer was
called "the blocker" and routed around.

It worked, and it cost this:

```
section 7:  602,076 stored  ->  836,956 unpacked  ->  941,583 store-only
.syx:     2,389,280  ->  2,819,488   (+430,208)
```

**What was wrong with it was not the size. It was that the size was never
compared against anything.** 340 KB was written down as a cost and filed as
acceptable, next to a note that the device had never been given a larger
section 7. Those two facts belonged together and were not put together.

The owner put them together: the transient entries are fixed-size slots
replaced in place, so why does anything grow? It doesn't. The **unpacked**
section is 836,956 bytes whatever you put in it. Only the compressed size
moves, and only because compression finds redundancy and how much is there
depends on the audio. Measured on 1.11 section 7:

| content | stored | `.syx` | vs stock |
|---|---|---|---|
| stock | 602,076 | 2,389,280 | — |
| **markers — the image flashed 2026-09-14** | 564,196 | 2,341,280 | **−48,000** |
| 34 realistic decaying drum hits | 576,364 | 2,356,640 | **−32,640** |
| 34 slots of white noise (worst case) | 653,852 | 2,454,816 | +65,536 |
| store-only | 941,583 | 2,819,488 | **+430,208** |

So the real packer stays within ±64 KB and is *smaller* for anything musical —
and **the image confirmed on hardware was 48,000 bytes smaller than stock.** It
never tested a larger image because it never was one. Store-only bought a day
of work and paid for it with an untested hardware condition on the one path a
user would actually take.

**`site/js/aplibpack.js` is now a full port** of `codec/aplibpack.py`'s parse —
greedy with one-position lazy lookahead over a 2-byte hash chain, decided by
`compress.c`'s cost model, bounded by `codec.limits`. Measured on DN2 1.11:

| section | raw | JS packed | Elektron | vs stock | JS time | Python time |
|---|---|---|---|---|---|---|
| 2 bootstrap | 30,302 | 16,138 | 16,166 | −28 | 9 ms | 0.2 s |
| 3 MAIN OS | 3,192,192 | 1,129,103 | 1,130,517 | −1,414 | 629 ms | 25.9 s |
| 7 blob | 836,956 | 598,410 | 602,067 | −3,657 | 177 ms | 8.8 s |
| 8 | 159,948 | 102,552 | 103,407 | −855 | 27 ms | 1.2 s |

Every section comes out smaller than Elektron's own, and a full browser rebuild
of 1.11 is **2,384,672 bytes — 4,608 smaller than stock.** The size risk is
gone rather than documented.

**`packStore` is kept** as the fallback whose correctness can be argued in a
sentence, and as the control `pack` is measured against. It is not dead code:
`test_js_codec.py` asserts it still emits no matches, because that is what
makes it the simple thing.

The lesson is not "store-only was a bad idea". It was a reasonable first move.
The failure was writing down a number that differed from every image the device
had ever accepted, and not asking what that difference cost.

### How it was verified, which is the part that matters

A second implementation of a format that writes firmware people flash is a real
correctness risk, so it does not get trusted because it looks right. These
checks were written down **before any of the code existed**, and all now run in
`test/test_js_codec.py` against real firmware — `scripts/js_codec_check.mjs` is
the JS half.

| # | check | result |
|---|---|---|
| 1 | **Depack agreement** — JS depack of every compressed section == Python's | **pass**, byte for byte |
| 2 | **Self round-trip** — JS depack of JS `pack` and `packStore` output == input | **pass** |
| 3 | **Cross-check** — JS output depacked by `codec/aplib.py` | **pass**, 836,956 bytes identical |
| 4 | **Whole-image rebuild** — section 7 repacked, container reassembled | **pass, 21/21 integrity checks** |
| 5 | **Packer agreement** — JS `pack` output == Python `pack` output | **pass**, byte-identical on all four compressed sections |
| 6 | **Size** — every section at or under Elektron's own stored length | **pass**, all four smaller |
| 7 | **Limits** — no offset past `PACK_MAX_OFFSET`, no match over `MAX_MATCH` | **pass** |

**Check 5 is the sharpest thing in this file.** A packer has enormous freedom —
any parse that round-trips is correct — so "it round-trips" leaves most of the
implementation untested. Demanding the *same bytes* as `codec/aplibpack.py`
pins the cost model, the tie-breaking between equally long matches, the
lazy-lookahead arithmetic, the offset window, the chain depth, and the exact
point in the loop where the hash chain is updated. Any one of those differing
shows up immediately.

That is only a fair demand because the JS packer is a deliberate port of that
parse. Where the two implementations are meant to be *independent* — the
depacker, the container, the transport — the standard is agreement on content,
not on bytes, and checks 1, 3 and 4 are written that way.

Check 4 is not a codec check at all: it asks whether the container still adds
up when a section changes stored length. It does, and the trailer and content
checksum re-sign correctly over the result.

Check 7 is the one that matters for the device rather than for correctness. A
stream can checksum perfectly and still reach further back or copy longer than
anything Elektron ship, and images of ours that did exactly that **stalled in
the Early Start-up Menu's recovery flash**. It is the failure this project has
actually hit, so it is asserted rather than reasoned about.

### The stack above the codec, and its two harder checks

`test/test_js_firmware.py`, over the whole pipeline:

| check | result |
|---|---|
| **Round-trip** — load a real image, build it straight back, nothing replaced | **byte-identical** |
| Signing key recovered from the image's own material | **pass**, derived from `"Multiplier"` |
| Every integrity field on the original | **9/9** |
| Repacked rebuild reloads, re-verifies, section content unchanged | **9/9** |
| **JS-built image vs Python-built image, same input** | **byte-identical** |
| Full browser rebuild of 1.11 | **2,384,672 bytes — 4,608 smaller than stock** |

The round-trip is `docs/ROADMAP.md`'s **Gate A in JavaScript**: one comparison
exercises SysEx framing, 8-in-7, per-packet checksums, marker counters, the
container layout, the content checksum and the HMAC trailer at once, and any one
of them being wrong shows up as a differing byte.

The last row is the one that would catch a shared *assumption* rather than a
coding slip — the failure mode where both implementations are wrong in the same
direction, which no amount of self-checking can find.

**The key never leaves the browser, and is never stored.** It is derived from
the user's own firmware file in their own tab, the way `integrity/keyderive.py`
does it, and a candidate is only accepted when it reproduces that image's own
trailer — so a wrong guess cannot pass as the right one.

**What none of this proves: that the device accepts an image this toolchain
built.** Every check above is offline.

The size question that was open here is **closed**: the browser now emits an
image 4,608 bytes smaller than stock, and every section packs smaller than
Elektron's own, so nothing about these images is larger than what the device
already accepts. The store-only route would have put a 340 KB-larger image in
front of a recovery bootloader, and that risk is gone rather than documented.

What is still untested is narrower and honest: **no image built by the
JavaScript path has been flashed.** The Python path has been, repeatedly, and
the two produce byte-identical output on every input tried — which is strong,
but it is an inference, not a flash. The first hardware run of a
browser-produced image should be treated as a first run.

## Mod 4: `lfowaves` — seven LFO waveforms, swappable wavetables

`src/dnfw/mods/lfowaves.py`, `site/js/mods/lfowaves.js`, page `site/lfo.html`.
STEP PULS NOIS TRAP WTB1 WTB2 WTB3 after RAND, each with its own glyph and a
renamed SPH (STPS WDTH TYPE SLOP POS). Passed on hardware 2026-09-17 as
`lfo-waves` / `lfo-waves2`.

- **Pre-assembled.** `scripts/gen_lfo_waves_code.py` runs
  `build_lfo_waves.compose` and writes `lfowaves_code.json` / `lfowaves-code.js`:
  33 guarded edits (stock bytes checked before writing), a 2,684-byte blob with
  every stock-derived range blanked (six `fills` read from the user's own image),
  and the three table offsets. No reassembly is needed to change a table: the
  generators and the glyph renderer read the tables at run time.
- **Wavetable input** (`src/dnfw/wavetable.py`, `site/js/wavetable.js`, same
  algorithm): a WAV wavetable — Serum/Vital style, frame size from a `clm `
  chunk, else 2048, else one cycle; PCM 8/16/24/32 or float 32/64; first channel —
  or a JSON `{"frames": [[...]]}`. Reduced to 7 frames (linear along the table),
  32 points each (box average), scaled so the loudest point is 127.
- **CLI:** `dnfw mods apply firmware.syx --mod lfowaves --wavetable 2=table.wav -o out.syx`.
- **Parity:** `node scripts/js_lfowaves_check.mjs` — WAV → identical 224 bytes,
  MAIN OS identical to the Python mod, rebuilt image 21/21; a float-32 stereo
  single-cycle WAV also reduces identically. The Python mod equals
  `build_lfo_waves.compose` with the same tables.
- **Page, driven headless in Chrome** (the harness drops the stock `.syx` and a
  WAV, clicks Build): seven waves listed, the WAV lands in WTB2, a junk file
  explains itself, build verifies 21/21 and offers the download.

![LFO Waves page](img/site-lfo-page.png)

**Conflicts:** claims the startup hook and grows MAIN OS through the appended
area, as the boot-screen mod does — `check_compatible` reports it; they are
alternatives until a shared area registry exists.


---

## Mod 5: `midiarp` -- the arpeggiator on MIDI tracks

The mod's own docstring (`src/dnfw/mods/midiarp.py`) and `docs/ideas-backlog.md`
section 10 carry the design and the hardware pass of 2026-09-17. What changed on
2026-10-03 (reported by the contributor of PR #176, checked in the emulator by
`scripts/emu_midiarp_layered.py`, not yet flashed):

- **Layered copies.** TRACK WILL TRIGGER copies a note record onto the destination
  track in the frame ISR (`+56` bit 17). midiarp used to turn that copy into a MIDI
  note from the record's inline fields, which a sequencer trig never fills: random
  notes. Now a layered copy on a MIDI track plays only as that track's own arp note
  (the arp on, and the ISR's arp step made it); with the arp off it is left to stock
  and stays silent. A note is read from the ISR's entry, which is the inline entry for
  an arp step.
- **The MIDI record pool.** The allocator pops its free list without an empty check;
  the hook takes a record only while four are free and drops the note otherwise.
- **The platform.** Its code is a 592 B `CODE` chunk at `0x467d0000`, not a cave
  shared with usbprobe: `midiarp` combines with every mod, so a build can carry the
  USB probe too (`dnfw mods apply --mod midiarp --mod usbprobe`).

## Mod 6: `fxmod` — an LFO on the Chorus, Delay and Reverb

**Status: shipped, confirmed on hardware 2026-09-23, live at `site/fx.html`.**

Stock firmware offers an LFO a hundred destinations and every one is inside the
voice. The machine's global effects are not among them, and *three separate
things* keep them out: the `DEST` list never enumerates them, the evaluator's
bound stops at 100, and the code that turns a list entry into a stored `DEST`
value has no way to spell one. Opening any one of the three on its own changes
nothing visible, which is why this mod is bigger than `moddest` and why
`moddest`'s page says the effects "stay closed" — that page was right about the
mask and wrong to imply the gate could not be opened another way. Both pages now
say so.

`docs/fx-master-modulation.md` is the evidence: §12 the engine half, §15 and
§18 the browser half and the counting error that cost a second flash, §23 the
group-name fix.

- **What changes:** 23 places in section 3, 179 bytes, nothing appended and no
  length changed — two bounds, two hooks into a 128-byte code cave, seven `jsr`
  targets, ten records' `+44`, and one name pointer.
- **Generator** (`scripts/gen_fxmod_code.py`): runs
  `build_fxbrowser.compose` — with `build_fxbrowser2`'s four extra conversion
  sites and `build_fxbrowser3`'s longword — and writes `fxmod_code.json` /
  `fxmod-code.js`: every changed run with the stock bytes it expects, plus **26
  guards**, sites the mod reads and reasons from but never writes. The cave is
  one edit whose stock guard is the whole free run, so an image with something
  already there is refused.
- **The strong check:** `dnfw mods apply … --mod fxmod` produces a `.syx` whose
  sha256 is **identical** to `fxbrowser3_DN2_1.11.syx`, the gated build whose
  predecessor was flashed. `test_fxmod_mod.py` asserts that byte equality, so
  this mod is not a re-derivation of the build for users — it *is* the build.
- **CLI:** `dnfw mods apply firmware.syx --mod fxmod -o modded.syx`.
- **Parity:** `node scripts/js_fxmod_check.mjs` — MAIN OS identical to the
  Python mod, rebuilt image 21/21, and the group-name longword reads `CHR`
  afterwards where it read `ERR` before with Reverb's and Delay's untouched.
  Run by `test_js_fxmod.py`, which fails if the harness produces no checks at
  all rather than reading an empty run as a pass.
- **Page, driven in Chrome** (the stock `.syx` uploaded, Build clicked): the 24
  destinations render in three labelled groups — Chorus 7, Delay 9, Reverb 8 —
  the load verifies 21/21, the rebuild verifies 21/21 and offers
  `Digitone_II_OS1.11_fxmod.syx` at 2,387,616 bytes, with no console errors.

**Conflicts:** ~~none known~~. **Corrected 2026-09-26:** it shares a code cave
with `arpplocks` (`0x4028ea04`, 126 bytes). `dnfw mods matrix` refuses the pair,
and so does `apply`. It writes inside section 3 only, appends nothing and claims
no startup hook, so `check_compatible` clears it against `moddest`, `lfowaves`,
`midiarp` and `transients`. Against `lfo4` it is order-only, and refuses an lfo4 image (2026-09-26): its Chorus record
edits must be in the table before lfo4 copies it. As always that is a byte-overlap
statement and not a musical one, and no combined image has been flashed.

**What it deliberately leaves out.** Master. Its slots need destination codes
136..145 and the firmware widens a `DEST` byte with `mvs.b`, which makes
anything above 127 negative. That is a different edit and it is not in here.

**What a user should know before flashing.** These are the machine's *one*
Chorus, Delay and Reverb. Sixteen tracks' LFOs can all aim at the same cell and
they add up, because every evaluator reads the cell and adds to it before the
clamp. That is what "global" means, not a fault — but it is surprising the first
time, so both the page and the index card say it.

## Mod 8: `lfo4` -- a fourth LFO

The fourth `[MOD]` page. It modulates on every voice, and is kept by SAVE
PROJECT and across a power-cycle without one (`docs/lfo4-build-plan.md`, tests
10 and 11). Unlike every mod before it, it is **C**: `csrc/lfo4/`, compiled and
linked by `scripts/build_lfo4_browser.py`.

**How C becomes a mod.** The C stays the source. `scripts/gen_lfo4_code.py`
runs the release build's own composition (`build_lfo4_browser.RELEASE`) and
records what it changed as data (`src/dnfw/mods/lfo4_code.json`):
- 209 in-image edits, each with the stock bytes it expects;
- the 23,732-byte appended area.

It then applies the result to stock and refuses to write unless the output is
byte-identical to the build. `dnfw mods apply --mod lfo4` on stock 1.11 writes
**the same `.syx`, byte for byte**, as `lfo4-fast`. Until 2026-09-27 that was
`lfo4-everyvoice4`, the release twin of the code that passed on the instrument;
`lfo4-fast` is the same code with an idle LFO4 costing the frame nothing and
cheap `memcpy`/`memset` stubs, after the owner bisected a save-while-playing
stutter to lfo4 (`docs/lfo4-build-plan.md`, "Idle costs nothing").

**No stock data ships.** The appended area carries a copy of the parameter
table, 320 stock records plus ten for LFO4 derived from LFO3's. Those 19,800
bytes are blank in the JSON and rebuilt at apply time from the user's own image
(`paramtable.records`, `lfo4records.build`).

**Order matters, and the CLI enforces it.** Because lfo4 copies the table,
`APPLY_LAST` puts it after every other mod. So `moddest`'s thirteen masks and
`fxmod`'s Chorus records are in the copy (tested). Since 2026-09-30 the start-up
loader and the appended area are the platform's (`src/dnfw/mods/platform.py`), and
lfo4 adds its two `CODE` chunks to them, so it combines with `lfowaves` (applied
first) and `bootscreen` (`docs/mods-compatibility.md`).

**Browser:** `site/lfo4.html`, 2026-09-26. `gen_lfo4_code.py` also writes
`site/js/mods/lfo4-code.js` from the same data (the JSON stays byte-identical, and
the script still reproduces the release build byte for byte), and
`site/js/mods/lfo4.js` ports `compose`: the stock length and every edit's stock
bytes are checked, with the Python's wording, then the relocated table is rebuilt
from the user's image (`paramtable.records`, `lfo4records.build` with
`free_unique_ids` and the five field rewrites), so no table bytes ship to the
browser either.
- **Order in the browser.** One page, one mod: the user builds fxmod or moddest
  first and loads that download into the LFO4 page, which says so. The pages
  that must come first refuse an lfo4 image: moddest already did, and fxmod now
  checks the table's 56 accessor bases (`paramtable.base_sites`, ported as
  `fxmod.tableInPlace`) and says to apply fxmod first, in the CLI and the browser.
  Without that, fxmod after lfo4 applied cleanly and opened ten records in a
  table nothing reads.
- **Parity:** `node scripts/js_lfo4_check.mjs`, run by `test_js_lfo4.py`: stock
  -> lfo4 equals `lfo4.compose`; fxmod -> rebuilt `.syx` -> reloaded -> lfo4
  equals MAIN OS of the CLI's `--mod fxmod --mod lfo4`; moddest -> lfo4 equals
  the Python's; lfo4 accepts a midiarp image; every rebuilt image verifies 21/21;
  and five refusals (lfo4 on an lfowaves image, on a longer image, on an edited
  site; fxmod and moddest on an lfo4 image) are worded the same on both sides.
- **Page, driven in Chrome** (the stock `.syx` uploaded, Build clicked): the load
  verifies 21/21, the eight controls render, the rebuild verifies 21/21 and offers
  `Digitone_II_OS1.11_lfo4.syx` at 2,398,112 bytes, **SHA-256-identical to the
  CLI's `--mod lfo4` output**, with no console errors. An lfowaves image is
  refused on its length; the FX page refuses the lfo4 image and names the order.

## Mod 9: `arpmodes` -- SHUF and RAND, as real arp modes

**Status: confirmed on the instrument 2026-09-26** (`arpmodes_DN2_1.11.syx`; the owner: *"works in device"*). ~~Built and emulator-gated 2026-09-26; not yet on the instrument.~~

Stock 1.11 names eight arp modes and offers five. SHUF, RAND and CHRD have no
code behind them, and all three play CYCL (`docs/arp-hidden-modes.md`). This mod
gives SHUF and RAND their own code and widens the MODE menu to them. CHRD (7)
stays out, at the owner's decision. The menu stops at RAND, and a 7 forced in
some other way still plays CYCL.

- **SHUF** plays every note of the range once per cycle, in a new random order
  each cycle. The range is the held notes times RNG + 1 octaves. The note that
  ends one cycle never starts the next.
- **RAND** plays a random note of the range on each step. Repeats are allowed.
- **Everything else is the stock step.** The new code only picks a note and an
  octave, then hands them to the step's own tail (`0x4002a376`), as UP does. So
  LEN, the step mask (a muted step rests and does not advance), the step
  offsets, SPD and N.LEN behave as in every other mode.

**What changes:** 8 edits in section 3, 374 bytes. Nothing is appended and no
length changes.
- The dispatch at `0x4002a13c`: 12 bytes become a `jmp` to the cave. The cave
  sends 3 to DOWN, 5 and 6 to the new code, and everything else to CYCL.
- The five `moveq #4` MODE bounds become `moveq #6`: setMode (`0x4004befa`,
  `0x4004bf00`), the FUNC+ARP restore (`0x4004bfb4`, `0x4004bfc6`) and the
  stored-sound LOAD (`0x400dd530`).
- Two code caves: 230 B at `0x402d08c0` and 122 B at `0x4028fcb4`. The first is
  the free tail of the run that midiarp and arpplocks ran from on the instrument
  (both have since moved to the platform).
- RAM: 2,320 B at `0x467a0000`, above BSS. It holds the generator and one
  144-byte SHUF record per track (which entries this cycle has played).

**Randomness.** A private xorshift32, one generator for all tracks. The
firmware's shared `rand()` (state `0x405cd95c`) is not called or touched. When
an arp starts on SHUF or RAND, the millisecond tick (`0x466758b0`) is XORed into
the generator, so boots and chords do not replay one sequence.
`scripts/build_arpmodes.py` has the design and the RAM layout.

**Generator:** `scripts/gen_arpmodes_code.py` composes `build_arpmodes.compose`
on stock and writes `arpmodes_code.json`: every edit with the stock bytes it
expects, plus 15 guards. It refuses to write unless the JSON, replayed on
stock, is the build byte for byte. `test_arpmodes_mod.py` checks the same
against `out/arpmodes/section_3_MAIN_OS.bin`.

**A sound saved with SHUF or RAND** is stored as MODE 5 or 6. Stock firmware,
or any build without this mod, loads it with its arp **OFF**, because stock's
LOAD bound turns anything above 4 into 0. That was measured on stock, not
assumed.

**With arpplocks.** arpplocks' MODE lock used to clamp to its own 0..4. It now
takes its ceiling from the immediate of setMode's clamp (`0x4004bf01`), so it
follows whatever the menu reaches: CYCL on its own, RAND with this mod. This is
a **patch to arpplocks**, not an order rule or a declared conflict: 10 bytes in
arpplocks' UI cave. The two write disjoint bytes and apply in either order, and
neither names the other. Measured in the emulator, with arpplocks alone as the
control.

**Gates** (2026-09-26): `scripts/emu_arp_modes.py` (stock, the mod, arpplocks
alone, both), `scripts/emu_boot_check.py`, `scripts/emu_boot_engine.py
--arp-mode`, `scripts/check_coldfire.py`, and a push-and-turn screenshot of the
MODE menu. The results are in `docs/arp-hidden-modes.md` §7.

**Browser:** `site/arp-modes.html`, 2026-09-26. `gen_arpmodes_code.py` also
writes `site/js/mods/arpmodes-code.js` from the same data (the JSON stays
byte-identical, and the script still replays to the build byte for byte), and
`site/js/mods/arpmodes.js` ports `apply`: the stock length, the 15 guards and
every edit's stock bytes are checked with the Python's wording, then the 8 edits
are written. arpplocks has no browser page, so its MODE-lock patch has no JS copy
to keep in step.
- **Parity:** `node scripts/js_arpmodes_check.mjs`, run by `test_js_arpmodes.py`:
  stock -> arpmodes, midiarp -> rebuilt `.syx` -> reloaded -> arpmodes, and lfo4
  -> rebuilt -> reloaded -> arpmodes each equal the CLI's `dnfw mods apply`
  output, MAIN OS and the whole `.syx`; every rebuilt image verifies 21/21;
  midiarp and lfo4 still apply after it; three refusals (applied twice, a
  shorter image, an edited guard) are worded the same on both sides.

**Combines** with every other mod: `dnfw mods matrix` gives `yes` for all eight
pairs. As always, that is a statement about bytes. With `midiarp`, a MIDI
track's arp runs the same step, so SHUF and RAND should reach MIDI tracks too.
That has not been run.

## Mod: `arpscale` (arp offsets in scale)

**Status: confirmed on hardware** (2026-10-14, the repository owner's Digitone II, `arpscale-pr212_DN2_1.11.syx`, the same bytes as `arpscale3`: the written hardware test below passes). By [w-winter](https://github.com/w-winter) (pull request #212). Their own reports are in `docs/flashing.md`. On this build (`arpscale3_DN2_1.11.syx`, the code at `0x467a8000`), the item appears and toggles, notes from trigs and notes held live on the KEYBOARD page move in scale, and the setting survives a power cycle. Earlier builds placed the code at `0x467e8000`: the first moved only notes from trigs, and the rebuild that also moves notes held live worked, as did the arp's RANGE above 0. The emulator checks below are on this build. Steps in semitones (version 0.2.0) is not yet tested by the repository owner. On w-winter's Digitone II (`arpscale4_DN2_1.11.syx`, an external report in `docs/flashing.md`), an earlier version of the written hardware test below passed, and the rotate, a copy and paste, and the paste's undo kept the marks with their steps. That version had no switch-off `[UP]` step, which `arpscale4` fails. The current build, `arpscale5_DN2_1.11.syx`, differs from `arpscale4` in one branch: with ARP OFS IN SCALE off, `[UP]` and `[DOWN]` leave the marks as they are (`arpscale4` dropped a step's mark there). On w-winter's Digitone II (`arpscale5`, an external report in `docs/flashing.md`), `[UP]` with the switch off leaves a step's mark, a sound sent out and back with Transfer's preset manager keeps its marks, and stock 1.11 loads a project with marks with no error and keeps it without them.

Stock 1.11 adds each arp step's OFFSET in semitones, after KEYBOARD SETUP's SCALE and ROOT have chosen the held notes, so an offset leaves the scale: in C major, E plus 2 plays F#. This mod adds **SETTINGS > PERSONALIZE > ARP OFS IN SCALE**. Off, the default and what a fresh instrument reads, the arp is stock. On, an offset counts degrees of the track's scale from its root: in C major, E plus 2 plays G, and plus 7 plays the octave above.

![PERSONALIZE in the emulator, with arpscale and reloadconfirm: ARP OFS IN SCALE on, RELOAD CONFIRM after it](img/emu-arpscale-personalize.png)

- An offset of 0 plays the held note unchanged, even a note outside the scale.
- A held note outside the scale moves to the nearest scale note first (the lower one on a tie, the firmware's own order), then by degrees.
- A scale's octave is its length in degrees: 7 in a major scale, 5 in a pentatonic one, 6 in whole tone.
- RANGE still adds whole octaves. SCALE CHROMATIC and MODE CHORD MEMORY keep stock's offsets in semitones.
- SCALE and ROOT come from the playing pattern, per track or per pattern as KEYBOARD SETUP's CONFIG says, for notes from trigs and for notes held live on the KEYBOARD page, with the sequencer playing or stopped.

**Steps in semitones.** With ARP OFS IN SCALE on, a step can be marked to move in semitones, for a note outside the scale in an otherwise in-scale sequence. In the ARPEGGIATOR menu, select a step with `[LEFT]`/`[RIGHT]` and press `[UP]` on it while it is active: the step graph draws a plus for it in place of its square. `[DOWN]` removes the mark, and `[DOWN]` again mutes the step, as in stock. With ARP OFS IN SCALE on, unmuting a step gives an unmarked one. With ARP OFS IN SCALE off, every step moves in semitones, marked or not, and the menu works and looks as in stock: `[UP]` and `[DOWN]` mute and unmute, and leave the marks as they are.

![The ARPEGGIATOR menu in the emulator, ARP OFS IN SCALE on: step 2 (selected) and step 13 marked, each drawn as a plus](img/emu-arpscale-steps.png)

The marks belong to the sound, as its offsets do. They are saved with it and follow it through copies of the sound, the kit and the pattern, and the ARPEGGIATOR menu's rotate (`[FUNC]` + `[LEFT]`/`[RIGHT]`), copy, paste and clear move them with the steps. Repeating a paste or a clear undoes it, marks included. A sound with marks loads on stock firmware as it would without them, and stock firmware keeps it without them: stock's load never reads the marks' two stored bytes, and its save zeroes them. On w-winter's Digitone II, stock 1.11 loaded a project with marks with no error, and after this build was flashed again, the project had no marks.

**What changes:** twelve edits in section 3 and a platform `CODE` chunk.
- `0x4002a390`, the arp step's common tail, where every mode adds the octave and the offset: 6 bytes become `jmp arp`. arpmodes' SHUF and RAND enter the same tail, so they pass through it.
- `0x40098630`, PERSONALIZE's constructor after its last stock item: 6 bytes become `jmp menu_hook`, which replays them and appends the item. reloadconfirm hooks the constructor's epilogue, so with both, RELOAD CONFIRM follows this item. Both build their item from `scripts/build_personalize_toggle.py`, each into its own chunk.
- Steps in semitones: the marks are 16 bits per sound, bit n for step n. In RAM they are the sound's value slot 100 (`+0xdc`): no parameter is filed at slot 100 (`docs/parameter-set-tables.md` section 6), stock's copies of a whole sound carry it, and initializing a sound sets it to 0. Stored, they are bytes 242..243 of the 359-byte sound, which stock's load never reads and its save zeroes. Sounds in older stored formats reach the load with zeros there: upgrading format 0 (OS 1.0x) writes 0 into bytes 238..243 (`0x400e0fde`..`0x400e0fe6`), the upgrades from format 1 and 2 copy them (`0x400e0504`, `0x400e0596`), and the 14,214 format-1 and format-2 sounds in w-winter's +Drive backup all read `00 00` there. The load and the save (`0x400dd5a0`, `0x400dd8c8`, each the copy of the step mask) become `jmp` to routines that also copy the marks. The step graph's choice of square (`0x40018b4a`) becomes `jmp draw_step`. Seven calls in the ARPEGGIATOR menu become calls of routines that run the stock one and keep the marks with the steps: the step's on/off for `[UP]`/`[DOWN]` (`0x400197e8`), the rotate's read of the mask (`0x40019992`), copy (`0x4001949c`), clear (`0x400195dc`), paste (`0x400196b2`) and undo (`0x400195aa`, `0x40019684`). In the arp step's tail a marked step takes stock's sum.
- 1,672 B of code at `0x467a8000`, between arpmodes' RAM (`0x467a0000`) and `0x467b0000`, with the menu's copy and undo record's marks in its last 4 bytes. The toggle is the byte `0x405cd8af` of the settings block, after reloadconfirm's `0x405cd8ae`, saved and restored with the block and written only through the stock setter. No stock instruction addresses it (`scripts/build_reload_confirm.py`, "Where the toggle lives").

**Where the scale comes from.** The step's two callers are in the frame ISR, whose voice record (`-36(%fp)`) points at the track's part of the **playback copy** of the pattern (`+44`). The copy keeps the stored pattern's KEYBOARD SETUP fields at the same offsets: SCALE, MODE and ROOT at `+1170..1172` of each track, and in the pattern header (`+0x1dd40`) at `+29..31`, with the per-track switch at `+33` (DNX's `+0x21`). A note held live has a record whose `+44` is zero; for it the code takes the current playback copy, `*0x42c5a9a0` (the pointer the firmware passes when it builds a trig's record), plus the track's part, `1701 x` the record's track (`+16`). The copy is double-buffered, and a pattern change makes the cued copy current, so a live note follows the pattern playing now, and a trig's note the pattern it came from. A layered copy (TRACK WILL TRIGGER) keeps its source track's `+44`, so for it the code finds the copy's start through the source track (`+92`) and takes the destination track's part. A layered copy is a copy of the trig: the source track's arp does not run on it, and the destination track's arp, when it is on, arpeggiates it. This also names three header bytes DNX lists as UNKNOWN (`docs/dn2-pattern-format.md` §6, `+0x1D..0x1F`): the per-pattern SCALE, MODE and ROOT, which read `ff 00 00` (chromatic, C) across its corpus. `scripts/build_scale_degrees.py` has the lookup and the move by degrees, and `scripts/build_arpscale.py` the arp step; every address they rely on is asserted as a guard.

**Generator:** `scripts/gen_arpscale_code.py` composes `build_arpscale.compose` on stock and writes `arpscale_code.json`. It refuses to write unless the JSON, replayed on stock, is the build byte for byte. `test/test_arpscale_mod.py` checks the shipped bytes, the hooks, the refusals and the RAM.

**Browser:** `site/arp-scale.html` (2026-10-26). `gen_arpscale_code.py` also writes `site/js/mods/arpscale-code.js` from the same data, and `site/js/mods/arpscale.js` ports `apply`: the stock length, the guards and every edit's stock bytes are checked with the Python's wording, then the twelve edits and the chunk are written. `test/test_js_build_matches_cli.py` builds arpscale as the page does and with `dnfw mods apply`, and every section depacks to the same bytes. Driven in headless Chrome with the stock `.syx`, the page verifies the file, builds, verifies the result and offers `Digitone_II_OS1.11_arpscale_0.2.0.syx`, with no console errors.

**Checks** (2026-10-13, OS 1.11, on `arpscale3_DN2_1.11.syx` unless another build is named):
- `scripts/emu_arpscale.py`, through `scripts/emu_seqplay.py` and digikit's `panel_drive`: a C major chord through the arp, UP, with sixteen step offsets, a scale and a root written into RAM before PLAY. The same writes go to stock, which is the control. Six cases, 42 notes each over 15 of the 16 offsets: C major; Hirajoshi on A (G is outside it and moves to F first); the track's Pentatonic Minor on D over the pattern's C major; CHORD MEMORY, the toggle off and CHROMATIC, each equal to stock. Every note number of the mod equals the rule computed in Python from the firmware's scale tables.
- The same script holds a chord live on the KEYBOARD page (TRIG 9, 11 and 13) on track 3, about 24 arp steps: C major and the track's Pentatonic Minor on D with the sequencer stopped, C major with it playing, and the toggle off (equal to stock).
- The same script plays track 1's trig layered onto track 2 (TRACK WILL TRIGGER), with track 1's arp off and track 2's arp UP, track 1 in C Ionian and track 2 in Pentatonic Minor on D. Track 2's arp plays the copied chord, and its 42 notes follow D Pentatonic Minor. The hook's layered branch (`0x467a804c`, which reads the source track at `+92`) ran once for each of the 37 steps with a nonzero offset. With that one instruction replaced by no-ops, the same run plays C Ionian and fails. All eleven runs pass.
- `scripts/emu_seqplay_sweep.py`: with the toggle off, the build plays the sweep's two-track pattern as stock does, event for event and to the instruction.
- The PERSONALIZE item, drawn in the emulator (`panel_drive`'s `frame:`, the picture above) on a build with reloadconfirm: ARP OFS IN SCALE follows NOTE EDIT MENU, the last stock item, and RELOAD CONFIRM follows it. Pressing each flips only its own byte: `0x405cd8ae..af` read `00 00`, then `00 01`, then `01 01`.
- One build with arpmodes and reloadconfirm: four of the runs pass (C major and the per-track scale from a trig, the toggle off, C major held live).
- reloadconfirm, built with the shared item code, gives the same `reloadconfirm_code.json` and `site/js/mods/reloadconfirm-code.js`, byte for byte.
- `dnfw mods matrix`: `yes` with every other mod, in both orders.
- Steps in semitones, on `arpscale5_DN2_1.11.syx` (2026-10-26), `scripts/emu_arpscale.py` again, stock alongside: all eleven runs above pass. `marked-ionian-c` marks steps 2, 5, 10 and 15: those steps play stock's note and the others the rule, 42 notes. `marked-toggle-off` plays stock's notes. `step-keys` presses `[UP]` and `[DOWN]` on step 3 eleven times, and after each press the mask and the marks are what the keys should give. With the toggle on, the presses mark, change nothing, unmark, mute, unmute and mark. With it off, `[UP]` on the marked step changes nothing, then the presses mute, unmute and mute again, and the mark stays throughout. With it on again, the last press unmutes the step, which gives an unmarked step. On `arpscale4` this check fails at the toggle-off `[UP]`, which dropped the mark. `step-graph` compares the screen with stock's, with steps 2 (selected) and 13 marked: equal pixel for pixel with the toggle off, and with it on, 21 pixels differ, all inside the two steps' boxes, and the lit pixels in each box form exactly a plus. `step-rotate` turns LEN 8 left once and right twice: the mask moves as stock's, the marks the same way, and a mark past LEN stays. `step-clipboard` copies track 1, pastes on track 2, pastes again (the undo), clears track 1 and clears again: the offsets are stock's at every point and the marks follow. `step-store` saves the pattern (`[FUNC]` + `[YES]`), changes the marks and reloads (`[FUNC]` + `[NO]`): the build reads the saved marks back, and stock's slot 100 reads 0. On `arpscale4`, with `panel_drive` watching the fault reporter (`0x4011ea6a`) and `0x400cf678`, the marks went through `[UP]`/`[DOWN]`, the rotate, copy, paste, clear, their undo, a save and a reload: no hits, and each of the new routines ran.
- Integrity 21/21. The code disassembled as `m68k:cfv4e` with `m68k-elf-objdump` has no scale-8 indexing; `check_coldfire.py` looks for objdump only next to an m68k GCC, which the machine these checks ran on lacks.

**Not run:** SHUF and RAND (arpmodes) through the hook, a MIDI track's arp (midiarp), an arp p-lock (arpplocks), and a pattern change while the arp plays. For steps in semitones: SysEx transfers other than the preset manager's, and, on the instrument, a clear and its undo.

**Transposes come after it.** The frame ISR adds two transposes when it voices a note (`0x40026980`), after the arp step: the pattern's transpose, set from header `+32` when a pattern loads (`0x4003fb7a` -> `0x4002583a`, stored at `0x80005380`, applied to the tracks in the mask at `0x8000537e`), and a per-track byte at `0x80005381 + track` (setter `0x40025846`, reached only indirectly). Both are semitones, so either moves this mod's in-scale notes to another key, as it moves stock's held notes. They are the manual's TRACK TRANSPOSE and PATTERN TRANSPOSE, and both are offsets, not edits of the trigs: in the emulator (stock 1.11, four trigs on track 1), `[FUNC]` + `[+]` twice set `0x80005381` to 2, and `[PTN]` + `[+]` twice set `0x80005380` to 2 with the mask `0xffff`; each time the trigs played D4 instead of C4, and the playback copy's trig bytes did not change.

**Hardware test.** One audio track, an FM synth sound, the arp on UP, RANGE 0, LEN 4, offsets `0 +2 +2 -1`; KEYBOARD SETUP SCALE IONIAN, ROOT C; hold C4 E4 G4.
- Pass: with ARP OFS IN SCALE off, the arp plays C4 F#4 A4 B3 (stock); on, it plays C4 G4 B4 B3, both from a trig and held live on the KEYBOARD page, with the sequencer stopped and playing; with SCALE CHROMATIC, on or off, it plays the stock notes; the switch keeps its state across a power cycle without SAVE PROJECT.
- Fail: anything else, a crash, or the PERSONALIZE menu missing an item.

**Hardware test, steps in semitones.** One audio track, an FM synth sound; KEYBOARD SETUP SCALE IONIAN, ROOT C; ARP OFS IN SCALE on. One trig on step 1 with NOTE C4 and LEN INF, and the arp on UP, LEN 4, offsets `0 +1 +2 +3`. Play the pattern: the arp loops C4 D4 E4 F4.
- Pass: in the ARPEGGIATOR menu, `[UP]` on step 2 shows a plus there and the loop becomes C4 C#4 E4 F4; `[UP]` again changes nothing; marking step 4 as well gives C4 C#4 E4 D#4. `[DOWN]` on step 2 brings back its square and C4 D4 E4 D#4; `[DOWN]` again mutes step 2 (a dash), and `[UP]` unmutes it with a square. With ARP OFS IN SCALE off, every step shows a square and the loop is C4 C#4 D4 D#4, as in stock; `[UP]` on step 4 changes nothing, and with the switch on again, step 4 shows its plus. With steps 2 and 4 marked, the pluses and the loop C4 C#4 E4 D#4 are the same after a power cycle, and after SAVE PROJECT, loading another project and loading this one again.
- Fail: anything else, a crash, or a plus on another track's arp.

**Hardware test, marks outside this build.** Start from the test above, with steps 2 and 4 marked and ARP OFS IN SCALE on.
- Pass, the preset manager: save the track's sound to the +Drive, copy it to the computer with the preset manager of Elektron's Transfer app, send it back to another slot, and load it onto a track. Its steps 2 and 4 show pluses.
- Pass, stock firmware: flash stock 1.11 and load the project. It loads with no error message, and the arp plays with every step a square. Then flash this build again, and set ARP OFS IN SCALE on if it reads off: every step shows a square.
- Fail: anything else, an error message, or a crash.

## Mod: `degreetranspose` (transpose in scale degrees)

**Status: not yet tested by the repository owner.** External reports from w-winter's Digitone II are in `docs/flashing.md`. They cover five earlier builds, each combined with arpscale, which also had a pattern amount ([KEYBOARD] + [PTN] + [+]/[−], kept in the pattern header). The pattern amount is gone: stock's load resets that header byte, so a pattern with one would lose its KEYBOARD SETUP choices on stock. On those builds the track's keys, the display, the change applied on release, the amounts kept per pattern through chains and copy and paste, and the arp's RANGE above 0 worked; on the last of them (`arpscale-degreetranspose6`), so did MIDI tracks and layered copies. On `degreetranspose7_DN2_1.11.syx` (track degrees only, 2026-10-14), the same instrument reports both shortcuts, no pattern amount, the blink and the alternating display, live playing, clears, tracks and patterns copied with their degrees, no degrees in another project, and the degrees surviving a power cycle, the stops at `+7'` and `-7'`, and the octave gestures for the track and the pattern; the MIDI and layering test below passes over USB. The current build, `degreetranspose8_DN2_1.11.syx`, differs from that one only in where its code is loaded: `0x467b8000`, since lfolength's code moved to `0x467b0000`. The emulator checks below are on it.

Stock 1.11 transposes the active track in semitones with [FUNC] + [+]/[−] or [TRK] + [+]/[−] (both listed under TRANSPOSE in the manual's KEY COMBINATIONS). In C major, C E G up 2 semitones plays D F# A, which leaves the key. This mod adds the same move in degrees of the track's KEYBOARD SETUP scale and root, so C E G up 1 degree plays D F A.

![The trig page in the emulator after [KEYBOARD] + [FUNC] + [+] twice: +2' in the track box, where stock shows the track's transpose](img/emu-degreetranspose-track.png)

- [KEYBOARD] + [FUNC] + [+]/[−], or [KEYBOARD] + [TRK] + [+]/[−] (stock's two semitone shortcuts, with [KEYBOARD] added), moves the active track one degree a press, from −7 to +7. Seven degrees reach every note of the longest scale (8 notes) up or down; a larger move is an octave.
- [KEYBOARD] + [TRK] + [FUNC] + [+]/[−] is stock's octave move of the track, 12 semitones, as it is without [KEYBOARD]. It leaves the degrees as they are, and at 0 degrees it keeps accidentals: F#4 becomes F#5 even in C major.
- As with stock's transpose, the pending amount blinks while the keys are held and takes effect when [FUNC], [TRK] or [KEYBOARD] is released.
- [PTN] with [KEYBOARD] held, and every key without [KEYBOARD] held, work as stock: [KEYBOARD] + [PTN] + [+] moves the pattern a semitone.
- MIDI tracks move too, on the notes they send, as stock's transposes move them. A layered copy (TRACK WILL TRIGGER) moves by its own track's degrees, in its own track's scale, as stock moves it by its own track's transpose.
- On a MIDI track, a key held on the KEYBOARD page while its amount changes stays on when released: the release turns off the note the new amount gives. Stock does the same when its semitone transpose changes under a held key.

**The display.** The amount shows where stock shows the track's transpose, in the header of the track box (where SYN is). A degree amount ends in a tick, such as `+2'`, and stock's semitones stay as they are, such as `+1`. A track with both alternates between them, each shown for about a second. The box is 13 pixels wide, which fits one signed amount in the small font; one combined number is not possible, because a degree is a different number of semitones depending on the note.

**The rule.** A note moves by its track's degrees. Outside the scale, a note first moves to the nearest note in it (the lower one on a tie), as with ARP OFS IN SCALE, and octaves carry by the scale's length. A track with SCALE CHROMATIC or MODE CHORD MEMORY moves by semitones, the degrees of the chromatic scale. Stock's transposes are added after, in semitones, so a degree move and a stock transpose combine. The move is made as each note plays, for trigs, live keys and the arp alike, and on a MIDI track as each note is sent, so the recorded notes never change and 0 degrees plays them as recorded.

**Where the amount lives.** In the pattern, as stock's transposes are. Each track of each pattern of each project has its own amount; it is saved and loaded with the pattern, copied with it, and stays behind when you change pattern or project. It is a signed 4-bit field in bits 2..5 of the track's byte `+1187` in RAM, stored as the track's `+1176`. Bits 0..1 hold a stock track setting with values 0..3, and stored bit 7 a stock flag. Stock's load and save carry only bits 0..1 and bit 7; this mod widens both masks to bits 0..5. Bit 6 stays unused. Clearing a track or a pattern keeps the track's semitone transpose, and so keeps its degrees; stock's reset of the semitone transpose resets them too.

The pattern header has no such spare bits: stock's load (`0x400ddb14`) resets its per-track switch `+33` to 1 when it is above 7, so there is no pattern amount.

Projects saved without this mod open with no degrees: in a +Drive backup of seven projects, the factory PRESETS among them, these bits are clear in every track that loads. Two checks below cover the stored byte: `reload` shows this mod's save writing the degrees into the track's `+1176` and its load reading them back, and `stock-load` shows stock firmware, given a stored track byte with degrees in it, playing the notes as recorded, keeping its own setting, and clearing the degrees the next time it saves that pattern. A pending amount lives in the mod's own RAM until it is applied.

**What changes:** eleven hooks and two widened masks in section 3, and a platform `CODE` chunk.
- `0x400269a4`, in the frame ISR's note loop, after stock adds its transposes: 6 bytes of the range check become `jmp voice`. The voice is allocated by the note as recorded and only the pitch sent to the DSP changes, as with stock's transposes, so releases find their voices. layermidi hooks `0x40026980`, a few instructions earlier. A layered copy keeps its source track's playback copy in `+44` while `+16` names its destination, so `build_scale_degrees.locate` finds the pattern through the source track (`+92`) and takes the destination's part.
- `0x4012b1b0` and `0x4012b37c`, in the MIDI task: a MIDI track's note-on and a live key's release, after stock adds its transposes from the MIDI task's own copies, before the 0..127 check. 6 bytes each become `jmp midi_on` and `jmp midi_off`; both move the note the same way, so the release finds the note that was sent. The amount and the scale are read from the current playback copy by the record's track (`+8`), because a layered note's MIDI record keeps its source's `+44`.
- `0x4005fb76`, in the [+]/[−] case of the main screen's key handler, after the key code is read: 6 bytes become `jmp keys`. With [KEYBOARD] held and [TRK] held or [FUNC] with the key (stock's order, `0x4005fbd0`), the key changes the pending degree amount, starting from the applied one, and leaves through stock's redraw. Every other combination goes on to stock's handler: [KEYBOARD] not held, [PTN] held, [TRK] and [FUNC] together (the octave), or neither [TRK] nor [FUNC].
- `0x4005ed2c`, at the head of the same handler, after any key's code is read: on the release of [FUNC], [TRK] or [KEYBOARD] it applies the pending amount, and stock then handles the key as before. The mod writes the amount into the current pattern through the objects stock's own transpose uses, then calls stock's setter for the same byte with the stock bits unchanged, so stock sends the same change notification its own edits send.
- `0x4005ca66`, in the main screen's drawing of the transposes (`0x4005c9f8`), where it turns from the pattern's, which stock draws, to the track's: 10 bytes become `jmp draw` and two `nop`s. It draws the track box in stock's small font and box: stock's pending amount, else this mod's (both blinking), else the applied amounts.
- `0x4005beb6`, in the blink timer (`0x4005bcf6`): this mod's pending amount blinks as stock's do, and a box that alternates is redrawn every fourth tick of the timer, about once a second.
- `0x40050454` and `0x4005049c`, in the getter and setter of the stock setting that shares the track's byte: the getter returns bits 0..1 only, and the setter keeps the degrees.
- `0x400e75a4`, in the track default that a clear runs: the degrees are kept. `0x400e7408`, where stock resets a track's semitone transpose: the degrees are reset too.
- Two masks widened in place, from bits 0..1 to 0..5: `0x400de1ec` (load, a track's byte) and `0x400de28c` (save).
- 1,668 B of code and state at `0x467b8000`, after lfolength's code at `0x467b0000`. The scale lookup and the degree rule come from `scripts/build_scale_degrees.py` (`locate`, `resolve` and `degree_move`), shared with arpscale and assembled into this chunk too.

`scripts/build_degreetranspose.py` has the reading, with every address it relies on asserted as a guard.

**Generator:** `scripts/gen_degreetranspose_code.py` composes `build_degreetranspose.compose` on stock and writes `degreetranspose_code.json`. It refuses to write unless the JSON, replayed on stock, is the build byte for byte. `test/test_degreetranspose_mod.py` checks the shipped bytes, the hooks, the refusals and the RAM.

**Checks** (2026-10-15, OS 1.11, on `degreetranspose8_DN2_1.11.syx` unless another build is named):
- `scripts/emu_degreetranspose.py`, through `scripts/emu_seqplay.py` and digikit's `panel_drive`: the keys pressed on the panel, then four trigs (C4 E4 F#4 C#5) or a chord held on the KEYBOARD page. Stock gets the same scale and the same stock keys, and is the control. In each case the notes match the rule computed in Python from the firmware's scale tables, and the amount read from the playing pattern matches what the keys set: +2 degrees in C major (E4 G4 A4 E5, F#4 and C#5 moving to F4 and C5 first), set with [FUNC] and again with [TRK]; −1 (B3 D4 E4 B4); nine presses of [+] stopping at +7 (C5 E5 F5 C6); +2 in CHROMATIC (two semitones); +1 in the track's Pentatonic Minor on D over the pattern's C major; +2 with a stock +1 semitone; and +2 on a chord held live (C E G plays E G B). After the keys, the track box's pixels match the expected text drawn by the script from the firmware's font tables, at stock's position.
- `pending`: while the keys are held the amount still reads 0 and the track box blinks between empty and `+2'`; released, it reads 2 and the box shows `+2'`. `alternation`: with a stock +1 semitone and +2 degrees, the box shows `+1` and `+2'` in turn.
- `scope`: +2 on track 1 in A1, then −1 on A2: A2's track 1 holds −1 while A1's keeps +2, and the box shows `-1'`; back on A1, both are unchanged and the box shows `+2'`.
- `clear`: with +1 semitone on track 1 and on the pattern, and +2 degrees, clearing the pattern and then the track keeps the track's semitone and its degrees, and the pattern clear resets the pattern's semitone; stock, run alongside, keeps and resets the same semitones. Each clear runs the track default (`0x400e75a4`): the pattern clear 16 times, once a track, and the track clear once.
- `ptn-stock`: [KEYBOARD] + [PTN] + [+] pressed on stock and on this build: the same notes (C#4 F4 G4 D5, the pattern a semitone up), the same semitone transposes, no degrees, and the same screen after the keys, pixel for pixel.
- `reload`: the pattern's temporary save ([FUNC] + [YES]), the amount changed to −1, then the reload ([FUNC] + [NO]) gives back +2. The stored copy the reload reads holds +2 in track 1's `+1176` and 0 in the other tracks'. The temporary save is stock's pattern save (`0x400de7a8`), which the boot's own project saves run for every pattern, and the reload is stock's pattern load (`0x400de616`), which a project's load runs for every pattern (`scripts/emu_project_load.py`).
- `stock-load`, on stock: the temporary save writes the pattern to the project's file on the card (`0x4012eb6c`) after converting it, and the reload reads it back from there. With +2 degrees and stock setting 3 written into track 1's `+1176` between the two, the card and stock's load get that byte (`0x0b`). The notes, track 1's KEYBOARD SETUP and its playing byte are those of the same run with setting 3 alone, and stock's next save writes `0x03`. (With stock's bit 7 also set, in a separate run, the card and stock's load get `0x88` and the next save writes `0x80`, but bit 7 silences the track, so the check leaves it clear.)
- The four `octave-*` cases check [KEYBOARD] + [TRK] or [PTN] + [FUNC] + [+]/[−] in both directions against stock's gestures without [KEYBOARD]. Semitone amounts stay unchanged while held and become +12 or −12 on release; the degree amount stays unchanged throughout. At zero degrees the notes match stock, including F#4 moved to F#5 or F#3. With +2 degrees, the octave combines with the degree move.
- `midi`: track 1 made a MIDI track on channel 1 by writing the masks and channel the firmware keeps for a track with the MIDI machine. With stock's +1 semitone, then +2 degrees, the note-ons the MIDI sender (`0x4012a7c6`) is given are stock's moved by +2 degrees (C#4 F4 G4 D5 becomes F4 G#4 A#4 F5), and each has its note-off.
- `midi-live`: on that MIDI track with +2 degrees, a chord of C, E and G held on the KEYBOARD page sends note-ons for E, G and B, and note-offs for the same three.
- `layered`: track 1 layered onto track 2, +2 degrees on track 1 only: track 1 plays E4 G4 A4 E5 and its copies on track 2 play C4 E4 F#4 C#5, as stock.
- `waverider`: stock and this build, each with the waverider mod applied, and track 1 made a Waverider track in MACHINE SEL. With +2 degrees the build plays E4 G4 A4 E5, the control's C4 E4 F#4 C#5 moved by the rule, and both sounds read machine type 5: Waverider plays the pitch the note hook moves.
- One build with arpscale: `scripts/emu_degreetranspose.py` passes all twelve cases and eleven checks, and `scripts/emu_arpscale.py` all eleven runs, each reporting `0 failing case(s)`.
- One build with lfolength, whose code is at `0x467b0000`, below this mod's: `track-ionian` and `reload` pass.
- `dnfw mods matrix`: `yes` with every other mod, in both orders.
- Integrity 21/21. The code disassembled as `m68k:cfv4e` has no scale-8 indexing.

**Not run:** a power cycle in the emulator, which has no +Drive, so the evidence there is the save and load above; on the instrument, a MIDI track's amount changed while a key is held; this mod with layermidi or midiarp (their `dnfw mods matrix` notes say what should happen).

**Hardware test.** One audio track, an FM synth sound, KEYBOARD SETUP SCALE IONIAN, ROOT C; four trigs playing C4 E4 F#4 C5.
- Pass: holding [KEYBOARD] + [FUNC] and pressing [+] twice blinks `+2'` in the track box while the trigs still play as recorded, and on release the trigs play E4 G4 A4 E5 and `+2'` stays; [KEYBOARD] + [TRK] + [+] does the same; on the KEYBOARD page, C E G plays E G B; with [FUNC] + [+] added, the track box alternates `+1` and `+2'`; [KEYBOARD] + [PTN] + [+] moves the pattern a semitone, shown `+1` in the title bar as stock shows it; KEYBOARD SETUP does not open after these keys.
- Fail: anything else, a hung note, or a crash.

**Scope hardware test.** On A1, set `+2'` on the track.
- Pass: selecting A2 shows no amount and A2's notes play unmoved; back on A1, `+2'` shows again and A1's notes move; another project opens without it; after saving the project and a power cycle, A1 still shows and plays it; [KEYBOARD] + [FUNC] + [+] stops at `+7'`, and [−] at `-7'`; clearing A1's pattern ([FUNC] + [PLAY]) keeps the track's degrees, as it keeps the track's semitone transpose; copying A1 and pasting it to another slot carries the amount.
- Fail: an amount that follows you to another pattern or project, an amount lost by the power cycle, or a clear that treats degrees differently from semitones.

**MIDI and layering hardware test.** A MIDI track sending to a synth, and the audio track above it, both with KEYBOARD SETUP SCALE IONIAN, ROOT C.
- Pass: on the MIDI track, trigs playing C4 E4 F#4 C5 send E4 G4 A4 E5 after [KEYBOARD] + [FUNC] + [+] twice, and C E G held on the KEYBOARD page sends E G B, each released cleanly; with the audio track's TRACK WILL TRIGGER set to another audio track and +2 degrees on the source only, the source plays E4 G4 A4 E5 and the destination C4 E4 F#4 C5.
- Fail: a MIDI track that sends stock's notes, a hung note other than the held-key case above, or a layered destination moved by the source's degrees.

**Octave hardware test.** Start with the arp off and all transposes at zero. In C major, sequence F#4. Hold [KEYBOARD] + [TRK] + [FUNC] and press [+]: the pending semitone amount shows `+12`, with F#4 sounding until stock applies the change on release, then F#5. [KEYBOARD] + [PTN] + [FUNC] + [+] does the same for the pattern, as [PTN] + [FUNC] + [+] does. With a degree amount already set, the track's octave leaves that amount as it is, and the track box alternates the two after release.

## Mod: `directjump` (direct jump)

**Status: not yet tested by the repository owner.** By [w-winter](https://github.com/w-winter). On w-winter's Digitone II, `directjump4_DN2_1.11.syx` passes the jumps, the switch, the arp, the load, held notes and a power cycle (2026-11-12, `docs/flashing.md`). A script checked the jumps from the instrument's MIDI, and [STOP] just after a cue passed at 80 BPM and 1/8X. The switch's state right after flashing, the chains and external MIDI clock were not checked there. Checked in the emulator, 2026-11-11 and 2026-11-12, on the same build (below).

Stock 1.11 changes to a pattern cued with [PTN] and a [TRIG] key when the playing pattern ends, or at its CHANGE length. This mod adds the Analog Rytm's DIRECT JUMP as a switch in the PTN view. Press [PTN] (tap or hold), then [UP] to turn it on, or [DOWN] to turn it off. The title bar shows "Direct Jump ON" or "Direct Jump OFF". Off is the default, and what a fresh instrument reads.

While the switch is on, [PTN] lights magenta in the PTN view, the colour of PATTERN MUTE mode, where stock lights it white. Bank selection ([FUNC] + [PTN]) keeps stock's colour.

With the switch on, a pattern cued in the PTN view while the sequencer plays starts on the next step. At 1x, a cue in about the last third of a step starts on the step after. The sequencer prepares each step a moment before you hear it. A cue near the end of a step comes too late for the next one.

The new pattern goes on from the playing pattern's position, wrapped by its own length. For example, if A01 is on its step 11 and A02 has 8 steps, A02 goes on from its step 3. In per-track mode, each track takes that position, wrapped by its own length, and goes on at its own speed. The Analog Rytm uses the same rule. Its commit sets `new_step = master_step mod length`, as Zac-Kyoti's reading of the Rytm's OS 1.73 shows (`reference/AR_DIRECT_JUMP.md` in `Zac-Kyoti/octatrack-kyoti-fw`).

![The PTN view in the emulator after [UP], stock 1.11](img/emu-directjump-ptn-stock.png) ![The same view and key on this build: "Direct Jump ON" in the title bar](img/emu-directjump-ptn-on.png)

- Chains, songs and MIDI program changes keep stock's change at the end of the pattern. This includes a chain made with [PTN] held and [TRIG] keys, the manual's legacy procedure. A cue while the sequencer is stopped also changes as on stock.
- The mod takes a cue made with the switch on at the sequencer's next tick, within about 40 ms at 120 BPM. Turning the switch off after that does not cancel the jump.
- Until the jump, at most a step after the cue, the jump takes the newest cue. So a second cue, a program change, a chain confirmed with [YES] or a cue made with the switch off jumps in its place.
- From the new pattern's first step on, the old pattern plays nothing, on audio tracks or MIDI tracks, and its arps stop. A note that started before the jump plays to its end.
- At 1x, the mod makes the jump a sixth of a step before the new pattern's first step. If micro timing moves a trig on that step earlier than that, the trig plays at the jump.
- With Page Loop on, the position is the full pattern's, which the top row of [TRIG] keys shows. The looped page plays as before, and the new pattern goes on from that position.
- With CHANGE shorter than the pattern, the position is still the pattern's.
- LST and !LST mark the last pass before a change. A jump cuts that pass short: no LST trig of either pattern plays, and no !LST trig stops. A cue too late for the next step is the exception. The old pattern plays one more step, which counts as its last pass, so an LST trig on that step plays.
- The A:B count starts again at the jump, as at stock's change. With Page Loop on in the new pattern, the count's first pass starts at the jump's position in the looped page. 1ST trigs are expected to play again in the new pattern's first pass, because the jump runs stock's reset of the trig conditions.
- The switch is one byte of the settings block, `0x405cd8c1`. It comes after reloadconfirm's `0x405cd8ae` and arpscale's `0x405cd8af`, and after `0x405cd8b0..0x405cd8c0`, where the first degreetranspose builds (pull request #212 before its rework) kept their amounts. The instrument saves the block with its settings. On w-winter's Digitone II, the switch survives a power cycle without SAVE PROJECT, as reloadconfirm's and arpscale's switches do. The mod writes the byte only through the stock setter.

**What changes:** nine edits in section 3 and a platform `CODE` chunk.
- `0x402008cc`, the PTN view's key handler in its vtable: [UP] and [DOWN] presses go to the mod, and all other keys to stock's handler `0x400fa6be`. Stock does nothing with [UP] and [DOWN] in this view (`0x400fabb0`). The message uses the view's own message line (`this + 120`, `0x4005628c`).
- `0x4020097c`, the PTN view's LED method in the vtable of its `LedHandler` base (`this + 104`), stock's thunk `0x400fa6b4`. With the switch on and the view showing patterns (`this + 137`), the mod sets [PTN]'s LED 4 to `0x61` through stock's setter `0x4002c318`. Then it runs stock's method. The setter keeps an LED's first value in a frame (`0x4002c342`), so stock's white for [PTN] in that frame is ignored. PATTERN MUTE mode lights the [TRIG] keys `0x61`, and GLOBAL MUTE mode `0x21` (the manual's magenta and green).
- `0x400fa1e0`, after the PTN view posts a cue: with the switch on and the sequencer playing, the cue is the mod's.
- `0x400da406`, where the tick routine reads the tick: the mod's cue runs the queue path on the next tick past 0. Stock runs it on tick 2 only. After the arming, the queue path waits for the switch, so stock's tick 2 cannot clear the arming (`0x400da41c`).
- `0x400da45a`, the test for the last step before a change: for the mod's cue, when its pattern is not the playing one, stock's arming at once (`0x400da4d2`).
- `0x400da6e6`, the switch: for the mod's switch, the start step is the change counter `0x42c5a91c`, wrapped by the new pattern's length when that is above 1. The counter holds the old pattern's position of the step that the switch fills.
- `0x400d9e10`, where the sequencer starts to prepare its next events. On the real tick that ends an armed jump's step, the mod frees the old pattern's queued events and runs stock's switch (`0x400da58e`). It waits while STOP is pending. Stock prepares a step one step before it sounds, so without this the next step is the old pattern's.
- `0x400da7a6`, the switch's kit event: for a jump, at that tick, before the new pattern's first notes.
- `0x400da7c2`, the switch's bridge from the old pattern's tracks. For a jump, every track of the new pattern starts on the start step, wrapped by its own length. Its phase starts again (the Rytm's rule). Its condition cycle starts there too, wrapped by the looped page with Page Loop on. LST is off for that first step. Then stock's preparation runs again from `0x400d9e10`, so the first step goes through stock's own routing.
- 1,196 B of code at `0x46790000`, between lfowaves' code and arpmodes.

The jump frees these events from the sequencer: note-ons and locks for voices and MIDI, and arp requests (type 9, `0x400d9ee4`). Stock queues an arp request for each audio track with every step, with the arp on or off. Live input, releases, records that stock has marked, recurring clocks and configuration events stay. A voice counts its own note-off down (`0x80005220`), and MIDI keeps note-offs in its own lists, so the jump never meets a note-off in the queue.

Each record is unlinked under masked interrupts, then freed through stock's own routines (`0x40138a0c`, `0x4012a3d2`, `0x40138a84`). Stock's own discard only marks a record, which then keeps its lock until its old time.

A jump can interrupt the MIDI task just before it queues a note group (`0x4012b478..0x4012b49e`). That group reaches the queue after the jump, so it still plays. This is read from the code. Stock's discard at its own change misses such a group in the same way.

`scripts/build_direct_jump.py` has the reading of the firmware. Every address it relies on is asserted as a guard (64). `scripts/gen_directjump_code.py` writes `directjump_code.json` and `site/js/mods/directjump-code.js`, and refuses to write unless the JSON, replayed on stock, is the build byte for byte. `test/test_directjump_mod.py` checks the shipped bytes, the hooks and the refusal of an image that is not stock.

**Sources.** Four of the nine sites are the ones that De-Pattern's dn2mk2-firmware uses for its DIRECT JUMP (`docs/jump.md`, AGPL-3.0-or-later, listed in `docs/references.md`). One more is the instruction after its cue site. The LED method and the three sites of the next step come from this mod's own reading. This mod reads each site again in stock 1.11, and it has no code from that project.

**Browser:** `site/direct-jump.html` (2026-11-11). `site/js/mods/directjump.js` ports `apply`, and `test/test_js_build_matches_cli.py` builds the mod as the page does and with `dnfw mods apply`.

**Checks** (2026-11-11 and 2026-11-12, OS 1.11, `dnfw mods apply --mod directjump`, `directjump4_DN2_1.11.syx`, sha256 `f46778d900be5ee9b0b1c8ad26f98d834a801483bc40e70dccf905a1f396b5ef`, digikit-seqplay's `panel_drive` at `92e29144`):
- `scripts/emu_directjump.py`: 26 cases, the switch check, the LED check and the pool check, each on stock and on the build. The patterns use complementary trig sets from a binary de Bruijn sequence, and different notes, so the notes name the pattern and its position. `panel_drive` records every cue post, tick, step boundary and switch.
- From these records the script predicts each step's note or silence. Each step must hold exactly that note, or none, among every voice sent to the DSP and every MIDI note. So an extra or a doubled note fails. Stock must match the same prediction with start step 0. All pass:
  - The switch off: the build equals stock note for note. With the switch on, the same is true for a chain from the chain creator. It is also true for a chain made with the manual's legacy gesture. That gesture holds [PTN] and presses a [TRIG], then presses each next [TRIG] with the previous one held.
  - Patterns of 16 and 16, 16 and 12, and 12 and 16 steps, a jump and a jump back, and twelve cues among patterns of 16, 12 and 7 steps. Every cue starts on the predicted step, at the predicted position. That step is the next one, or the one after for a cue after the sequencer's last tick.
  - A second cue before the first one's switch: the switch takes the second.
  - Page Loop on page 2 of 32 steps. A jump into a pattern with Page Loop on page 2. After it, track 1's condition cycle is its next step wrapped by the looped page. Per-track mode with track 1 of 5 and 7 steps (the start past the track's length), and CHANGE 8 on a 16-step pattern.
  - Every trig LST, for an early and a late cue, and every trig !LST, for an early cue.
  - "Stop pending" written between the arming and the switch, then PLAY: the build equals stock note for note. The arming stays across STOP. At the first boundary after PLAY, stock's switch installs the playing pattern at its own position, so nothing changes.
  - Track 1 as a MIDI track: the jump starts on the next step in the MIDI messages.
  - Track 1's arp on UP: the jump starts on the next step. A jump to a pattern with no trigs: no arp note of the old pattern follows.
  - Per-track mode with track 1 at 1/2x in A01 and 2x in A02, a jump to A02 and one back, judged on half steps. Each track starts on the start step, wrapped by its length, and goes on at its own speed.
  - Trigs on even steps, each 1.5 steps long, as notes to the DSP and as MIDI. Every note ends 1.5 steps after it starts. In each run, two notes of the old pattern sound across a jump.
  - Every trig of A02 a quarter step early by micro timing. A02's notes sound a quarter step early. On the jump's first step, the note sounds 0.008 step after the jump, which is 0.087 step after its time. Stock plays the first step after its own change on time.
  - A cue in A01's first pass, to a pattern with every trig 1:2. The count starts at the change, on stock and on the build, so the new pattern's first pass plays. It goes on across the pattern's own ends, so the second pass is silent and the third plays.
  - A cue at step 21 of A01's second pass, to a 48-step pattern with Page Loop on page 2 and every trig 1:2. The looped page's first pass plays from the jump's position (step 5 of the page), and its second pass is silent. Stock is judged only to its own change, as in `pageloopto`.
  - Pool: sixteen tracks at 1/8x with arps on UP, and eight rapid alternating cues. Stock's lock allocator (`0x40138992`) and record allocator (`0x401389dc`) never find their pools empty, on stock and on the build. The build jumps once for each cue.
  - The switch: [UP] and [DOWN] set the byte, with [PTN] tapped and with [PTN] held. Each press makes one settings write, and the repeats of a held [DOWN] write nothing.
  - The LED: the firmware's colour cache (`0x466b7420`, one byte per panel channel) holds [PTN]'s byte. In the PTN view it is `0x71`, then `0x61` after [UP]. With the view closed it is off, in bank selection `0x83`, and after [DOWN] `0x71` again. Stock holds `0x71` in the PTN view throughout, and the same bytes in the other states.
- Controls, on builds made for the check only. The next-step prediction fails on `directjump3_DN2_1.11.syx`, the earlier two-step build: in `shorter`, `back`, `rapid` and `speeds`, every cue starts one step later than predicted. `pageloopto` fails on this build without its Page Loop branch: one step after the jump, the cycle reads 0, and stock's rule gives 8. On that build `abloop` fails too: the looped page's first pass is silent, and its second plays.
- With the jump's call that frees the old events replaced by NOPs, `shorter`, `back`, `rapid`, `early` and `lstlate` fail. An old note plays where the new pattern is silent or beside the new pattern's note.
- The pool check fails on `directjump3`, with 14 empty lock allocations and 4 empty record allocations. It fails on a next-step build that marks the old events as stock does, without freeing them (19 empty lock allocations). It also fails on this build when it keeps the old arp requests (71 empty record allocations).
- Every branch: `panel_drive --count` at each branch of the new code. The counts come from `equal`, `pertrack`, `chain`, `rapid`, `midi`, `pageloopto`, `pool`, `speeds`, `long`, `longmidi`, `early`, `ab` and `abloop`. Each path that frees, sets or commits runs. 33 jumps free 698 records, one MIDI payload and 9 emptied buckets. Each jump frees one arp request for each audio track, with the arps off too.
- Three paths that keep a record never run: a voice's release, live MIDI input, and a MIDI group of another kind. They keep the record as stock does. In `long` and `longmidi`, notes sound across each jump, and the jump finds no note-off in the queue.
- Cost, in emulator instructions, which are not the hardware's cycles. While idle the new hook adds 4 instructions to each sequencer interrupt: the median interrupt goes from 685 to 689. A jump frees its old events in 510 to 619 instructions with one track, and 1,459 to 2,869 with sixteen slow tracks with arps.
- The jump's whole interrupt takes 7,397 with one track, where stock's largest interrupt in the same run takes 8,049 (its own change). With the sixteen slow tracks, each jump's interrupt takes 18,884 to 20,247, and stock's largest takes 23,294. The largest interrupt in that run, 64,934, comes nine steps after the last jump, when the sixteen tracks prepare a step while their arps play. Stock alone takes 64,932 in its largest interrupt with the same tracks at 1x and no jumps.
- Every run watches the fault reporter (`0x4011ea6a`) and the DSP uploader's refusal (`0x400cf678`), and neither runs.
- The image boots from reset (`scripts/emu_boot_check.py` on its MAIN OS section).
- Every path to the hooked post starts in the PTN view's key handler. `0x400fa11e` makes the post and has three callers (`0x400fa2a2`, `0x400fa7e8`, `0x400fac22`). The first is in `0x400fa27e`, and only that handler calls `0x400fa27e`. The scan covered pc-relative and absolute calls in `0x40000400..0x40200000` and the address as data in the whole image. Its control found 213 calls to `0x4011c7ba`.
- No absolute operand in MAIN OS addresses `0x405cd8ae..0x405cd95b`. The same scan finds the payload's `0x405cd8a3` four times. Each of the 114 absolute references into the settings block below it is followed (48 bytes) only by small offsets, and the settings defaults clear `0x405cd85c..0x405cd8ad`.
- Integrity 22/22. The chunk has no scale-8 indexing (`scripts/check_coldfire.py`).

**Not run:**
- On the instrument: chains. The emulator runs both gestures (`chain`, `trigchain`).
- A cue while a song row with its own length plays. The change counter then wraps at the row's length.
- External MIDI clock.
- A program change, or a chain confirmed with [YES], between a jump's cue and the jump. The jump takes it, as `twice` shows for a second cue (read from the code).
- 1ST trigs after a jump. Expected: they play in the new pattern's first pass, because the jump runs stock's reset of the trig conditions.
- midiarp across a jump (see `docs/mods-compatibility.md`).

**Hardware test.** Flash `directjump4_DN2_1.11.syx`. The switch is kept in the instrument's settings, which survive a flash. So the first check needs an instrument whose switch has never been on.

Setup, in an empty project with the sequencer stopped:
1. Select A01: [PTN], then [TRIG 1].
2. Track 1 gets a trig on every step. Press [TRK] + [TRIG 1], then [RECORD] for GRID RECORDING, then [TRIG 1] to [TRIG 16], then [RECORD] again.
3. Track 2 gets a bar marker. Press [TRK] + [TRIG 2], then [TRK] + [FUNC] + [+] to raise the track an octave. On the TRIG PARAMETERS page, set LEN so a note lasts 8 steps. Then press [RECORD], [TRIG 1] and [RECORD].
4. Copy A01 to A02: press [PTN], then [TRIG 1] + [RECORD], then [TRIG 2] + [STOP], then [NO].
5. Select A02. Press [PTN] + [+] seven times, so A02 plays a fifth above A01. Then select track 1 and turn the filter's frequency well down on its FLTR page. A02's track 1 now sounds darker than A01's.

- Pass:
  - Before you press [UP] in the PTN view, press [PLAY] on A01, then [PTN] + [TRIG 2] near step 6. A02 starts after A01's step 16, as on stock: the switch is off by default.
  - In the PTN view, [UP] shows "Direct Jump ON" and [DOWN] shows "Direct Jump OFF". Holding a key does not repeat the message.
  - In the PTN view, [PTN] is magenta while the switch is on, and white while it is off. The magenta is the same as the [TRIG] keys' in PATTERN MUTE mode. In bank selection ([FUNC] + [PTN]), [PTN] has stock's colour.
  - With the switch on, cue A02 early in a step. A02 starts on the next step, and its first note is already the darker sound. The bar marker keeps its place, every 16 steps from PLAY. The running light on the [TRIG] keys does not go back to step 1.
  - A cue of A01 while A02 plays does the same. Then cue back and forth quickly for half a minute: after each jump, track 1 has the sound of the pattern that plays.
  - Cue during steps 2 to 6: the bar marker sounds for its full 8 steps across the jump, and then ends.
  - On A01's PAGE SETUP page ([FUNC] + [PAGE]), set SPEED to 1/8X, so a step lasts about a second. Lower the tempo if you need more time. Just after the running light moves, cue A02, and press [STOP] before the light moves again. Then press [PLAY]. Do this with the switch on and with it off, then set SPEED back to 1X.
  - Both times, A02 does not sound before the stop, [PLAY] starts A02 from its first step, and no note hangs. A high note before the stop means [STOP] came too late, so try again.
  - In both patterns, make track 1 a MIDI track ([FUNC] + [SYN], the MIDI machine) on a channel that a synth or MIDI monitor receives. Cue again: the MIDI notes change on the next step, and no note hangs.
  - Turn on track 1's arp in both patterns ([FUNC] + [ARPEGGIATOR]). Cue back and forth quickly for half a minute: the arp follows each jump, and no note hangs.
  - Give all 16 tracks a trig on every step and the arp on, in both patterns. In both patterns' PAGE SETUP ([FUNC] + [PAGE]), set PER TRACK mode ([FUNC] + [YES]) and SPEED 1/8X on tracks 9 to 16. Play for a minute with the switch off, cueing back and forth, and then for a minute with it on. With the switch on, there is no stutter, late note or slow screen that the minute with the switch off did not have. No error message shows.
  - A chain made with [FUNC] + [YES] in the PTN view changes at the end of the pattern. So does a chain made with [PTN] held and [TRIG] keys, as in the manual's legacy procedure.
  - With the switch on, turn the instrument off and on without SAVE PROJECT: the switch is still on. Do the same with the switch off: it is still off.
  - Last, turn the switch on and flash a build without Direct Jump, such as stock or your usual build. A cue changes at the end of the pattern, and your other settings are as before. When you flash a Direct Jump build again, the switch is still on.
  - If you have a source of MIDI clock, such as a DAW over USB: set CLOCK RECEIVE on (SETTINGS > MIDI CONFIG > SYNC) and cue again. The jump starts on the next step, as on the instrument's own clock.
- Fail: anything else. For example: an error message, a crash, a hung note, or a cue that waits for the pattern's end with the switch on.

## Mod: `pslide` (parameter slides)

**Status: not yet tested by the repository owner.** By [w-winter](https://github.com/w-winter). The design was agreed in issue #391.

External reports from w-winter's Digitone II are in `docs/flashing.md`. On 2026-11-26, `pslide3_DN2_1.11.syx` passes the checks of the hardware test below, run over USB by a script. `pslide4_DN2_1.11.syx` differs from it in how a slide starts (see **The load**). On 2026-11-27, `pslide4`'s pslide passes the checks that a slide's start can change: the slides, a turned knob, the mutes and the dense pattern by ear.

`pslide5_DN2_1.11.syx` differs from `pslide4` in two fixes. A preset lock of another machine on the first note after [PLAY] now changes at once. A knob turned just after a chord starts now takes its parameter on every voice of the chord. `pslide4` fails the emulator cases of both fixes (`machine-first`, `next-preset-first` and `knob-chord-after`).

On 2026-11-28, `pslide5` passes the same checks on w-winter's Digitone II as `pslide4`'s pslide. No check on the instrument reaches the two fixes.

The current build, `pslide6_DN2_1.11.syx`, lowers the load while slides run and speeds up a note's start (see **The load**). On 2026-12-02, it passes the same checks on w-winter's Digitone II: the slides, a turned knob, the mutes and the dense pattern by ear. The load on the instrument is below.

Stock 1.11 changes a locked parameter at once, when its trig plays. This mod adds SLD (slide) to TRIG PAGE 2, on DATA ENTRY knob E, under RTRG. On stock, that place is empty.

In GRID RECORDING mode, press [TRIG PARAMETERS] twice to open TRIG PAGE 2. Hold one or more [TRIG] keys and turn knob E, as stock sets RTRG with knob A on the same page. SLD goes from OFF through 1/2, 1, 2, 4, 8 and 16 to NEXT, and stops at each end. With no [TRIG] key held, SLD shows OFF and knob E does nothing. With more than one [TRIG] key held, SLD shows the first held trig's value, and knob E moves the SLD of each held trig.

A value other than OFF shows inverted, as a locked parameter does. To set SLD back to OFF, hold the [TRIG] keys and press knob E, as you remove a parameter lock.

![Stock 1.11's TRIG PAGE 2 with a trig held: knob E's place is empty](img/emu-pslide-trig-page2-stock.png) ![This build's TRIG PAGE 2 with the trig held: SLD 4, inverted](img/emu-pslide-trig-page2-sld.png)

A trig with a length (1/2 to 16) glides to its locks over that many steps of the track's speed. Each parameter starts from the value that the track had just before the trig. That is the value on the track's last voice, or the preset's value when the track has no voice of its own. A parameter that the trig before locked, and that this trig does not lock, glides back to the preset's value over the same length.

A NEXT trig glides from its own locks to the values of the next trig, and arrives as that trig plays. The next trig is the next note trig or lock trig within the track's length, or within the looped pages when Page Loop is on. When no other step has a trig, the slide lasts a whole cycle. If only one of the two trigs locks a parameter, the other end is the preset's value.

A NEXT trig's own locks change at once when it plays, as on stock. The time is the grid distance: the next trig's micro timing does not change it. The next trig's condition does not count, so the slide arrives at the next trig's values even when that trig does not play. A NEXT trig reads the next trig's locks, the track's length and Page Loop when it is prepared, a step before it plays. An edit of these during its slide does not change the slide.

- Each note glides on its own voice. A retrig, a note of the same chord, or an arp note that starts during the slide joins it. It starts from the value that the slide has reached. Retrigs do not start the slide again.
- A lock trig glides on every voice of its track, each voice from its own value.
- A new slide on a voice starts from where the voice's earlier slide was. The earlier slide goes on, on its other voices.
- A lock trig without SLD that locks a sliding parameter takes it out of the slide on each voice. The parameter takes the lock, as on stock. The slide's other parameters go on.
- A note of another trig on a sliding voice ends the slide on that voice. This happens with VOICES 1, or when another track takes the voice.
- A slide ends exactly on its values. A tempo change during a slide changes the rest of it.
- A turned knob takes its parameter out of the slide, and the parameter follows the knob. As on stock, where a turned knob replaces a playing lock, the knob's value starts from the preset's value. So the parameter can jump at the first turn.
- [STOP] stops every slide where it is. A pattern change stops the old pattern's slides where they are, as the new pattern starts.
- At [STOP], stock frees the track's voices. So the first trig after [PLAY] slides from the preset's values to its locks. A parameter that only a trig before [STOP] locked plays at the preset's value at once.
- With the Direct Jump mod, a jump stops the old pattern's slides as the new pattern's first note plays. A jump that starts a shorter pattern on its step 1 looks like stock's change to this mod, and its slides stop a step late.
- A trig with a preset lock of another machine changes at once, as on stock, with a length or with NEXT. A lock trig changes at once on a voice that plays another machine than the track's sound.
- A trig that does not play, on a muted track or because of its condition, starts no slide.

**The parameters that slide.** A parameter slides when stock offers it as an LFO destination (bits `0x1e00` of its record) and its maximum is `0x5000` or more. `scripts/build_pslide.py` (`masks`) reads the table from stock's records when the code is made, for the shared pages, each machine and each filter type. The mod reads no record while it runs. These parameters slide:
- LFO 1 to 3: SPD, FADE, SPH and DEP.
- The filter envelope, BASE, WIDTH and key tracking. The AMP envelope but its delay, PAN and VOL. The delay, reverb and chorus sends, bit reduction, sample-rate reduction and overdrive.
- FM TONE: every parameter but ALGO, the four ratios, phase reset, the operators' trig and reset switches and their key tracking.
- WAVETONE: every parameter but the two wavetables, the oscillator modulation, phase reset and the noise type.
- FM DRUM: every parameter but ALGO, the noise reset and the ring modulation.
- SWARMER: every parameter but the main octave.
- The filters: frequency and resonance (Q and gain on the EQ), the multimode filter's type, and the comb filters' lowpass and feedback.

ALGO, the switches and the other parameters with few values change at once, as on stock. The DSP reads some parameters only when a note starts (measured in digikit's SHARC runner, issue #391). These include the amp ATK, FM TONE's operator envelope times and some FM DRUM parameters. A slide of one of them is heard from the next note, which starts from the value that the slide has reached. Waverider has no row in the table, so on a Waverider track the shared pages and the filter slide. The LFO destinations that `moddest` opens do not slide.

**Where SLD is kept.** SLD is three bits of the step's flag word: bit 0 of the value in `0x0008`, bit 1 in `0x0020` and bit 2 in `0x0040`. Stock has setters for `0x0008` and `0x0020`, and its FREEZE TRACK carries them, but no stock control sets them (read in stock 1.11). A hook makes FREEZE TRACK carry `0x0040` too. The repository's own tools use none of the three (issue #391).

The mask that clears a trig's own settings (`0x4004fd36`) becomes `0x7f97`, so SLD goes with the trig. These clear SLD, measured with that mask on 2026-11-24:
- removing a trig, and placing a trig on a step that had a trig before
- LIVE RECORDING's erase and STEP RECORDING's [NO]
- NOTE EDIT's delete and clear
- [TRIG] + [PLAY]

NOTE EDIT's UNDO of a clear gives the trig back without SLD, as stock gives it back without RTRG's lock.

Trig copy and paste carry SLD through two hooks, because stock's clipboard keeps ten flag bits and not these three. FREEZE TRACK carries all three. Page paste, track paste and [FUNC] + [LEFT]/[RIGHT] keep the word. Stock plays a pattern with SLD's bits as it plays the same pattern without them (the case `stock-plays`). Stock's pattern save and reload keep the bits (`stock-reload`).

**The load.** A slide moves its values in the audio-frame interrupt, at stock's call of the value smoother (`0x400db12a`), through the hook bus's `ev_targets`. A slide writes each value as its voice's target and its smoother state. So the smoother adds no lag, and an LFO modulates the slid value. In a frame where a note or a lock trig plays, no slide moves.

In other frames, a cursor walks the running slides in turn, up to a hard cap of 256 value writes per frame. The frame first finishes the starts of the previous note's frame, and each counts against the cap as 16 writes. A slide moves only when one of its voices fits in what remains of the cap. If no voice fits, that slide goes first in the next frame.

A multi-voice slide that does not fit whole moves the voices that fit, and its other voices take the next turn. The walk then goes on to the next slide, so a wide slide does not hold the others back. A slide catches up by the sequencer's clock. When its voices take turns, a voice can reach its target a few frames late. Two of the checks below allow for this.

A start costs less than stock's lock writes when every lock slides on a reused voice. For a note of a slide, stock's restore runs only for non-sliding locks, and the mod skips it when none remain. When the voice keeps its sound, every lock slides, and nothing hooks the applier, the pre-note hook finishes the start in one trip. Otherwise, stock's applier gets the trig's own list, with its count lowered to the locks that do not slide for that call. When every lock slides, the mod calls the applier only if another mod hooks it (`arpplocks` reads every call).

In the note's frame, the voice takes its start values and their lock bits. The slide's own records wait for a later frame, or for the next lock trig. These are its copy of each start value, and which slide writes each value. The slide's time starts at the note, so the wait does not change the values that the DSP gets. A trig that loads a whole sound, such as a preset lock, starts its slide at once.

A trig's slide is prepared at step evaluation, a step before the note, in one of 96 buffers. With every buffer in use, a new trig's locks change at once, as on stock. A track has five places for slides whose trig's list stock still holds. With all five in use, a new trig's locks also change at once.

A waiting slide keeps stock's lock list of its trig, so that the list's address names the trig until its notes play. It lets the list go in the first frame after stock lets it go. Stock has 64 lists. When a trig does not play, stock lets its list go without a note, and the waiting slide ends.

**What changes:** thirteen edits in section 3 and a platform `CODE` chunk.
- `0x400d8ae2`, step evaluation, after it stores the event's lock list and sound: a trig with SLD gets a slide that waits for its notes. While it waits, it adds one to the use count of the trig's lock list, so the list's address names that trig.
- `0x40026bac`, a note, before stock restores the voice's locked values: the start values, from the track's last voice.
- `0x40026c34`, the note path's call of the lock applier (`0x400db092`): the locks that do not slide.
- `0x40026c3e`, a note, after the applier: the slide starts, or the note joins it.
- `0x40026642`, the lock trig's applier call for each voice. The trig's locked parameters leave the voice's older slides, and the voice gets a slide of its own.
- `0x4006dde6` and `0x4006df1a`, the TRIG page's calls of the page renderer and the knob handler: SLD in knob E's place, and knob E.
- `0x4006793e`, the parameter pages' key handler, at the push or release of a knob that has no parameter. On TRIG PAGE 2, the release of knob E's push sets the held trigs' SLD to OFF.
- `0x40053e1a` and `0x400555c2`, trig copy and trig paste: SLD in the clipboard.
- `0x400550da` and `0x4005520a`, FREEZE TRACK's read and set of `0x0020`: `0x0040` with it.
- `0x4004fd36`, the clear mask: `0x7fff` -> `0x7f97`.
- 6,448 B of code at `0x46c00000`, then 93,680 B of state that the platform's loader clears. The frame routine is a handler of `ev_targets`.

`scripts/build_pslide.py` has the reading of the firmware, and the routines are `scripts/pslide_engine.py`, `pslide_prepare.py`, `pslide_notes.py` and `pslide_ui.py`. 48 guards check the stock code that the routines rely on, and the first bytes of each stock routine they call. `scripts/gen_pslide_code.py` writes `pslide_code.json` and `site/js/mods/pslide-code.js`, and refuses to write unless the JSON, replayed on stock, is the build byte for byte. `test/test_pslide_mod.py` checks the shipped bytes, the hooks and the refusal of an image that is not stock.

**OS 1.12.** `scripts/osport_survey.py` maps every address of `build_pslide.py` to 1.12 (`map_1.12.json`, each site's bytes equal or relocated). Each hook's return is its 1.12 site plus the bytes it displaces (`build_pslide.overrides`). `gen_pslide_code.py --os 1.12` writes `pslide_code_1.12.json`.

The 1.12 code differs from 1.11's only in address words, each a 1.11 address moved to its 1.12 one. The table of the parameters that slide is the same. `test/test_pslide_112.py` checks this.

**Sources.** The per-voice values and the smoother's call are this repository's own reading (`docs/engine-state.md`, `docs/fx-master-modulation.md`). De-Pattern's dn2mk2-firmware also slides at the smoother's call (`docs/slides.md`, AGPL-3.0-or-later, listed in `docs/references.md`). That document was read for its method only. This mod reads each site again in stock 1.11, and it has no code from that project or from Overtone.

**Browser:** `site/param-slides.html` (2026-11-25). `site/js/mods/pslide.js` ports `apply`. `test/test_js_build_matches_cli.py` builds the mod alone, and with Waverider, fxmod and lfo4, as the page does and with `dnfw mods apply`.

**Checks** (2026-12-02, digikit `main`'s `panel_drive` and `coupled-run` at `5f6be832`). OS 1.11: `pslide6_DN2_1.11.syx`, sha256 `f5b04c1a5cd8680ad888e55f50690c8024ff53255d6e1a396622f9eae2d73ac8`. `dnfw mods apply --mod pslide` on stock 1.11 gives this file at commit `15c55d3b`, under the same file name. OS 1.12: the same command on stock 1.12, at the same commit. The checks below ran on the same code before its commit, and six of the cases ran again on this file.
- `scripts/emu_pslide.py` runs 91 cases. Most compare every frame sent to the DSP (`0x400cf7be`) with stock's. Stock's jumps give each slide's start and end values. The build must follow the line between them, arrive within a frame and a half of its time, and stay. Other cases read the step flags (knob E and the edits that carry SLD), and two run on stock only. All pass.
- Two cases allow more time, because their voices take turns under the cap of 256 writes. In `dense`, a lock trig on 16 voices with 43 locks each, a voice may arrive 4 frames (2.7 ms) later than that. `retrig-dense` retrigs a trig that locks every knob. There each voice must be on its lock 4 frames after the slide's end, and other joins after 2.
- `retrig-dense-overlap` plays that retrig while step 1's 16-step slide runs on its own voice. Step 1's voice keeps to its line until a retrig note takes it. `chord` also checks that the note path's last hook gives stock back D2 to D7 and A2 to A7 as stock called it.
- `lfo-locks` slides SPD, FADE, SPH and DEP of LFOs 1 to 3. These values go to the ColdFire's LFO evaluator (`0x40137726`) alone. So the case captures the values that the evaluator reads in each frame, and each follows the line.
- The cases cover each length and NEXT, with and without Page Loop, on tracks 1, 2 and 12. Two use per-track mode, at 2x and with a track length of 8. Others cover every rule above, chords, retrigs, unison, arp notes and lock trigs with and without SLD. Three put a preset lock on the first note after [PLAY], when the track has no voice of its own. One lock trig locks every knob of six pages, and one case runs the pool out. Others mute 15 tracks, empty stock's lock lists, move the clock back, and run every edit that carries SLD, NOTE EDIT's UNDO included.
- Two cases restart from STOP, with and without a lock on the first step. Others check knob E, its press and SLD's inverted look on the screen. One turns a knob during a lock trig's slide (`knob-locktrig`). One writes a voice's target as a knob does, just before a slide starts on that voice, and the slide still reaches its lock. Another writes each voice's target of a chord just after the chord's frame, and each voice follows that value.
- Two cases check stock's work as a slide starts. A lock that does not slide goes back to the sound's value, and a preset lock loads its whole sound. One plays a chord of three with NEXT on all 16 tracks: 48 notes at once, of which stock starts 16.
- The cases `waverider`, `lfo4`, `directjump`, `arpplocks` and `arpplocks-mono` each run this mod with that mod. Their control is that mod without this one, built with `dnfw mods apply`. With arpplocks, the notes, the arp state and the applier's calls are the same as with arpplocks alone, on a reused mono voice too. With lfo4, LFO 4 aimed at a slid TUNE changes the frames by the slide's line alone, and by nothing once it arrives.
- Controls: 36 builds, each with one instruction of the chunk replaced by NOPs. Each fails its case.
- Branches: 210 of the chunk's 226 conditional branches ran both ways over the cases. Each way is counted apart. `panel_drive --count` counts the branch, its target, its next instruction and each instruction that leads to those two. A test before a loop is read from its register (`scripts/emu_pslide_branches.py`, `edges`).
- The 16 others are tests whose untaken way no run reaches. Five skip an event of a track number of 16 or more, which stock's events do not have. Two test event fields that no run sets: a sound for a whole load at + 64, and no sound at + 60. The way they lead to runs from another test. Two find a track's five places in use, and the trig's locks then change at once, as on stock. Two end searches that always find their step.
- One finds the queue of starts full. It holds one frame's notes, and stock starts 16 at most, one on each voice. One finds a queued slide that step evaluation dropped before the slide could start. Only the stopped sequencer's list, which no slide holds, can be evaluated again in that time.
- One skips an empty entry list in `owners_only` for a lockless chord that joins after STOP. The last two guard the first update of a lock trig or NEXT slide against a knob turn or lost ownership before that first frame.
- `scripts/emu_pslide_load.py` runs one normal 4-track pattern (`normal-4trk`, three tracks sliding up to six parameters at once) and the five stress patterns of issue #391 (SLD 16 on every trig). Each runs on the build and on the same image without pslide, for 8 s from PLAY, in `coupled-run` with its zero DSP (`--dsp zero`). The unit estimate is 72,727 instructions a frame (88,000 / 1.21, digikit's calibration against one unit).

| pattern | without pslide: median / longest / frames over | with pslide |
|---|---|---|
| normal-4trk | 49,611 / 59,617 / 0 | 49,804 / 59,714 / 0 |
| drum-full | 50,975 / 57,527 / 0 | 55,926 / 56,497 / 0 |
| mixed-drum-full (Waverider and lfo4 in both) | 53,993 / 62,493 / 0 | 59,582 / 62,057 / 0 |
| stagger-locks | 50,133 / 76,906 / 1 | 55,109 / 69,168 / 0 |
| dense-80 | 49,707 / 84,247 / 37 | 53,627 / 86,396 / 1 |
| chord-retrig | 50,646 / 64,286 / 0 | 55,199 / 60,557 / 0 |

- dense-80's 1 frame over the estimate is among the control's 37. Each note has its trig's lock list where the control's has it (`LISTED` or `h_fast_exit`). In mixed-drum-full, 4,783 frames run a slide's update and LFO 4's pass both.
- In normal-4trk, pslide adds 193 instructions to the median audio frame and 97 to the longest. Its longest update frame is 504 instructions (0.6% of a frame), and its pool peak is 3 of 96.
- In the five stress patterns, the longest frame routine without a start is 5,936 instructions (stagger-locks), 5,255 (drum-full), 5,245 (mixed-drum-full), 4,779 (dense-80) and 4,445 (chord-retrig). A frame's updates examine at most 256 values, the starts it finished first included at 16 each (drum-full and mixed-drum-full). The load check fails a frame above that.
- In drum-full, every lock slides, so the mod skips stock's applier and each note takes 2,711 fewer instructions than stock's (median). In dense-80, 1,024 of the 1,040 notes take the single-trip fast exit. So a start costs 128 fewer instructions than stock's (median), and 133 more at most. Only 16 notes exceed stock's, on the first pass before each voice keeps its track's sound. While slides run, a note outside them costs 56 to 59 more than stock's (stagger-locks, and mixed-drum-full's Waverider tracks). The pool's high-water mark is 48 of 96 (dense-80).
- With no slide running, the cost read from the code is 20 instructions for each note with a lock list. A note without a lock list, such as a key played live, costs 17. The cost is 10 for each trig with a lock list at step evaluation, 8 for each voice of a lock trig, and 17 for each audio frame.
- digikit's gate set: all 24 of 24 runs pass against the image without pslide (12 against stock, and 12 with Waverider and lfo4 against Waverider and lfo4). The median audio frame is 17 instructions longer in 23 runs and 10 shorter in `kb-chord16` with Waverider and lfo4. `kb-chord16`'s longest frame is 102 instructions longer against stock and 522 shorter with Waverider and lfo4, within the limit of 1,000.
- With the USB probe too (usbprobe, Waverider, pslide and lfo4, against `noslide-probe1_DN2_1.11.syx`), `kb-chord16` fails: its longest frame is 1,080 instructions longer, over the limit of 1,000. The scenario plays a chord of 13 notes live, with no SLD. Stock starts its notes over three or four frames, and the longest frame is the one with the most notes.
- On stock the chord plays 1, 4, 5 and 3 notes a frame, and the same with pslide. With Waverider and lfo4 it plays 3, 4, 5 and 1, and with pslide too 4, 4, 4 and 1. With the USB probe it plays 4, 4, 4 and 1, and with pslide too 5, 4 and 4. So each comparison turns on which image puts 5 notes in one frame: 522 shorter without the probe, and 1,080 longer with it.
- Every run watches the fault reporter (`0x4011ea6a`) and the DSP uploader's refusal (`0x400cf678`), and neither runs. The gate set's comparison fails a span with no passes, so the build runs each gate scenario once more to watch them.
- The image boots from reset in digikit's `boot_gate`, with the main UI at the same instruction as stock's. Integrity 22/22. The code has no scale-8 indexing (`scripts/check_coldfire.py`).
- OS 1.12 (`dnfw mods apply --mod pslide` on stock 1.12): it boots, and `scripts/emu_pslide.py` passes 90 cases against stock 1.12. The same 36 controls fail. Waverider has no 1.12 build, so its case does not run there. So 209 of the 226 branches ran both ways: the 16 above, and the test for a machine past the table, which only Waverider reaches. The load harness ran on 1.11 only.

**Load on the instrument** (w-winter's Digitone II in Overbridge mode, on external MIDI clock, 2026-12-02). `pslide-probe5_DN2_1.11.syx` is `pslide6`'s pslide with usbprobe, Waverider and lfo4 (`dnfw mods apply --mod usbprobe --mod waverider --mod pslide --mod lfo4 --probe-tag pslide-probe5` at commit `15c55d3b`, sha256 `d7a6a5d2c910e774f0cc3af277127a8be6c9d70ac223ee2d0bec6c4b4dba0e3d`). `noslide-probe1_DN2_1.11.syx` is the same without pslide (`--probe-tag noslide-probe1` at commit `b9035e2e`, sha256 `553d4c3c0ec5a66baf93b1d69c8e05691f357f669d0f6e2878277274e4ada257`). Both were read in the same session. The USB probe read the audio interrupt once a second, over about 28 seconds of each pattern. The patterns are the emulator's `dense-80` and `mixed-drum-full`, with SLD 16 on every trig.

| | dense-80 without pslide | dense-80 with pslide | mixed-drum-full without | mixed-drum-full with |
|---|---|---|---|---|
| median load of the audio interrupt | 48.4% | 57.1% | 50.1% | 59.2% |
| longest interrupt in each second (median) | 101.3% of a frame | 101.6% | 84.9% | 88.1% |
| longest interrupt | 103.5% | 102.7% | 86.4% | 90.3% |
| interrupts over the probe's threshold | 82 | 105 | 0 | 0 |

- Both builds kept 1,500 audio frames a second. w-winter heard the dense pattern play cleanly on `pslide6`.
- The longest interrupt in each second is the steadier figure. Four runs of the control from 2026-11-26 to 2026-12-02 read 100.8 to 101.3% of a frame on dense-80. Their counts over the threshold were 68 to 85. `pslide5`'s pslide read 107.3% on 2026-11-28, with 222 over the threshold.
- The threshold is 87,708 timer ticks, a frame on another unit. A frame of this unit is about 88,002 ticks. Stock's busiest steps in dense-80 already reach it, so a small cost moves many of them over.
- With SLD OFF on every trig of dense-80, the hooks alone gave a median load of 48.7%. The longest interrupt in each second read 102.5% (median), the longest 104.6%, and 116 interrupts went over the threshold.
- So the build read more with SLD OFF than with SLD on. In the emulator, a note of dense-80 with SLD on costs 128 instructions less than on stock (median). There pslide writes the slid values in place of stock's lock writes. With SLD OFF, a note costs 20 instructions more.

**Not run:**
- A preset lock of another filter type. Expected: it changes at once, because the test compares the machine and the filter type.
- Swing with NEXT. Expected: no change, because the length comes from the steps between the two trigs.
- Song mode. Expected: no change, because the slides follow the sequencer's clock.
- A trig with SLD pasted onto a MIDI track.
- A SYN lock on a Waverider track.
- A track in Euclidean mode. Stock gives the hook the generated step's source step. So NEXT is expected to look for the next trig among the stored steps, which Euclidean mode replaces with generated ones.

**Hardware test.** Flash `pslide6_DN2_1.11.syx`.

Setup, in an empty project with the sequencer stopped:
1. Press [RECORD] for GRID RECORDING mode. On track 1, press [TRIG 1] and [TRIG 9].
2. Press [TRIG PARAMETERS] to open TRIG PAGE 1. Hold [TRIG 1] and [TRIG 9], and turn LEN to 8 steps. Each note then lasts until the next one.
3. Press [FLTR]. Hold [TRIG 9] and turn FREQ (DATA ENTRY knob E) well down.
4. Press [TRIG PARAMETERS] twice to open TRIG PAGE 2. Hold [TRIG 9] and turn DATA ENTRY knob E until SLD shows 8.
5. Press [RECORD] to leave GRID RECORDING mode.

Make each change below in GRID RECORDING mode, and leave the mode before you listen.

- Pass:
  - TRIG PAGE 2 shows SLD under RTRG. With no [TRIG] key held, it shows OFF and knob E does nothing. With [TRIG 9] held, it shows 8, inverted as a locked value is.
  - Press [PLAY]. From step 9 the sound darkens slowly, and it is fully dark as step 1 plays. Stock darkens it at once. At step 1 it is bright again at once.
  - Set SLD 4 on [TRIG 1]. At step 1 the sound now brightens over 4 steps.
  - Set SLD NEXT on [TRIG 9] and OFF on [TRIG 1]. Step 9 is now dark at once. It brightens over 8 steps, and it is fully bright as step 1 plays.
  - Set SLD 8 on [TRIG 9] again. During the slide, turn FREQ on the FLTR page. The slide stops, and the sound follows the knob. It can jump at the first turn, as a lock does on stock.
  - Press [TRIG 9] + [RECORD] to copy the trig. Press [TRIG 13] + [STOP] to paste it. TRIG PAGE 2 shows SLD 8 on [TRIG 13].
  - Hold [TRIG 13] and press DATA ENTRY knob E. SLD shows OFF, and it is not inverted.
  - Hold [TRIG 13] and press [PLAY] to clear the trig's locks and settings. The trig stays. With [TRIG 13] held, SLD shows OFF.
  - Give all 16 tracks a trig on every step, with the FLTR page's first five knobs locked and SLD 16. To do this, set up one trig. Copy it to the other 15 steps. Copy the track to the other tracks with [FUNC] + [RECORD], [TRK] + [TRIG] and [FUNC] + [STOP].
  - Play for a minute. There is no stutter, late note or slow screen, and no error message shows.
  - While it plays, mute tracks 1 to 15 with [FUNC] + [TRIG 1] to [TRIG 15]. For half a minute, track 16 still glides to its locks. Unmute the tracks. They glide to their locks again.
  - Save the project, and turn the instrument off and on. SLD is still on the trigs.
  - Flash stock 1.11. Load the project. It plays, with each lock changing at once, and no error message shows. Save it as another project.
  - Flash `pslide6_DN2_1.11.syx` again. Load that project. SLD is still on the trigs.
- Fail: anything else. For example: an error message, a crash, a hung note, a click at the start of a slide, or a slide that does not arrive.

## Mod 10: `songguard` -- old projects open instead of halting

Not a feature: a guard on a **stock 1.11 bug**. The song `LOAD` (`0x400dea6a`)
trusts a stored song's row count and copies that many rows into a 99-row record.
The owner's `SKETCHPAD` stores 21,503, and opening it overwrote the project and
the RTOS state after it -- on stock, fxmod+lfo4 and lfowaves+moddest+midiarp
alike, measured in the emulator (`docs/old-project-load.md`).

It rewrites the same 54 bytes with the bound: 0..99 loads exactly as before, and
anything else loads as an empty song. One in-place edit at `0x400deac2`, no cave,
no hook, nothing appended, so it combines with every other mod in either order.

**Confirmed on the instrument, 2026-09-26:** with fxmod + lfo4 + songguard,
SKETCHPAD opens (owner).

    dnfw mods apply <image> --mod fxmod --mod lfo4 --mod songguard -o out.syx

**Browser:** not yet.

## Mod 12: `layermidi` -- track layering onto MIDI tracks

TRACK WILL TRIGGER can point an audio track at a MIDI track, and on stock 1.11
the MIDI track stays silent. Layering happens in the frame ISR, which copies the
note onto the destination as a synth note; a MIDI track has no voice to play it.
This mod sends those copies out on the MIDI track's channel: a note-on as each
layered note is voiced, a note-off as it is released.

Two hooks in the ISR and one platform `CODE` chunk at `0x467d8000` (324 B; until
2026-10-03 a cave at `0x402d0664`, shared with midiarp and usbprobe):

- `0x40026980`, the head of the per-note body: every note the ISR voices,
  chord notes included, passes once. A layered copy's note (record `+56` bit 17)
  on a MIDI track becomes a MIDI record on the batch the ISR hands the MIDI
  task, with the note, velocity and length from the ISR's own entry (`%a2`).
- `0x40026d32`, the head of the per-note release body: a layered copy's release
  becomes a MIDI record of kind 0. The MIDI task finds the note on whichever
  channel it is active, cancels its scheduled note-off and sends it.
- A record is taken from the MIDI pool only while two are free. The stock
  allocator (`0x4012a408`) pops without an empty check, and an empty pop
  corrupts low memory for good; a bench build that flooded the pool froze the
  instrument.

**Confirmed on the instrument, 2026-10-02** (`layer-midi6`, byte-identical to
`dnfw mods apply --mod layermidi`): sequenced notes, chords, retrigs and
probability; INF holds until the sequencer stops; live keys with no hanging
notes; two sources into one MIDI track, one source into several; mutes respected
on either end. Six bench builds got there -- `docs/flashing.md` has each, and
`docs/layer-midi.md` the reading of the ISR they rest on.

    dnfw mods apply <image> --mod layermidi -o out.syx

**On the platform, 2026-10-03** (`layer-midi7`): the same code, moved from the
cave to the chunk; the hooks are unchanged apart from their target, and the cave
stays stock. It now combines with usbprobe. Checked in the emulator (boot from
reset, the loader layout, the ISR's loops), and **passed on the instrument
2026-10-03**, flashed with bootscreen and usbprobe in one image. With the source
track's arp on, the MIDI track gets the original notes, not the arp's steps -- as
stock layering does between audio tracks.

**Not with `midiarp`.** The bytes no longer collide, but both turn layered copies
on MIDI tracks into MIDI. Since #179 midiarp plays a layered copy only when its own
track's arp is on and playing it, so the overlap is smaller; the pair is still
refused by hand (`matrix.REFUSED`, with its `matrix.NOTES` entry) until the
maintainer re-checks it.

**Evidence.** `test/test_layermidi_mod.py` (the shipped bytes, the hooks, the
guards, the refusals); `scripts/emu_layer_midi.py` runs the ISR's **own** note
and release loops in the emulator on records the firmware's own layering
routine made, and reproduces the bench's chord result for the build that failed
it; `scripts/js_layermidi_check.mjs` (browser == Python, byte for byte).

**Browser:** `site/layer-midi.html`.

## Mod 11: `oneshot` (withdrawn)

ONESHOT development continues locally, and its code has been removed from this repository (2026-09-29). The DT2 → DN2 port research it grew from stays in `docs/dt2-machine-port.md`.
