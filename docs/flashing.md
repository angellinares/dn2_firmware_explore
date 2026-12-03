# Flashing, and getting back

**Step 1 is done: the way back is proven.** The rest of the procedure was
written before it was needed, which is the point of it. Results are recorded
here as they happen, with dates.

## The order, and why it is this order

Each step fails differently from the one before it. Run them in order and a
failure tells you which part is wrong.

### 0. Back up the +Drive — before anything

Use DNX's `.dnx` backup. Firmware and user data are separate, and a firmware
flash should not touch projects — but "should not" is not a backup.

### 1. Prove the way back, with stock firmware — DONE 2026-09-08

**This gated every other hardware step, and it passed.** Stock
`Digitone_II_OS1.10E.syx` was sent to a Digitone II through the Early Start-up
Menu; the transfer reached 100%, the device rebooted, and it came up normally.

The route, as actually used:

1. Hold **`FUNC`** while powering the instrument on to reach the **Early
   Start-up Menu**, then press **`TRIG 4`** to select **OS UPGRADE**.
2. Connect the computer's MIDI **OUT** to the device's MIDI **IN** with a DIN
   cable. **USB MIDI does not work for this** — Elektron's own transfer tool
   says so, and the bootloader only listens on the DIN port.
3. Send the `.syx` with Elektron Transfer's **SysEx Transfer** window, which
   shows "Recovery mode" and a percentage.
4. The device shows `RECEIVING...` with a progress bar while it runs.

Interface used: a Focusrite USB MIDI interface.

**It is slow, and that is arithmetic rather than a fault.** MIDI DIN runs at
31,250 baud, ten bits to the byte, so 3,125 bytes per second. The 2,209,184-byte
image therefore cannot take less than **about 12 minutes**, and will take
somewhat longer. That figure is derived, not measured — the actual duration was
not timed. Do not interrupt it.

**Why this matters more than it looks.** This route lives in the bootloader,
not in MAIN OS, so it still works when a MAIN OS we built does not. It is the
reason anything modified can be flashed at all.

### 2. Gate D — a rebuild that changes nothing

```
dnfw build 00_Resources/00_Firmware/Digitone_II_OS1.10E_dist.zip -o gate-d.syx
```

Byte-identical to stock, so this proves nothing on its own. Instead extract and
rebuild MAIN OS so the compressed bytes differ while the code does not:

```
dnfw extract <image> --section 3 -o out/
dnfw build <image> -s 3=out/section_3_MAIN_OS.aplib.bin -o gate-d.syx
```

Same code, different stream, valid checksums, valid HMAC. **If it boots, the
repack-and-sign pipeline is accepted by the device.** If it does not, the fault
is in packing or signing — nothing else changed.

### 3. Gate E — a patch you can see

```
dnfw patch apply 00_Resources/00_Firmware/Digitone_II_OS1.10E_dist.zip -o gate-e.syx
```

Renames `SETTINGS > PERSONALIZE` to `DNFW ALIVE!`. Flash it, open SETTINGS,
photograph the screen.

That closes Phase 1: unpack, modify, repack, re-sign, flash, observe, as a loop
that can be run again.

**Both passed, through the normal update path** — Transfer's drop over USB to
a running instrument, not the Early Start-up Menu. Gate D booted and behaved as
stock; Gate E booted and `SETTINGS` shows `DNFW ALIVE!`. Phase 1 is closed.

## Two routes, and they are not equally forgiving

| | Normal update | Recovery |
|---|---|---|
| how | Transfer, drag the `.syx` onto a running device over USB | Early Start-up Menu, `TRIG 4`, DIN MIDI |
| who receives | the running MAIN OS | the **bootstrap** — section 2 of the last OS flashed |
| works when MAIN OS is broken | no | **yes — the only route that does** |
| accepted Gates D and E | **yes** | **no — stalls at ~80%** |

The recovery route is the one that matters if a build ever fails to boot, so an
image that only the normal route accepts is not safe to experiment with.

## The recovery stall was the MIDI link, not the image — 2026-09-11

Reported and diagnosed the same day. Gates D and E through the Early Start-up
Menu stalled: Transfer reported 100% sent, the device's `RECEIVING...` bar stuck
at about 80% with no error text. **Then stock 1.10E, re-sent through the same
route, stalled too** — the image that flashed cleanly on 2026-09-08. That is the
result that settles it: the fault is the transfer, not anything we built.

The bootstrap disassembly says why a bad link looks exactly like this
(`docs/bootstrap.md`). Reception has **no error recovery**: a data packet whose
sequence number is unexpected, or whose checksum fails, sets the receive state
to 0 and the bar simply freezes — no error screen, no retransmit, one-way over
DIN MIDI at 31,250 baud. A single corrupted packet anywhere in ~1.7 MB stops the
bar where it happened to be. And the bytes reception checks are sequence
counters and per-packet checksums, which are **content-independent** — Gate A
shows our transport is byte-for-byte stock's — so nothing there can tell our
image from stock. Stock stalling proves the mechanism is the link.

**What to do about it — and what it turned out to be.** Treat recovery as needing
a clean MIDI path: prove the link with **stock** first, and only once stock
completes is a modified image worth sending. On 2026-09-11 the specific cause was
found — the sends were going through a **Focusrite Scarlett 4i4**'s MIDI, and the
interface was going idle part-way through the twelve-minute transfer, dropping
packets (which is why it stalled at a different percentage each time). Stock 1.11
then flashed through recovery cleanly over a fixed link and the device booted it.
For a long recovery transfer, prefer a dedicated class-compliant USB-MIDI cable,
or stop the interface idling (Windows USB selective suspend off, the device's
power-management off). Until the link is proven, do not flash anything through
recovery that the device cannot already boot without.

**The padding and window fixes still matter, for a different reason.** They are
not about recovery *completing* — Phase 2 of the flash copies the container to
flash verbatim and never decompresses (`docs/bootstrap.md`). They are about the
next **boot**, when the freshly written OS is decompressed from flash. An
unpadded or over-reaching section could fail there. So `gate-d2`
(`0x716ce858`) remains the image to flash, once the link is proven — the fix is
correct, it was simply aimed at the wrong stage of the story at first.

## Standing rules

- **Verify before sending.** `dnfw inspect` on the file you are about to flash.
  `build` and `patch apply` already refuse to write anything that does not
  verify, but the file that reaches the instrument is the one to check.
