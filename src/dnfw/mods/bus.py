"""The hook bus: the sites and counts the platform owns, so two mods can share them.

Two mods that patch the same stock instruction cannot both apply: the second one
finds the first one's jump where it checks for stock bytes. elekloader's core
solves this for the Digitone mk1 (`docs/references.md`): the core owns each shared
site, and mods subscribe to it. This module is that idea for the Digitone II, with
elekloader's names, so that it can become a `core-dn2`.

## Events

The platform patches an event's site once, with a jump to its dispatcher. The
dispatcher calls each handler that a mod subscribed, in order (lower `order` first,
then the lower handler address). Handlers use the C calling convention: the
arguments on the stack, d0-d1/a0-a1 free, the result in d0.

| event | site | handler |
|---|---|---|
| `ev_param_slot` | `0x400dc02a`, `param_set_slot_to_id(slot, type, filter)` | `int f(slot, type, filter)`; nonzero: taken, the parameter entry for the slot |
| `ev_param_cc` | `0x400dc814`, the incoming CC's parameter `(track, type, filter, cc)` | `int f(track, type, filter, cc)`; nonzero: taken, the parameter record's id |
| `ev_param_nrpn` | `0x400dc8f6`, the incoming NRPN's parameter `(track, type, filter, nrpn)` | `int f(track, type, filter, nrpn)`; the same, for the 14-bit number `msb * 128 + lsb` |
| `ev_targets` | `0x4002717e`, the audio-frame interrupt's call of the value smoother `0x400db12a(targets)` | `void f(targets)`; every handler runs, before the smoother |

When no handler takes it, the dispatcher runs the stock instructions it displaced
and goes on in the stock routine. fxmod answers the FX slots 101..124 there, and
Waverider answers its page 3 and page 5 slots on a Waverider track. Stock maps a
machine's knob CCs and NRPNs per machine type, types 0..4 only (`0x42c66a84` and
`0x42c66a0c`, 24 bytes a type); Waverider answers its own pages' numbers on the two
MIDI events.

`ev_targets` runs in every audio frame (1,500 a second). `targets` is the array of
per-voice values that the sound and the locks write (`0x80003af0`): a header of 17
words, then 17 blocks of 101, so slot `s` of block `b` is word `17 + 101 b + s`, and
block 16 holds the FX and master values. A handler can write a target, and the
smoother then glides to it. The modulation apply comes after the smoother, so an LFO
modulates what a handler wrote. When every handler has returned, the dispatcher calls
the smoother once and runs the instruction the jump displaced. The handlers run in the
audio-frame interrupt, so each one must finish quickly and must not wait.

Each event's table and dispatcher have a fixed place in the dispatchers' chunk. An
event added later (`ev_targets`) has its table and dispatcher after the earlier events'
code, and the platform writes the chunk only up to the end of the last event that a
mod subscribes to (`end`). So a build whose mods subscribe only to the earlier events
has the same chunk as before the later event existed.

## Counts

Some stock limits are one number checked in many places: the parameter table's
size (320 records, 55 bounds) and the number of machine types (5, six bounds). A
mod that adds parameters or machines does not write those bounds. It adds to the
count (`contribute`), and the platform writes every bound for the total.

| count | stock | bounds |
|---|---|---|
| `PARM` | 320 parameter records | the 55 `cmpi.l` / `cmpa.l #320` / `#321` of `dnfw.patch.paramtable.bound_sites` |
| `MACH` | 5 machine types | the five `moveq #4` of the name and attribute rows, and the stored-sound LOAD's `moveq #6` |

Only one mod may add to each count. A mod that adds parameters must also give the
records a place (lfo4 moves the table), and a mod that adds a machine must give
it its name and attribute rows (Waverider moves them). shortcut: one contributor
per count; a second needs a shared record table, like elekloader's `core_params`.

## Order does not matter

`detach` (from `platform.split`) puts every owned byte back to stock and removes
the dispatchers, so each mod checks and edits a stock image. `attach` (from
`platform.join`) writes them again for every mod in the area. An owned byte that a
mod's hook displaced is found in the copy that mod recorded (`platform.displace`),
so lfo4's bound inside Waverider's group-getter hook, and Waverider's machine bound
inside lfo4's stored-sound LOAD hook, are written wherever they run.

A set of mods that subscribes to nothing and adds nothing builds byte for byte as
before. The dispatcher's code is assembled once (`scripts/gen_platform_code.py`,
the `bus` entry of `platform_code.json`), so the browser applies the same bytes.
"""

from __future__ import annotations

import struct

from . import Extent, ModError
from ..patch import area

SECTION, BASE = 3, 0x40000400
EVNT = b"EVNT"      # a mod's subscriptions: (event, order, handler), 12 bytes each
ADDS = b"ADDS"      # a mod's contributions: (count, amount), 8 bytes each

# Where the dispatchers run. Region A, clear of every mod (docs/mod-memory-regions.md).
BUS_VA = 0x46E00000
TABLE_SLOTS = 8     # per event: up to seven handlers, then 0

# The dispatcher, assembled at BUS_VA by scripts/gen_platform_code.py. One table
# per event comes first, at a fixed place; the code follows.
SOURCE_TEMPLATE = """
| Each event's handlers, in order, then 0. The platform fills them at apply time.
param_slot_table:
    .space  32
param_cc_table:
    .space  32
param_nrpn_table:
    .space  32
| param_set_slot_to_id(slot, type, filter), from 0x400dc02a by jmp: each handler in
| turn, int f(slot, type, filter). The first nonzero answer is the answer. None: the
| three stock instructions the jmp displaced, then on at 0x400dc032.
    .globl  ev_param_slot
ev_param_slot:
    move.l  %a2,%sp@-
    lea     param_slot_table,%a2
1:  move.l  %a2@+,%d0
    beq.s   9f
    move.l  %sp@(16),%sp@-          | filter
    move.l  %sp@(16),%sp@-          | type
    move.l  %sp@(16),%sp@-          | slot
    movea.l %d0,%a0
    jsr     %a0@
    lea     %sp@(12),%sp
    tst.l   %d0
    beq.s   1b
    movea.l %sp@+,%a2
    rts
9:  movea.l %sp@+,%a2
    move.l  %d2,%sp@-
    moveq   #100,%d1
    movea.l %sp@(8),%a0
    jmp     {PSLT_RET}
| The incoming CC's and NRPN's parameter, (track, type, filter, number), from
| 0x400dc814 and 0x400dc8f6 by jmp: each handler in turn, int f(track, type, filter,
| number). The first nonzero answer is the record id. None: the two stock instructions
| the jmp displaced (the same in both), then on in the stock routine.
    .globl  ev_param_cc
ev_param_cc:
    move.l  %a2,%sp@-
    lea     param_cc_table,%a2
    bsr.s   7f
    beq.s   9f
    movea.l %sp@+,%a2
    rts
9:  movea.l %sp@+,%a2
    lea     %sp@(-12),%sp
    movem.l %d2-%d4,%sp@
    jmp     {PCCI_RET}
    .globl  ev_param_nrpn
ev_param_nrpn:
    move.l  %a2,%sp@-
    lea     param_nrpn_table,%a2
    bsr.s   7f
    beq.s   9f
    movea.l %sp@+,%a2
    rts
9:  movea.l %sp@+,%a2
    lea     %sp@(-12),%sp
    movem.l %d2-%d4,%sp@
    jmp     {PNRI_RET}
| the walk for both: a2 = the table; the four arguments at %sp@(12..24) here (our
| return, the saved a2, the caller's return before them). d0 = the answer, flags set.
7:  move.l  %a2@+,%d0
    beq.s   8f
    move.l  %sp@(24),%sp@-          | number
    move.l  %sp@(24),%sp@-          | filter
    move.l  %sp@(24),%sp@-          | type
    move.l  %sp@(24),%sp@-          | track
    movea.l %d0,%a0
    jsr     %a0@
    lea     %sp@(16),%sp
    tst.l   %d0
    beq.s   7b
8:  tst.l   %d0
    rts
base_end:
| The later events: each one's table, then its dispatcher (see "Each event's table" above).
    .balign 4
targets_table:
    .space  32
| The audio-frame interrupt's smoother call, from 0x4002717e by jmp: each handler in turn,
| void f(targets), with the targets the interrupt pushed for the smoother. Then the two
| stock instructions the jmp displaced (the smoother's call and `clr.l %d2`), and on at
| 0x40027186.
    .globl  ev_targets
ev_targets:
    move.l  %a2,%sp@-
    lea     targets_table,%a2
1:  move.l  %a2@+,%d0
    beq.s   9f
    move.l  %sp@(4),%sp@-           | targets
    movea.l %d0,%a0
    jsr     %a0@
    addq.l  #4,%sp
    bra.s   1b
9:  movea.l %sp@+,%a2
    jsr     {TGTS_CALL}
    clr.l   %d2
    jmp     {TGTS_RET}
targets_end:
"""