- **One change at a time.** Gate D and Gate E are separate flashes on purpose.
- **Keep stock to hand.** The unmodified `.syx` is the recovery image; it stays
  in `00_Resources/00_Firmware/` and is never overwritten by a build output.
- **Do not patch the key material.** See `docs/ele3-format.md` §5.

## Record

| Date | Step | Result |
|---|---|---|
| 2026-09-08 | Recovery path, stock 1.10E via Early Start-up Menu | **Pass.** Transfer reached 100%, device rebooted, came up normally. |
| 2026-09-11 (reported) | Gate D — recompressed, unchanged, **normal update** | **Pass.** Boots, behaves as stock. |
| 2026-09-11 (reported) | Gate E — the PERSONALIZE patch, **normal update** | **Pass.** `SETTINGS` shows `DNFW ALIVE!`. |
| 2026-09-11 (reported) | Gates D and E through the **recovery** route | **Stall.** Transfer 100%, device bar ~80%, no error text. See above. |
| 2026-09-11 | **Stock 1.10E** re-sent through the **recovery** route | **Stall too**, ~80%. First sign the stall is the link, not the image. |
| 2026-09-11 | Recovery sends over a **Scarlett 4i4** MIDI interface | **Stall, varying %** (30/70/80). The interface was going idle mid-transfer, dropping packets. |
| 2026-09-11 | **Stock 1.11** through recovery over a **fixed link** | **Pass.** Reached 100%, rebooted, device boots 1.11. Recovery is sound; the culprit was the interface. |
| 2026-09-12 | **Mod-mask test** (`modmask-test_DN2_1.11.syx`) — two 4-byte writes opening Portamento Time and the AMP envelope Delay Time to modulation | **Pass, and the hypothesis confirmed.** `PORT Portamento Time` appears in MOD1's destination list **and is actually modulated**. First functional firmware modification. See `docs/modulation-mask.md`. |

This is the project's **first functional firmware modification** — Gate E changed
a string, this changed what the instrument can do.
| 2026-09-12 | **Expanded mod-destination test** (`moddest-expand_DN2_1.11.syx`) — 32 mask flips in three groups | **Pass, prediction confirmed.** All 13 Group A (per-voice) parameters appear as destinations; **none** of Group B (Chorus) or C (Master). The enumeration, not the mask, is the gate for global parameters. |
| 2026-09-12 | **LFO4 probe** (`lfo4-probe_DN2_1.11.syx`) — LFO3 re-pointed from engine lane 3 to the reserved lane 4 (engine indices 4, 8, 12, 16, 20, 24, 28, 32) | **RESULT WITHDRAWN 2026-09-12.** LFO3 still modulated, but the indices are **storage offsets**, not engine addressing, so a consistent forward/inverse round-trip predicts exactly this. The test could not distinguish it from an engine result. See `docs/engine-index-map.md` §15. |
| 2026-09-12 | **Coexistence probe** (`lfo4-probe-lfo2_DN2_1.11.syx`) — LFO2 re-pointed to the reserved lane, LFO1 and LFO3 left on lanes 1 and 3 | **RESULT WITHDRAWN 2026-09-12.** Same flaw as the probe above — only the storage round-trip was exercised. See `docs/engine-index-map.md` §15. |
| 2026-09-13 | **LFO4 shadow / canary / cave proof / inline proof** — four builds | **No observable change in any of them.** Each was investigated as a separate failure. All four shared one untested assumption: that the flashed image was running. |
| 2026-09-13 | **Flash control** (`flash-control_DN2_1.11.syx`) — the Gate E string `PERSONALIZE` → `DNFW ALIVE!` **plus** the inline getter edit, in one image | **Split result, and it settles two things.** `DNFW ALIVE!` **appears** → flashing works and our images run. `AMP VOL` still reads **110** → `parameter_value_getter` (`0x4006408a`) is **not the display path**, so `docs/version-anchors.md` is wrong about it. |
| 2026-09-13 | **Cave boot proof** (`cave-boot-proof_DN2_1.11.syx`) — a cave at `0x4028ea02` hooked into the boot path, overwriting the SETTINGS string in RAM | **Pass. CAVES EXECUTE.** `CAVE RAN!!!` shown, while the image itself still contains `PERSONALIZE` — so only the cave can have written it. **The project's first working code injection.** The cave mechanism, the assembler, the `jmp`+return hook form and the constants region are all sound. |
| 2026-09-12 | ~~**LFO4 shadow** (`lfo4-shadow_DN2_1.11.syx`)~~ | **[STALE ROW — WITHDRAWN, see `docs/engine-index-map.md` §15.]** It read *"Pass — our own code drives the engine's fourth LFO"*. §15 records the opposite: this build's results were **silent**, and that silence is what forced the check that overturned §§11 and 14. The row was never struck when the retraction landed. |
| 2026-09-12 | ~~**Coexistence probe** (`lfo4-probe-lfo2_DN2_1.11.syx`)~~ | **[STALE DUPLICATE — WITHDRAWN, see `docs/engine-index-map.md` §15.]** It read *"Pass. The engine side is now closed … four LFOs can run at once"* and cited §14, which is itself withdrawn. **The same build already appears above, correctly marked `RESULT WITHDRAWN`.** Both probes changed the forward *and* inverse maps together, so a consistent storage round-trip predicts the same positive with only three generators running — they never discriminated. |

> **Why these two rows are kept rather than deleted.** They contradicted the
> rows above them for three days, and on 2026-09-15 a reader (this project's
> own assistant) took the later position in the table for the newer result and
> reported to the owner that LFO4's engine side was **closed**. It is not; it is
> **unknown**. A log that states both verdicts for the same build is worse than
> one that states neither, and position in a table is not evidence of recency.
> `docs/engine-index-map.md` is authoritative for what the probes established.

| 2026-09-14 | **Transient markers** (`scripts/make_marker_transients.py`, base **1.11**) — five of the 34 FM drum transient entries in section 7 replaced with synthetic markers: entry 0 a 220 Hz square, 8 an 880 Hz tone, 16 a 3520 Hz tone, 25 flat noise, 33 silence | **Pass. Every marker played back from `TRAN`.** First change to the **SHARC** image rather than the ColdFire one, and the project's first user-facing mod. See `docs/pcm-hunt.md` §16. |

**This row was missing until 2026-09-14.** Every other hardware result was
logged here the day it happened; this one was written up in `docs/pcm-hunt.md`
and `docs/mods.md` and never reached the log, so for a day this file said the
last thing flashed was the cave boot proof. It surfaced when the `DNX` session
asked which image was on the instrument and the answer had to come from a
script's default argument instead of from here.