RETURN = 8          # each hook is `jmp entry ; nop`, 8 bytes: the stock code resumes 8 bytes past its site


def source(sites: dict[bytes, int] | None = None, calls: dict[bytes, int] | None = None) -> str:
    """The dispatchers' source, returning to the stock code past each site and calling the stock
    routine a displaced call names (OS 1.11's when SITES and CALLS are None; a 1.12 spec passes
    its own, issue #382). Braces in the comments are doubled."""
    sites = sites or {e: v["site"] for e, v in EVENTS.items()}
    calls = calls or {e: v["call"] for e, v in EVENTS.items() if "call" in v}
    return SOURCE_TEMPLATE.format(**{f"{e.decode()}_RET": f"0x{sites[e] + RETURN:x}" for e in EVENTS},
                                  **{f"{e.decode()}_CALL": f"0x{va:x}" for e, va in calls.items()})


# The events: their sites, the stock bytes the jump replaces, the table's place, and the
# label that ends the event's code in the chunk. `call` is the stock routine that a displaced
# `jsr` names: on another OS version its address moves, and the stock bytes with it.
EVENTS = {
    b"PSLT": {"name": "ev_param_slot", "site": 0x400DC02A, "stock": "2f027264206f0008",
              "table": 0, "entry": "ev_param_slot", "end": "base_end",
              "what": "param_set_slot_to_id -> the bus's ev_param_slot"},
    b"PCCI": {"name": "ev_param_cc", "site": 0x400DC814, "stock": "4feffff448d7001c",
              "table": 32, "entry": "ev_param_cc", "end": "base_end",
              "what": "the incoming CC's parameter lookup -> the bus's ev_param_cc"},
    b"PNRI": {"name": "ev_param_nrpn", "site": 0x400DC8F6, "stock": "4feffff448d7001c",
              "table": 64, "entry": "ev_param_nrpn", "end": "base_end",
              "what": "the incoming NRPN's parameter lookup -> the bus's ev_param_nrpn"},
    b"TGTS": {"name": "ev_targets", "site": 0x4002717E, "stock": "4eb9400db12a4282",
              "call": 0x400DB12A, "table": 248, "entry": "ev_targets", "end": "targets_end",
              "what": "the audio frame's smoother call -> the bus's ev_targets"},
}

# The counts: the stock value, and the bounds that spell it (va, width, stock value).
# PARM's 55 are found in the stock image by gen_platform_code.py (paramtable.bound_sites).
MACHINE_BOUNDS = ((0x400DC15D, 1, 4, "the attribute rows' byte getter: moveq #4"),
                  (0x400DC19D, 1, 4, "the permission test: moveq #4"),
                  (0x400DC333, 1, 4, "the long-name getter: moveq #4"),
                  (0x400DC359, 1, 4, "the short-name getter: moveq #4"),
                  (0x400DC37F, 1, 4, "the third name column: moveq #4"),
                  (0x400DD287, 1, 6, "the stored-sound LOAD: moveq #6"))
COUNT_NAMES = {b"PARM": "parameter records", b"MACH": "machine types"}


def subscribe(event: bytes, handler: int, order: int = 50) -> tuple[bytes, bytes]:
    """The chunk that subscribes HANDLER (a run-time address) to EVENT."""
    if event not in EVENTS:
        raise ModError(f"the bus has no event {event.decode()}")
    return EVNT, struct.pack(">4sII", event, order, handler)


def contribute(count: bytes, amount: int) -> tuple[bytes, bytes]:
    """The chunk that adds AMOUNT to COUNT."""
    if count not in COUNT_NAMES:
        raise ModError(f"the bus has no count {count.decode()}")
    return ADDS, struct.pack(">4sI", count, amount)


def _records(chunks, cid: bytes, fmt: str) -> list[tuple]:
    size = struct.calcsize(fmt)
    return [struct.unpack_from(fmt, data, at)
            for c, data in chunks if c == cid for at in range(0, len(data), size)]


def totals(chunks) -> dict[bytes, int]:
    """-> {count: amount}, refusing a count that two mods add to."""
    out: dict[bytes, int] = {}
    for count, amount in _records(chunks, ADDS, ">4sI"):
        if count in out:
            raise ModError(f"two mods add {COUNT_NAMES.get(count, count.decode())}; "
                           "the platform takes one mod's for now")
        out[count] = amount
    return out