**What is on the DN2 right now is not recorded anywhere**, and cannot be — this
log records what was *sent*, not what is *resident*, and nothing writes a row
when the owner reflashes stock. Treat the last row as the last known flash, not
as the current state. The instrument answers the question directly: sweep `TRAN`
on an FM drum track, and a 3520 Hz beep or a silent slot means a marker build is
still on.

| 2026-09-15 | **Page renumber probe** (`page-renumber-test_DN2_1.11.syx`, base **1.11**) — the 22 parameter records on page `0x1d` (ten unlabelled TRIG, four `Retrig`, eight `Euclidean`) moved to page `0x1f`. **22 bytes, all `0x1d`→`0x1f`, no code edited** | **Fail, and a clean, informative one.** It boots and the pages still *draw*, but every moved parameter reads **zero** rather than its record default, and **no edit reaches the sequencer** — recorded trigs are unaffected by anything on the TRIG pages. `NOTE` shows C0, `PROB` 0%, `LFO.T`/`FLT.T` off, `VFAD` −64 (its minimum), `RATE` blank; `RATE` displays a value once set but still does nothing. Untouched parameters on other pages (`PTIM` 40, `PORT` off) read their normal defaults, so the damage is exactly the 22 moved records. **The negative the renumbering plan rested on is refuted: the page id *is* named elsewhere** — see `docs/lfo4-feasibility.md`, "What the flash answered". |

| 2026-09-15 | **Page renumber probe v2** (`page-renumber-test2_DN2_1.11.syx`, base **1.11**) — v1's 22 records plus **one code byte**: `moveq #29` → `moveq #31` at `0x400dc71e`, `param_set_tables_build`'s exact-match routing arm | **Fail, and indistinguishable from v1.** Same wrong values, same dead edits. The routing byte changed nothing observable, which is itself the finding: **populating the `ParameterSet` table is not the binding that matters.** The owner also noticed what v1 had hidden — p-locking `PROB` produces **modulation unrelated to probability**. The owner adds that **any parameter move clears it**, which places the write in the runtime mirror only — `0x400daf44` restores marked parameters from their base values. `VEL` *reads* 112 (LFO1 `SPD`'s default); `PROB` *modulates* (LFO2 `DEST`). The moved records are reading and writing the **sound** value array at index `record+0x04`. |

| 2026-09-16 | **Page classifier probe v3** (`page-classifier-test3_DN2_1.11.syx`, base **1.11**) — v1's 22 records plus **three** code bytes, all `moveq #29` → `moveq #31`: `0x400dc71e` (`param_set_tables_build` routing, v2 had this), **`0x400dbfa0` (`TrigParameterSet`'s ownership predicate, vtable slot `+0x54`)** and **`0x4003774e`** (a page-`0x1d` special case guarding parameter ids 310/311) | **PASS — all six observations.** Owner, flashed same day: *"all works as expected in the new firmware"*. It boots; `[TRIG]` draws real defaults; trig parameters p-lock; `Retrig` works; `Euclidean` works; **and nothing on the TRIG page moves an LFO** — the v2 symptom is gone. **The page-renumbering route is proven end to end and page `0x1d` is free for LFO4.** What v1 and v2 were missing was the *classifier*, not the builder. See `docs/lfo4-build-plan.md` §5b–§5c. |

**Why v3 worked where v2 did not, in one line:** parameter ownership is decided
by a **virtual predicate at vtable slot `+0x54`**, not by the boot-time table, and
no scan for a switch on a page id can find it. The two bytes v2 lacked were found
by scanning for comparisons against 29 **anchored on the 49 sites that load the
parameter table** rather than on the constant itself — three hits, all real,
against hundreds of noise hits the naive scan returns.

| 2026-09-16 | **LFO4 navigation test v4** (`lfo4-nav-test4_DN2_1.11.syx`, base **1.11**) — the `LfoPageView` id vector relocated to `0x402cf52c` as `{4,5,6,6}`, its length `moveq #3`→`#4` at `0x40061558`, the pointer at `0x40061564`, and the LFO-index clamp `moveq #2`→`#3` at `0x4010dbc6`. **16 data bytes, one pointer, two immediates** | **PASS on all five observations, with one cosmetic defect.** Owner: *"each LFO does what it needs to do and LFO page 4 clones the values of Page 3."* It boots; `[MOD]` cycles **four** pages; page four shows LFO3's nine columns; **editing page four moves LFO3** — the positive control; LFO1–3 unaffected. **Defect: the LFO waveform graph is blank on page four.** So `[MOD]` navigation is solved — the view will serve a fourth page and its value path works — and the remaining gap is the waveform renderer, localised below. |

**The blank graph, and why it is a good failure.** The wave display is fetched
through `sp@(disp, lfo_index:l:4)` at `0x4010d984` and `0x4010d9a2` — a
**three-element array indexed by the LFO index**. With index 3 it reads past the
array, so the graph draws nothing. Nothing else on the page depends on it, which
is why every other observation passed.

It is also the cheapest possible confirmation that `docs/lfo4-build-plan.md`
§5e was right to list the ten `+0x90` sites as unread: this is one of them, and
it is the kind of consumer no bound-scan would have found, because there is no
bound — just an array that happens to be three long.