def handlers(chunks) -> dict[bytes, list[int]]:
    """-> {event: [handler, ...]} in the order the dispatcher calls them."""
    out: dict[bytes, list[tuple[int, int]]] = {}
    for event, order, handler in _records(chunks, EVNT, ">4sII"):
        out.setdefault(event, []).append((order, handler))
    return {e: [h for _, h in sorted(subs)] for e, subs in out.items()}


def bounds(spec: dict, count: bytes) -> list[tuple[int, int, int]]:
    """-> [(va, width, stock value)] for COUNT, from the generated spec (a spec without MACH
    is OS 1.11's, whose machine bounds are MACHINE_BOUNDS)."""
    if count == b"MACH" and "MACH" not in spec["counts"]:
        return [(va, w, v) for va, w, v, _ in MACHINE_BOUNDS]
    return [tuple(s) for s in spec["counts"][count.decode()]]


def site(spec: dict, event: bytes) -> int:
    """The event's site in the spec's OS (a spec without sites is OS 1.11's: EVENTS)"""
    return spec["bus"].get("sites", {}).get(event.decode(), {}).get("site", EVENTS[event]["site"])


def _hook(spec: dict, event: bytes) -> bytes:
    entry = spec["bus"]["symbols"][EVENTS[event]["entry"]]
    return b"\x4e\xf9" + struct.pack(">I", entry) + b"\x4e\x71"


def _stock(spec: dict, event: bytes) -> bytes:
    return bytes.fromhex(spec["bus"].get("sites", {}).get(event.decode(), {}).get("stock", EVENTS[event]["stock"]))


def detach(write, content: bytearray, chunks: list, spec: dict) -> list:
    """Put every owned byte back to stock; -> CHUNKS without the dispatchers' chunk.
    WRITE is `platform.write`, which finds a byte another mod's hook displaced."""
    for count, amount in totals(chunks).items():
        for va, width, value in bounds(spec, count):
            write(content, chunks, va, (value + amount).to_bytes(width, "big"),
                  value.to_bytes(width, "big"), f"the {COUNT_NAMES[count]} count")
    for event in handlers(chunks):
        write(content, chunks, site(spec, event), _hook(spec, event), _stock(spec, event),
              EVENTS[event]["name"])
    return [(c, d) for c, d in chunks
            if not (c == area.CODE and area.CodeChunk.unpack(d).load == BUS_VA)]


def attach(write, content: bytearray, chunks: list, spec: dict) -> list:
    """Write every count and hook every subscribed event; -> CHUNKS with the dispatchers."""
    for count, amount in totals(chunks).items():
        for va, width, value in bounds(spec, count):
            write(content, chunks, va, value.to_bytes(width, "big"),
                  (value + amount).to_bytes(width, "big"), f"the {COUNT_NAMES[count]} count")
    subs = handlers(chunks)
    if not subs:
        return chunks
    end = max(spec["bus"]["symbols"][EVENTS[event]["end"]] - BUS_VA for event in subs)
    image = bytearray.fromhex(spec["bus"]["code"])[:end]
    for event, found in subs.items():
        if len(found) >= TABLE_SLOTS:
            raise ModError(f"{len(found)} mods subscribe to {EVENTS[event]['name']}; "
                           f"the bus takes {TABLE_SLOTS - 1}")
        at = EVENTS[event]["table"]
        image[at:at + 4 * len(found)] = b"".join(struct.pack(">I", h) for h in found)
        write(content, chunks, site(spec, event), _stock(spec, event), _hook(spec, event),
              EVENTS[event]["name"])
    return chunks + [(area.CODE, area.CodeChunk(BUS_VA, bytes(image)).pack())]


def extents(spec: dict) -> list[Extent]:
    """The bytes the bus owns. Every mod on the platform declares them, so a mod that
    writes one of them by itself conflicts with all of them."""
    out = [Extent(SECTION, site(spec, ev) - BASE, len(_stock(spec, ev)), e["what"], "platform")
           for ev, e in EVENTS.items()]
    for count in COUNT_NAMES:
        out += [Extent(SECTION, va - BASE, w, f"the {COUNT_NAMES[count]} count", "platform")
                for va, w, _ in bounds(spec, count)]
    return out


SOURCE = source()       # OS 1.11's dispatchers (a 1.12 spec assembles source(its sites))