| 2026-09-16 | **Stock 1.11 reflashed by the owner** | Between the v5 flash and DNX's arp capture, the owner returned the instrument to **unmodified 1.11** so the capture would be stock evidence. **The DN2 is on stock as of this row.** |
| 2026-09-17 | **The bang intro** (`intro-bang_DN2_1.11.syx`, base **1.11**) — MAIN OS **grown by 2,056 bytes** appended past its last byte; the startup calls at `0x4000053e` hooked to copy that data above BSS before the clear; the intro copy routine at `0x400d3886` hooked to write one of two full 128×64 images over the intro's source bitmap each frame, chosen by the intro's frame counter | **PASS.** Owner: *"the device boots up perfectly and shows the animation"*. **This is the first hardware proof that Elektron's bootloader accepts a MAIN OS section larger than stock, and that appended bytes reach run time** — the route §1 and §6 of `docs/ideas-backlog.md` were blocked on, and the one every data-carrying mod now uses. Observed on hardware and not seen under emulation: **the stock static logo with the firmware versions is shown first**, and the animation follows. That first screen is drawn by something the emulator snapshots start after, and is not yet located. |
| 2026-09-17 | **A fourth LFO, engine only** (`lfo4-tick6a_DN2_1.11.syx`, base **1.11**) — both LFO evaluators (`0x40137726`, `0x401373dc`) told to run four LFOs; the three per-track state arrays relocated and grown from 1,920 to 2,560 bytes; LFO4's eight parameters hard-coded in the image (`DEST` Filter BASE, `DEP` `0x7ffe`, free-running). 26 asserted edits, seven stubs | **PASS (owner's report).** Owner: *"`lfo4-tick6a_DN2_1.11.syx` -> works."* **The first hardware answer to the project's engine question: told to run four LFOs, the firmware generates and applies the fourth** — the stride arithmetic, relocated state and fourth-slot parameter read all hold on the instrument, not only in disassembly. The report is one word, so what it does not yet cover is recorded rather than assumed: **confirmed by the owner on follow-up:** LFO1–3 unaffected (each checked independently) and the sweep present **on every track**. **DNX read the saved sound: PASS** — lane 4 (offsets 36…92) all `00 00`; `4c 00` (the hard-coded DEST) appears nowhere in the 359-byte object; LFO1–3 inside corpus ranges. One coincidence noted: LFO3 `DEP` = `7ffe`, equal to the hard-coded LFO4 depth, but LFO3's other seven fields differ from LFO4's, so it reads as a user setting, not a leak — **owner confirmed: LFO1–3 were set by hand and LFO3 depth was at maximum**. ~~Pending: the DNX check~~ that a saved sound still reads `00 00` in lane 4 of bytes 36–93 (this build saves nothing of LFO4, so a non-zero lane would be a stray write). The saved sound is `dn_sysex/00_Examples/02_DN2/LFO4_TICK.dn2pst`, sent to DNX to read. **The DN2 then moved to `arp-on-midi`** (next row when reported). |
| 2026-09-17 | **Arpeggiator on MIDI tracks, v1** (`arp-on-midi_DN2_1.11.syx`, base **1.11**) — one byte, `beq.s`→`bra.s` at `0x4005f9da` | **FAIL.** Owner: *"arpegiator menu doesn't open on the midi track with the firmware"*. Boots; nothing else reported broken. Cause, read afterwards: the edited branch tests the key event's **FUNC** bit, and a MIDI-mask test (`0x40031274`, kit `+10,260`) exits before it for MIDI tracks. Expected side effect not observed because not tried: [FUNC]+[ARP] on an audio track opens the menu instead of toggling. v2 `arp-on-midi2` removes the mask test instead; `docs/ideas-backlog.md` §10. |
| 2026-09-17 | **Three LFO waveforms, v1** (`lfo-waveshapes_DN2_1.11.syx`, base **1.11**) — `STP`/`PLS`/`NOI` generators, relocated 10-entry waveform tables, WAVE maximum 6→9 | **FAIL.** Owner: three new positions after `RND`, **named `ERR`**; they sound like `RND`; no audible noise on the last; the `[MOD]` glyph shows `RND`. The wrap-around count confirmed three positions exist. Cause, read afterwards: both evaluators clamp WAVE to 6 (`0x40137880`, `0x401374a8`), so the generators never ran; the value formatter `0x400e34ac` has its own `> 6 → ERR` bound and name table. Boots and runs otherwise. v2 `lfo-waveshapes2`; `docs/ideas-backlog.md` §8. |
| 2026-09-17 | **Arpeggiator on MIDI tracks, v2** (`arp-on-midi2_DN2_1.11.syx`, base **1.11**) — the MIDI-mask `bne.w` at `0x4005f9c2` → `nop; nop` | **PARTIAL.** Owner: *"The menu opens! yeha!"* — **the UI gate is confirmed**. But turning a knob on that menu **drops back to the TRIG page and edits the matching trig parameter** — the knob path has its own MIDI routing. Owner's workaround: build an arp on a synth track and **copy it onto the MIDI track** — *"all the parameters are now there"*, so a MIDI track's preset stores and displays arp settings. **Notes do not arpeggiate.** DNX monitored USB MIDI out for 84 s with the pattern running: 22 note-ons, all **note 60 vel 100 on ch 1, every 4000 ms ±1**, each held until the next; no other channels, CCs or clock. The trig plays as written; the arp contributes nothing. **DNX read the saved project `TEST_MIDI_ARP` (+Drive slot 21), pattern A2:** the kit mask marks T16 as the only MIDI track, and T16's **sound slot** holds the copied arp byte for byte (bytes 324–353 identical to the source T3: MODE UP, SPD 14, RNG 1, N.LEN 14, LEN 16, all steps on, offsets −6..+6). But the track's separate **268-byte MIDI record** (kit +5964) carries no arp. The copy persists, in the sound slot, whose machine byte reads **MIDI (4)** (DNX corrected its first reading of it as a parked FM TONE sound). |
| 2026-09-17 | **Three LFO waveforms, v2** (`lfo-waveshapes2_DN2_1.11.syx`, base **1.11**) — v1 plus the four WAVE clamp immediates 6→9 in both evaluators, and both waveform value formatters (`0x400e34ac`, `0x4000766c`) replaced by a 10-name stub | **PASS.** Owner: *"All waves behave as they should!!!!!"* — STEP, PULS and NOIS named and working, SPH shaping each. **The first new LFO waveforms on the instrument.** Remaining cosmetic gap, as predicted: the `[MOD]` page glyph still draws RND for them. **Follow-up from the owner: *"SPD and MULT doesn't affect the noise at all."*** Cause: NOI's sample-and-hold kept **one** "last step" word shared by every LFO of every track, so 48 interleaved callers replaced it on almost every call — frame-rate noise regardless of rate. Fixed in `lfo-waveshapes3` (stateless). |
| 2026-09-17 | **Table-driven LFO waveform** (`lfo-wavetable2_DN2_1.11.syx`, base **1.11**) — a 256-word trapezoid `TRP` as waveform 7, `SPH` = repeats per cycle; the v2 clamp and formatter fixes shared with `lfo-waveshapes2` | **PASS.** Owner: *"works perfectly :)"*. The data-driven waveform route works on the instrument, so any 256-word shape the bench exports can ship this way. |
| 2026-09-17 | **Boot screen via the mod pipeline** (`bootscreen-bang_DN2_1.11.syx`, base **1.11**) — the bang, built by `dnfw mods apply --mod bootscreen` (`src/dnfw/mods/bootscreen.py`) instead of a one-off script | **PASS.** Owner: *"works"*. The code path the website's boot-screen page will use is proven on the instrument. |
| 2026-09-18 | **Boot screen, ASCII glitch** (`bootscreen-ascii_DN2_1.11.syx`, base **1.11**) — `dnfw mods apply --mod bootscreen --boot-animation ascii`: 112 pre-rendered frames in an `ANIM` chunk (115 KB appended), played over the intro | **PASS.** Owner: *"boot is ok, no issues, indeed more fluent than the GIF"*; *"eveything was correct"* — upright, so the emulator's finding that the plain blit flips the source vertically holds on hardware. Boot not slowed by the larger copy. |
| 2026-09-18 | **Boot screen, spin (1966)** (`bootscreen-spin_DN2_1.11.syx`, base **1.11**) — `--boot-animation spin`: 168 frames (172 KB appended) through the same `ANIM` path | **PASS.** Same report, both builds flashed. |
| 2026-09-17 | **Static burst intro** (`intro-burst_DN2_1.11.syx`, base **1.11**) — a white burst with the logo knocked out, written over the intro source bitmap every frame from an appended mask/value table | **UNCLEAR — no explosion seen.** Owner: *"cannot see any explosion on this one..."*. Under the emulator the same build holds still for frames ~12–73 and is scattered by the tunnel from ~87 (`docs/img/intro-burst-film.png`). Follow-up, owner: *"the animation looks like an angled screen cutting off the logo with the bang"* — so the burst **does** show and the intro's **closing angled sweep** cuts it off; the scatter phase between them was not perceived. Emulator frames +24M–+56M show that scatter, +60M the angled sweep; on the instrument the scatter is either too brief to read or the white burst's fragments read as noise. **Boots and works; the explosion is the unclear part.** Superseded by `intro-bang` (passed), which uses the same hooks with whole images. |
| 2026-09-17 | **NOIS loop length, v5** (`lfo-waveshapes5_DN2_1.11.syx`, base **1.11**) — per-LFO cycle counter; SPH = `colour.loop`, the display through the `Start Phase` records' formatter reading WAVE via an active-track byte and the engine mirror | **PARTIAL.** Owner: SPH still shows a plain 0–127 number, so the colour and loop cannot be dialled by eye; *"the sound changes with it and is nice but I cannot assert"*; glyph still RND. Cause: the formatter found WAVE through the active-track byte `0x42431a6c`, read under the emulator — but that byte lives in a struct reached through a heap pointer (`ProjectSettings`+16), so its address is not fixed on the instrument; the check failed and fell through to the stock number. v6 asks the ParameterSet for WAVE instead. |
| 2026-09-17 | **NOIS loop length, v6** (`lfo-waveshapes6_DN2_1.11.syx`, base **1.11**) — v5 with the SPH display moved to a wrapper of the sound ParameterSet's format method (vtable `0x401db7fc` slot 92), asking the object for WAVE | **PASS.** Owner: *"it works!"* SPH shows `colour.loop` on NOIS and the loop length controls repetition. The current LFO waveshapes build. Remaining: MOD-page glyph still RND. |
| 2026-09-17 | **Glyphs and labels, v8** (`lfo-waveshapes8_DN2_1.11.syx`, `lfo-wavetable4_DN2_1.11.syx`, base **1.11**) — MOD-page glyph rendered from each new generator at draw time; SPH renamed STPS/WDTH/TYPE/RPTS via `getShortName` | **PASS**, one defect. Owner: *"the new waves glyphs work great"*. Defect: **the NOIS glyph changes on unrelated button presses** — every redraw re-renders it. Cause: the renderer calls NOI with reserved key 1023, whose cycle counter advances once per redraw (each render sweeps a whole cycle, so the next one sees a wrap), so the picture shows the next cycle each time. Fix in v9: clear key 1023's state before rendering. **Second report, MIDI tracks:** *"all shapes are usable in the MIDI LFOs tracks but the SPH number doesn't change as required and the name of that knob function also doesn't change"*. SPH number: the MIDI LFO page formats through `MidiParameterSet` (vtable `0x401db994`), whose slot 92 was not wrapped — fixed in v10. Label: under the emulator (track forced MIDI by patching the UI mask test `0x40031274`), v9's `getShortName` hook **does** show `TYPE` on the MIDI LFO page with NOIS poked in, so where the label stayed stock on the instrument is not yet reproduced. |
| 2026-09-17 | **Three wavetables** (`lfo-wavetables_DN2_1.11.syx`, base **1.11**) — WTB1 basic shapes, WTB2 harmonic sweep, WTB3 vowels; 7 frames × 32 bytes each, bilinear interpolation, SPH = position (`POS`) | **PASS.** Owner: *"the wavetable works perfectly."* |
| 2026-09-17 | **Every new LFO waveform combined** (`lfo-waves_DN2_1.11.syx`, base **1.11**) — 46-byte boot copy stub in a cave; all code and tables in a 2,672-byte blob appended to MAIN OS and copied to `0x46780000` at startup | **PASS.** Owner: *"It boots. And works. all 3 points."* — boot, all seven waves on audio and MIDI tracks with glyphs and renamed knobs, stable NOIS glyph. **First hardware proof that code (not just data) runs from the appended area copied to RAM.** Observation: TRAP's glyph barely changes from SLOP 0 to ~94 — the gain law `1 + (127−SPH)/4` keeps the edges under two pixels of the 28-pixel tile for most of the range. |
| 2026-10-01 | **Layering onto a MIDI track, stock** (stock 1.11) — T1 (audio) TRACK WILL TRIGGER a MIDI track | **No MIDI out.** The baseline `layermidi` exists for (`docs/layer-midi.md`). |
| 2026-10-01 | **`midiarp` as is** (`midiarp_DN2_1.11.syx`, base **1.11**), tried for layering | Arp on MIDI tracks as expected. Layered onto a MIDI track: **random notes and lengths** from the sequencer; live keys play, note-off seconds late. midiarp's voice-trigger hook catches layered copies and reads the record's inline note fields, which a sequencer trig never fills. |
| 2026-10-02 | **`layer-midi1`** (base **1.11**) — midiarp's hook alone, the note read from the ISR's entry `%a2`, gated on +56 bit 17 and not bit 20 | Sequenced single notes right; mutes right; live keys right. **Chords send their lowest note only.** Overbridge refused it until the host was rebooted, then worked with stock and mods alike. |
| 2026-10-02 | **`layer-midi2`** — the bit-20 gate removed | **Hanging live notes, no sequenced MIDI, then the instrument froze** after a few minutes. Voiced records return to the voice trigger; each sent a note, the 64-record MIDI pool emptied, and the stock allocator (`0x4012a408`) pops an empty pool without a check -- corrupting low memory. Recovered by power cycle. |
| 2026-10-02 | **`layer-midi4`** — a per-track last-entry filter, and a pool guard | **Still the lowest chord note only.** The voice trigger is called once per record; a chord's notes are voiced in the loop after it (`0x4002695a..0x40026cd2`). The emulator harness was then rewritten to run that loop, and reproduces this result. |
| 2026-10-02 | **`layer-midi5`** — the hook moved into the per-note loop (`0x40026980`) | **Sequence and chords right.** Live keys hang (no note-off). MIDI ~8 ms ahead of the recorded audio -- the audio path's latency. |
| 2026-10-02 | **`layer-midi6`** = `dnfw mods apply --mod layermidi` (byte-identical) — plus a release hook (`0x40026d32`) sending note-off | **PASS.** Owner: *"all good, live plays no hanging notes, seq plays with retrigs and probability, inf note holds until sequencer stop"*; two audio sources into one MIDI track combine, one source into several MIDI tracks works; latency acceptable with the synth routed back into the DN2's audio in. |
| 2026-10-02 | **`bootscreen` + `layermidi`** (`dnfw mods apply --mod bootscreen --mod layermidi --boot-image <owner's mark> --boot-animation tunnel`, one static image, base **1.11**) — the first pair flashed together | **PASS.** Owner: *"ok, works great"* -- the intro shows the mark, layering still plays over MIDI. Boot check from reset passed beforehand, and also for the ascii and spin animations with layermidi. **The tunnel shows its mark upside down** unless the image is stored flipped: filmed under the emulator with the mark as drawn (upside down) and flipped (upright); the flipped one is what was flashed. |
| 2026-10-03 | **`layer-midi7` + `bootscreen` + `usbprobe`** (`dnfw mods apply --mod layermidi --mod bootscreen --mod usbprobe --boot-image <owner's mark> --boot-animation tunnel`, base **1.11**) — layermidi on the mod platform, a `CODE` chunk at `0x467d8000`; the mark stored as drawn, since #177 | **PASS.** Owner: *"the combined build working great, tested on HW"*. Beforehand: integrity 21/21, boot from reset ("booted and drew its UI"), `emu_platform_check.py` 4 of 4 ranges, `emu_layer_midi.py` all checks. |
| 2026-10-04 | **`reload-confirm2`** = `dnfw mods apply --mod reloadconfirm` (byte-identical MAIN OS) | **Pass.** RELOAD CONFIRM is the last PERSONALIZE item, unticked. Unticked, FUNC + NO reloads at once; ticked, the prompt appears, NO keeps the edits, YES reverts them; still ticked after a power cycle without saving. |
| 2026-10-12 | **`arpscale_DN2_1.11.syx`** = `dnfw mods apply --mod arpscale` (sha256 `cf30208a…bbd30`, base **1.11**), on w-winter's Digitone II, not the repository owner's (updated from 1.10B to stock 1.11 through the Early Start-up Menu over an iConnectivity mio the same day) | **External report. Works for trigs; live notes do not move in scale.** Reported working, then: on the KEYBOARD page, held notes keep stock's semitone offsets, and only recorded trigs move by degrees. A live note's voice record has no playback copy, so the code took stock's path; `arpscale2_DN2_1.11.syx` fixes it (`docs/mods.md`, `arpscale`). The written test's checks were not reported one by one. |
| 2026-10-12 | **`arpscale-degreetranspose_DN2_1.11.syx`** = `dnfw mods apply --mod arpscale --mod degreetranspose` (sha256 `18b33dc9…7ea215`, base **1.11**), on w-winter's Digitone II | **External report. Works.** Reported working for arpscale's notes held live on the KEYBOARD page and for degreetranspose's keys, in a first version of degreetranspose that showed each change as a popup and also had a pattern amount ([KEYBOARD] + [PTN] + [+]/[−]), since removed. Two requests followed: show the amounts where stock shows its transposes, and apply a change when the keys are released, as stock does. |
| 2026-10-12 | **`arpscale-degreetranspose2_DN2_1.11.syx`** = `dnfw mods apply --mod arpscale --mod degreetranspose` (sha256 `504dfc5a…82be1a97`, base **1.11**), on w-winter's Digitone II | **External report. Works.** Reported working for degreetranspose (still with the pattern amount), including the change applied on release and the alternating display. One request followed: [KEYBOARD] + [TRK] + [+]/[−] for the track, as stock's [TRK] + [+]/[−] works like [FUNC] + [+]/[−]. |
| 2026-10-12 | **`arpscale-degreetranspose3_DN2_1.11.syx`** = `dnfw mods apply --mod arpscale --mod degreetranspose` (sha256 `86e603cd…adc2c56`, base **1.11**), on w-winter's Digitone II | **External report. Works.** Reported working for [KEYBOARD] + [TRK] + [+]/[−]. |
| 2026-10-13 | **`arpscale-degreetranspose5_DN2_1.11.syx`** = `dnfw mods apply --mod arpscale --mod degreetranspose` (sha256 `59a557c9…3de7d`, base **1.11**), on w-winter's Digitone II | **External report. Works.** Reported working for arpscale with the arp's RANGE above 0, and for degreetranspose (still with the pattern amount) with pattern chains, tracks and patterns copied and pasted, and the amounts kept in each pattern; a note playing from the sequencer or held on a trig key keeps its pitch while the degrees change, and the next note takes the new amount. |
| 2026-10-13 | **`arpscale-degreetranspose6_DN2_1.11.syx`** = `dnfw mods apply --mod arpscale --mod degreetranspose` (sha256 `576102a5…10edb5`, base **1.11**), on w-winter's Digitone II | **External report. Works.** degreetranspose, still with the pattern amount, checked over USB without the panel by a script: test patterns sent with SYSEX RECEIVE and read back with every degree bit in place; a MIDI track's sequenced notes and a chord sent into its channel came back moved as the rule says, each with its note-off; a layered copy's pitch, from the destination's USB audio channel, followed its own track's degrees. |
| 2026-10-13 | **`arpscale3_DN2_1.11.syx`** = `dnfw mods apply --mod arpscale` (sha256 `a2c5dea4…c91c`, base **1.11**), the code at `0x467a8000`, on w-winter's Digitone II | **External report. Works.** ARP OFS IN SCALE appears in SETTINGS > PERSONALIZE and toggles; with it on, notes from trigs and notes held live on the KEYBOARD page move in scale; the setting survives a power cycle. |
| 2026-10-14 | **`arpscale-pr212_DN2_1.11.syx`** = pull request #212 at 665b02d (sha256 `a2c5dea4…`, the same bytes as `arpscale3`, base **1.11**), on the repository owner's Digitone II | **PASS.** The written hardware test in `docs/mods.md` passes. Owner: *"it works"*. |
| 2026-10-14 | **`degreetranspose7_DN2_1.11.syx`** = `dnfw mods apply --mod degreetranspose` (sha256 `b3367288…3996be`, base **1.11**), track degrees only, on w-winter's Digitone II | **External report. Works.** Reported working: [KEYBOARD] + [FUNC] and [KEYBOARD] + [TRK] + [+]/[−]; no pattern amount; the amount blinking while held, and the track box alternating degrees and semitones; live playing; clearing a track or a pattern keeps the degrees, as it keeps the semitone transpose; tracks and patterns copied with their degrees; another project opens without them; the degrees survive a power cycle. Checked over USB without the panel by a script on the same build: four test patterns sent with SYSEX RECEIVE and read back with every byte in place; a MIDI track's sequenced notes and a chord sent into its channel came back moved by +2 degrees, with and without a stock +1 semitone, each with its note-off; the pitch of a layered copy, measured from the destination's USB audio channel, followed the destination's degrees (none), not the source's (+2). Also reported working: the stops at `+7'` and `-7'`, and the octave gestures, [KEYBOARD] + [TRK] + [FUNC] and [KEYBOARD] + [PTN] + [FUNC] + [+]/[−]. |
| 2026-10-25 | **`arpscale4_DN2_1.11.syx`** = `dnfw mods apply --mod arpscale`, arpscale 0.2.0 (sha256 `d065d0c8…07fccd`, base **1.11**), on w-winter's Digitone II | **External report. Works.** The written hardware test for steps in semitones in `docs/mods.md` passes: `[UP]` and `[DOWN]` mark, unmark, mute and unmute a step; a marked step shows a plus and plays in semitones; with ARP OFS IN SCALE off the arp plays stock's notes; the marks are still there after a power cycle, and after SAVE PROJECT, another project and this one loaded again. `[FUNC]` + `[LEFT]` moves the pluses with their offsets, and a copy pasted onto track 2 brings its pluses, which a second paste undoes. |
| 2026-10-26 | **`arpscale5_DN2_1.11.syx`** = `dnfw mods apply --mod arpscale`, arpscale 0.2.0 (sha256 `68d174b8…a9452a`, base **1.11**), on w-winter's Digitone II | **External report. Works.** With ARP OFS IN SCALE off, `[UP]` on a marked step changes nothing, and the plus is back when the switch is on again. A sound with marks, copied to the computer with the preset manager of Elektron's Transfer app and sent back to another slot, loads onto two tracks with its pluses, and its marked steps play outside the scale. Stock 1.11, flashed over this build, loads the project with no error, and every step shows a square while the arp plays. Flashed back to `arpscale5`, the project shows every step as a square with ARP OFS IN SCALE on, and turning the switch off changes the notes: the copy that stock kept has no marks. |
| 2026-11-12 | **`directjump4_DN2_1.11.syx`** = `dnfw mods apply --mod directjump` (sha256 `f46778d9…6b5ef`, base **1.11**), on w-winter's Digitone II | **External report. Works.** Checked over USB by a script that sends test patterns with SYSEX RECEIVE and reads the instrument's MIDI, with the cues pressed by hand on the instrument's own clock. In 95 jumps (2 single cues, 35 rapid cues, and 58 under load), each jump started mid-pattern, at the playing pattern's position wrapped by the new pattern's length. Its first note came from the new pattern's kit, no step was missed or doubled, an 8-step note sounding across a jump kept its length, and no note hung. Under load (14 audio tracks with arps, 8 of them at 1/8X), a MIDI track's notes arrived within 0.83 ms of a steady grid with the switch on, and within 3.78 ms with it off. Also reported working: the "Direct Jump ON" and "OFF" messages, [PTN] magenta and white, stock's colour in bank selection, the running light going on from the pattern's position, the arp following each jump, the switch on and off across a power cycle, and a build without the mod flashed with the switch on (stock's change, the settings intact). With the switch on, at 80 BPM and 1/8X, [STOP] right after a cue stopped the sequencer before the new pattern sounded, and no note hung. The step a jump starts on was heard, not measured against the cue. |
| 2026-11-26 | **`pslide3_DN2_1.11.syx`** = `dnfw mods apply --mod pslide` (sha256 `d0df898e…f409e409`, base **1.11**), on w-winter's Digitone II | **External report. Works.** Checked over USB by a script. It sends test patterns with SYSEX RECEIVE and reads each back with every byte in place. It plays each pattern on MIDI clock, and the same pattern without SLD, and records the track's own USB audio channel. The locks are on AMP VOL, so the track's level shows each slide. On track 1 and on track 12, a trig with SLD 4 glided over 4 steps, and one with SLD 2 glided back to the preset's value over 2. A NEXT trig took its own lock at once, and reached the next trig's value as that trig played. A lock trig without SLD took VOL from a 16-step slide and held it. A MIDI CC for VOL during a slide took VOL out of the slide. After [STOP] and [PLAY], step 1 glided from the preset's value to its lock. With 15 tracks muted, each with SLD on every step, track 16 still reached its locks. Trig copy and paste kept SLD, and [TRIG] + [PLAY] set it to OFF. The project kept SLD and every lock across a power cycle, and its slide still played. Stock 1.11 loaded the project, played each SLD pattern as the pattern without SLD, and kept SLD in every pattern. Flashed back to `pslide3`, the project still had SLD and every lock. Also reported working: SLD on TRIG PAGE 2, inverted when set, knob E, its press setting SLD to OFF, and a knob turned during a slide. A minute with every track sliding five FLTR parameters on every step played with no stutter, late note or slow screen. The load was not measured on the instrument. |
| 2026-11-27 | **`pslide-probe3_DN2_1.11.syx`** = `dnfw mods apply --mod usbprobe --mod waverider --mod pslide --mod lfo4 --probe-tag pslide-probe3` at commit `1b2046e6` (sha256 `c4bba223…53fa56c4`, base **1.11**): the pslide of `pslide4_DN2_1.11.syx` (sha256 `02c338f1…122bcb93`) with usbprobe, Waverider and lfo4, on w-winter's Digitone II | **External report. Works.** Checked over USB by the script of `pslide3`'s report, with the locks on AMP VOL. On track 1 and on track 12, a trig with SLD 4 glided over 4 steps, and one with SLD 2 glided back to the preset's value over 2. A NEXT trig took its own lock at once, and reached the next trig's value as that trig played. A lock trig without SLD took VOL from a 16-step slide and held it. A MIDI CC for VOL during a slide took VOL out of the slide. After [STOP] and [PLAY], step 1 glided from the preset's value to its lock. With 15 tracks muted, each with SLD on every step, track 16 still reached its locks. VOL turned during a slide stopped the slide, and the level followed the knob. A minute with every track sliding five FLTR parameters on every step played with no stutter, late note or slow screen. `dnfw wav report` of the 4-step slide finds sample jumps only at step 9, where step 1's note ends, because the test kit's AMP release is 0. The same pattern without SLD has the same jumps, and none falls inside a slide. |
| 2026-11-28 | **`pslide5_DN2_1.11.syx`** = `dnfw mods apply --mod pslide` at commit `68c71b5a` (sha256 `6b7b5c62…339834fe`, base **1.11**), and **`pslide-probe4_DN2_1.11.syx`** = the same pslide with usbprobe, Waverider and lfo4 (`--probe-tag pslide-probe4` at commit `622d6e9a`, sha256 `411c915d…0264a5e49`), on w-winter's Digitone II | **External report. Works.** On `pslide5`, checked over USB by the script of `pslide3`'s report, with the locks on AMP VOL. On track 1 and on track 12, a trig with SLD 4 glided over 4 steps, and one with SLD 2 glided back to the preset's value over 2. A NEXT trig took its own lock at once, and reached the next trig's value as that trig played. A lock trig without SLD took VOL from a 16-step slide and held it. A MIDI CC for VOL during a slide took VOL out of the slide. After [STOP] and [PLAY], step 1 glided from the preset's value to its lock. With 15 tracks muted, each with SLD on every step, track 16 still reached its locks. VOL turned during a slide stopped the slide, and the level followed the knob. A minute with every track sliding five FLTR parameters on every step played with no stutter, late note or slow screen. `dnfw wav report` of the 4-step slide finds sample jumps only at step 9, where step 1's note ends, because the test kit's AMP release is 0. The same pattern without SLD has the same jumps, and none falls inside a slide. On `pslide-probe4`, the USB probe read the load in `docs/mods.md` (`pslide`). |
| 2026-12-02 | **`pslide6_DN2_1.11.syx`** = `dnfw mods apply --mod pslide` at commit `15c55d3b` (sha256 `f5b04c1a…e2d73ac8`, base **1.11**), and **`pslide-probe5_DN2_1.11.syx`** = the same pslide with usbprobe, Waverider and lfo4 (`--probe-tag pslide-probe5` at the same commit, sha256 `d7a6a5d2…4dba0e3d`), on w-winter's Digitone II | **External report. Works.** On `pslide6`, checked over USB by the script of `pslide3`'s report, with the locks on AMP VOL. On track 1 and on track 12, a trig with SLD 4 glided over 4 steps, and one with SLD 2 glided back to the preset's value over 2. A NEXT trig took its own lock at once, and reached the next trig's value as that trig played. A lock trig without SLD took VOL from a 16-step slide and held it. A MIDI CC for VOL during a slide took VOL out of the slide. After [STOP] and [PLAY], step 1 glided from the preset's value to its lock. With 15 tracks muted, each with SLD on every step, track 16 still reached its locks. VOL turned during a slide stopped the slide, and the level followed the knob. A minute with every track sliding five FLTR parameters on every step played with no stutter, late note or slow screen. `dnfw wav report` of the 4-step slide reports one jump, at step 9 of bar 3, where step 1's note ends, because the test kit's AMP release is 0. The same pattern without SLD has a jump of the same size there, and none falls inside a slide. On `pslide-probe5` and `noslide-probe1`, read in the same session, the USB probe read the load in `docs/mods.md` (`pslide`). The session's first flash, of `noslide-probe1`, stopped at OS UPGRADE SUCCESS! REBOOTING, and the instrument did not restart. A power cycle booted it, with that build in place. |

**This row exists because the gap above bit twice in one day.** This log records
what was *sent*, never what is *resident*, and nothing writes a row when the
owner reflashes stock. On 2026-09-16 that produced two wrong statements: DNX
told the owner the instrument was wearing the TRIG-page probe build when it was
on v5, and this project then told DNX it was on v5 when the owner had already
returned it to stock. Neither was caught by reading; both were caught by the
owner.

**So: write a row when stock goes back on, not only when a build goes out.** A
log that only records departures cannot answer "what is on it now", which is the
question anyone actually asks.

---

## Standing hazard, on the previous workstation: do not flash while the host is crashing

**Recorded 2026-09-16 on the machine this project used until 2026-09-20; kept
because the rule outlives the hardware.** That machine bugchecked `0x9F`
DRIVER_POWER_STATE_FAILURE repeatably -- twice in about 100 minutes on
2026-09-15 -- and the event log named the **NVIDIA display driver**: a burst of
~42 `nvlddmkm` Event ID 14 errors in the minutes before each crash, preceded by
a single Event ID 153. The GPU was an RTX 4050 Laptop on a driver from
2025-03-08, in a hybrid pair with Intel graphics, so the discrete GPU powered
down and up dynamically -- exactly the transition `0x9F` subtype 3 reports a
driver failing to complete.

An earlier reading of the same crashes blamed the audio and Wi-Fi drivers from
nothing but "these commonly cause `0x9F`". The log named a different driver
outright, and that guess was retracted (`docs/PRINCIPLES.md` §19).

**Why it belongs in the flashing log, and why it still does.** A DN2 flash runs
for minutes over physical MIDI DIN. A host crash part-way through an OS write is
an avoidable risk to the instrument, and the recovery path -- though proven --
needs the Early Start-up Menu and another complete flash. **Do not start a flash
on a host that is crashing.**

**This does not transfer to the current machine**, which is different hardware
(an older workstation GPU, a different driver). Nothing says it crashes, and
nothing says it does not: the check is the same one, run again -- no bugchecks
and no display-driver error bursts under load before a flash, not an assumption
either way.
