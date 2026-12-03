"""The parameter-slide engine's routines, as an assembly template for `scripts/build_pslide.py`.

`build_pslide.py` carries the reading of the firmware and the rules. This module holds the code
that runs in the instrument, as `dnfw.osport.render` text: each stock address is a name that the
build script defines, so the same text assembles for OS 1.11 and 1.12.

The routines, by where they run:

- `slide_frame` (the hook bus's `ev_targets`, every audio frame): a round-robin cursor updates
  running slides up to a hard cap of `BUDGET` (256) value writes per frame, by the sequencer's
  clock. In a frame where a note or a lock trig plays, nothing moves.
- `h_prep` (step evaluation, a step ahead of the note) is `scripts/pslide_prepare.py`'s: a trig
  with SLD gets a pending slide, which its notes find by the trig's lock list.
- the note and lock-trig hooks are `scripts/pslide_notes.py`'s: a note of a pending slide starts
  it, a later note of the same trig joins it, and each voice of a lock trig gets a slide of its own.

A value belongs to one slide at a time: `owners` (a word for each voice and slot) names the slide
that writes it, so a lock trig on a sliding voice takes only its own parameters. Unrevoked
note slides (`B_REVOKED == 0`) skip `owners` reads until a lock trig touches their voice.

Each slide entry is 8 bytes: the value's offset in a voice's SRC block (34 + 2 slot), its start,
its target and the value last written.

To limit work in note frames, the track record finds a slide by its list, and a start's fields
share the buffer header's first 48 bytes (`B_STATE..B_SOUND`, `B_LMASK`, and 16-byte `B_SLOTS`).
The remaining bookkeeping waits in a queue for the next frame (`drain`).
"""

ENGINE = """
    .equ T_NB, 0
    .equ T_PLACE, 8                 | 5 places of 8 bytes: a slide's list, then the slide
    .equ T_SIZE, 64
    .equ T_SHIFT, 6
    .equ PLACES, 5
    .equ B_STATE, 0                 | cache line 0 (0..15): start metadata
    .equ B_ISNEXT, 1
    .equ B_NRES, 2
    .equ B_INIT, 4
    .equ B_KIND, 5
    .equ B_N, 6
    .equ B_TNUM, 8
    .equ B_SOUND, 12
    .equ B_LMASK, 16                | cache line 1 (16..31): lock mask
    .equ B_SLOTS, 32                | cache line 2 (32..47): compact slot bytes for B_N <= 16
    .equ B_ELIG, 48                 | cache line 3 (48..63): eligibility mask
    .equ B_LIST, 64
    .equ B_TRACK, 68
    .equ B_NEXT, 72
    .equ B_MASK, 76
    .equ B_LAST, 80
    .equ B_PROG, 84
    .equ B_LEN, 88
    .equ B_LENS, 92
    .equ B_PTN, 96
    .equ B_SLOT, 100
    .equ B_SH, 101
    .equ B_ID, 102
    .equ B_VSER, 103
    .equ B_HELD, 104
    .equ B_USED, 105
    .equ B_REVOKED, 106
    .equ B_VNEXT, 107
    .equ B_ARRIVED, 108
    .equ B_ENT, 112
    .equ E_FROM, 2
    .equ E_TO, 4
    .equ E_CUR, 6
    .equ BUF_SIZE, {BUF_SIZE}
    .equ MAX_ENTRIES, {MAX_ENTRIES}
    .equ KIND_NOTE, 0
    .equ KIND_TEMPLATE, 2
    .equ KIND_VOICE, 3
    .equ PENDING, 1
    .equ RUNNING, 2
    .equ DROPPED, 3
    .equ QUEUED, 4                  | its first note's frame has passed it to the drain
    .equ QUEUE_N, {QUEUE_N}

| ==== the hook bus's ev_targets: every audio frame, before the smoother
slide_frame:
    tst.l   g_head
    beq.s   9f
    addq.l  #1,g_frame
    move.l  g_start,%d0
    cmp.l   g_frame,%d0
f_note:
    bne.s   frame_work
9:  rts                             | (no slide, or a note/lock trig played in this frame: nothing moves)
frame_work:
    lea     -44(%sp),%sp
    movem.l %d2-%d7/%a2-%a6,(%sp)
    clr.l   g_drained
    bsr     drain_due               | the starts that the last note frame queued
    moveq   #0,%d7
    tst.l   {PLAYING:#x}
    bne.s   1f
f_stopped:
    moveq   #1,%d7                  | the sequencer stopped: every running slide ends where it is
1:
f_cut:
    bsr     pattern_cut
    move.l  g_played,%d0            | the frame the sequencer stops in
    and.l   %d7,%d0
    move.l  %d0,g_stop_edge
    moveq   #1,%d0
    sub.l   %d7,%d0
    move.l  %d0,g_played
| Pass 1: maintenance walk over g_head (frees stopped, cut, unplayed, dropped and used slides)
    lea     g_head,%a5
w_loop:
    move.l  (%a5),%d0
    beq     m_done
    movea.l %d0,%a3
    tst.l   g_cut_now
    beq.s   2f
    move.l  {PATTERN:#x},%d0
    cmp.l   B_PTN(%a3),%d0
    bne     w_free                  | another pattern plays: it ends where it is
2:  tst.l   %d7
    bne.s   3f
    tst.b   B_HELD(%a3)
    beq.s   3f
    movea.l B_LIST(%a3),%a0
    moveq   #1,%d0
    cmp.l   (%a0),%d0
w_alone:
    bne.s   3f                      | stock still holds the trig's list: its notes can come
    mvz.b   B_STATE(%a3),%d0
    subq.l  #RUNNING,%d0
    bne.s   4f
    bsr     let_go                  | stock is done with the trig: the slide goes on, and no note finds it
    bra.s   3f
4:
w_unplayed:
    bra     w_free                  | stock is done with a trig whose notes never came (muted track, condition)
3:  mvz.b   B_STATE(%a3),%d0
    subq.l  #RUNNING,%d0
    beq.s   w_run
    bpl     w_free                  | dropped slide
    tst.b   B_USED(%a3)
    bne     w_free                  | lock trig template, once its trig has played
    tst.l   g_stop_edge
    beq.s   w_keep
    tst.b   B_HELD(%a3)
w_stale:
    beq.s   w_keep                  | preview list's slide (no count) waits for PLAY
    bra.s   w_free                  | sequencer just stopped: a played step's notes will not come
w_run:
    tst.l   %d7
    bne.s   w_free
    bra.s   w_keep
w_free:
    move.l  B_NEXT(%a3),%d0
    move.l  %d0,(%a5)
    cmpa.l  g_cursor,%a3
    bne.s   5f
    move.l  %d0,g_cursor            | advance cursor when its slide is freed
5:  bsr     release
    bra     w_loop
w_keep:
    lea     B_NEXT(%a3),%a5
    bra     w_loop
m_done:
| Pass 2: hard-bounded round-robin updates (at most BUDGET value writes per frame; drain charged)
    move.l  g_head,%d0
    beq     w_done
    move.l  #{BUDGET},%d0
    move.l  g_drained,%d1
    lsl.l   #{DRAIN_CHARGE_SHIFT},%d1
    sub.l   %d1,%d0
    ble     w_done
    move.l  %d0,g_budget
    move.l  g_cursor,%d0
    bne.s   6f
    move.l  g_head,%d0
6:  movea.l %d0,%a3
    move.l  %a3,g_stop_at
u_rr_loop:
    mvz.b   B_STATE(%a3),%d0
    subq.l  #RUNNING,%d0
    bne     u_rr_next
    move.l  B_MASK(%a3),%d2
    bsr     members
    move.l  %d2,B_MASK(%a3)
    beq     u_rr_drop               | no voice follows it
    mvz.w   B_N(%a3),%d5
    beq     u_rr_drop               | no value left in it
    cmp.l   g_budget,%d5
    bgt     u_rr_stop               | one voice of it does not fit what is left: it goes first next frame
    subq.l  #1,%d4
    beq     u_rr_one
| Multi-voice slide (d4 + 1 live voices): update k = min(g_budget / B_N, live) voices, 1 or more
    addq.l  #1,%d4
    move.l  g_budget,%d0
    divu.l  %d5,%d0
    cmp.l   %d4,%d0
    ble.s   9f
    move.l  %d4,%d0
9:  move.l  %d0,%d6
    move.l  %d6,%d1
    muls.l  %d5,%d1
    sub.l   %d1,g_budget
    mvz.b   B_VNEXT(%a3),%d1
    moveq   #0,%d3
    move.l  %d6,%d7
10: btst    %d1,%d2
    beq.s   11f
    bset    %d1,%d3
    subq.l  #1,%d7
11: addq.l  #1,%d1
    andi.l  #15,%d1
    tst.l   %d7
    bne.s   10b
    move.b  %d1,B_VNEXT(%a3)
    move.l  %d3,g_due_now
    bsr     update
    tst.l   %d0
    bne.s   u_rr_drop
| after a part of its voices the walk goes on: B_VNEXT gives the others the next turn, and a slide
| wider than the budget holds no other slide back
    bra.s   u_rr_next
u_rr_one:
    sub.l   %d5,g_budget
    move.l  %d2,g_due_now
    bsr     update
    tst.l   %d0
    beq.s   u_rr_next
u_rr_drop:
    moveq   #DROPPED,%d0
    move.b  %d0,B_STATE(%a3)
u_rr_next:
    move.l  B_NEXT(%a3),%d0
    bne.s   12f
    move.l  g_head,%d0
12: movea.l %d0,%a3
    cmpa.l  g_stop_at,%a3
    bne     u_rr_loop
u_rr_stop:
    move.l  %a3,g_cursor
w_done:
    movem.l (%sp),%d2-%d7/%a2-%a6
    lea     44(%sp),%sp
frame_exit:
    rts

| d7 = 1 when stopped. g_cut_now = 1 in the frame from which a slide of a pattern that no longer
| plays ends: at once while stopped, else as the new pattern's first step plays. Uses d0
pattern_cut:
    move.l  %d7,g_cut_now
    move.l  {PATTERN:#x},%d0
    cmp.l   g_ptn,%d0
    beq.s   1f
    move.l  %d0,g_ptn
    mvz.w   {STEP_WORD:#x},%d0
p_early:
    bne.s   3f
    move.l  %d0,g_cut_step
    moveq   #1,%d0
    move.l  %d0,g_cut_wait
    bra.s   1f
3:  move.l  {CLOCK:#x},%d0
    addi.l  #{TICK_UNITS},%d0
    move.l  %d0,g_cut_at
    moveq   #2,%d0
    move.l  %d0,g_cut_wait
1:  move.l  g_cut_wait,%d0
    beq.s   9f
    subq.l  #1,%d0
    bne.s   2f
    mvz.w   {STEP_WORD:#x},%d0
    cmp.l   g_cut_step,%d0
    beq.s   9f
    move.l  {CLOCK:#x},%d0
    addi.l  #{TICK_UNITS},%d0
    move.l  %d0,g_cut_at
    moveq   #2,%d0
    move.l  %d0,g_cut_wait
2:  move.l  g_cut_at,%d0
    sub.l   {CLOCK:#x},%d0
    bgt.s   9f
    clr.l   g_cut_wait
    moveq   #1,%d0
    move.l  %d0,g_cut_now
9:  rts

| a3 = a slide that ends where it is: release its list hold, track place, and pool buffer.
| Uses d0, d1, a0, a1
release:
    bsr.s   let_go
    clr.b   B_STATE(%a3)
    move.w  %sr,%d1
    move.w  #0x2700,%sr
    move.l  g_free,%d0
    move.l  %d0,B_NEXT(%a3)
    move.l  %a3,g_free
    move.w  %d1,%sr
    rts

| a3 = a slide: leave its track place and release its lock-list count. Uses d0, d1, a0, a1
let_go:
    mvz.b   B_SLOT(%a3),%d0
    beq.s   2f
    movea.l B_TRACK(%a3),%a0
    lsl.l   #3,%d0
    lea     T_PLACE-8(%a0,%d0.l),%a1
    clr.l   (%a1)+
    clr.l   (%a1)
    subq.l  #1,T_NB(%a0)
    clr.b   B_SLOT(%a3)
2:  tst.b   B_HELD(%a3)
    beq.s   3f
    clr.b   B_HELD(%a3)
    move.l  B_LIST(%a3),-(%sp)
    jsr     {LIST_RELEASE:#x}
    addq.l  #4,%sp
3:  rts

| a3 = a running slide, d2 = its live voices (nonzero), B_N(a3) >= 1, g_due_now = voices due.
| d0 = 0: goes on, 1: ended. Uses d0-d7, a0-a2, a4-a6
update:
    bsr     first_voice             | d2 -> a0 SRC, a1 STATE, a2 owners
1:  move.l  {CLOCK:#x},%d0
    move.l  %d0,%d1
    sub.l   B_LAST(%a3),%d1
u_back:
    bmi.s   3f                      | clock went back (external clock): wait
    move.l  %d1,%d0
    lsr.l   #4,%d1
    add.l   %d1,B_PROG(%a3)
    moveq   #15,%d1
    not.l   %d1
    and.l   %d1,%d0
    add.l   %d0,B_LAST(%a3)
    bra.s   4f
3:  move.l  %d0,B_LAST(%a3)
4:  move.l  B_PROG(%a3),%d3
    cmp.l   B_LEN(%a3),%d3
    bcc     u_arrive
| f = progress / length, in 15 bits
    mvz.b   B_SH(%a3),%d0
    lsr.l   %d0,%d3
    moveq   #15,%d0
    lsl.l   %d0,%d3
    move.l  B_LENS(%a3),%d0
    divu.l  %d0,%d3
    mvz.w   B_N(%a3),%d4
    move.l  %d4,%d0
    lsl.l   #3,%d0
    lea     B_ENT-8(%a3,%d0.l),%a6
    lea     B_ENT(%a3),%a4
    moveq   #15,%d5
    move.l  g_due_now,%d0
    cmp.l   %d2,%d0
    bne.s   50f
    subq.l  #1,%d0
    and.l   %d2,%d0
u_one:
    beq.s   u_single
| Multi-voice compute loop: if B_INIT == 0 (e.g. NEXT chord), initialize E_FROM/E_CUR first
50: tst.b   B_INIT(%a3)
    bne.s   5f
    movea.l %a4,%a5
    move.l  %d4,%d6
51: mvz.w   (%a5),%d1
    move.w  (%a1,%d1.l*2),%d0
    move.w  %d0,E_FROM(%a5)
    move.w  %d0,E_CUR(%a5)
    addq.l  #8,%a5
    subq.l  #1,%d6
    bne.s   51b
    moveq   #1,%d0
    move.b  %d0,B_INIT(%a3)
5:  cmpa.l  %a6,%a4
    bhi.s   7f
    mvz.w   (%a4),%d1
    move.w  (%a0,%d1.l),%d0
    cmp.w   (%a1,%d1.l*2),%d0
u_foreign_all:
    bne.s   6f
    mvz.w   E_FROM(%a4),%d6
    mvz.w   E_TO(%a4),%d0
    sub.l   %d6,%d0
    muls.l  %d3,%d0
    asr.l   %d5,%d0
    add.l   %d6,%d0
    move.w  %d0,E_CUR(%a4)
    addq.l  #8,%a4
    bra.s   5b
6:  move.l  (%a6),(%a4)
    move.l  4(%a6),4(%a4)
    subq.l  #8,%a6
    subq.l  #1,%d4
    bra.s   5b
7:  move.w  %d4,B_N(%a3)
    move.l  g_due_now,%d2
    bsr     write_voices
u_owned:
    tst.l   g_owned
    bne.s   8f
    mvz.b   B_KIND(%a3),%d0
    subq.l  #KIND_VOICE,%d0
u_taken:
    beq     u_ended                 | lock trig's voice slide taken whole by a later one
8:  moveq   #0,%d0
    rts

| Single-voice update: fuse B_INIT == 0 into one pass; unrevoked KIND_NOTE with B_SLOT == 0 runs
| 16 instr/entry with zero DDR writes and zero owners reads; KIND_VOICE / B_REVOKED / B_SLOT != 0
| runs u_single_owned (writes E_CUR for joining notes and checks owners)
u_single:
    tst.b   B_INIT(%a3)
    beq     u_single_init
    tst.b   B_KIND(%a3)
    bne.s   u_single_owned
    tst.b   B_REVOKED(%a3)
    bne.s   u_single_owned
    tst.b   B_SLOT(%a3)
    bne.s   u_single_owned
    move.l  %d4,%d7
1:
us_each:
    mvz.w   (%a4),%d1
    move.w  (%a0,%d1.l),%d0
    cmp.w   (%a1,%d1.l*2),%d0
u_foreign:
    bne.s   2f
    mvz.w   E_FROM(%a4),%d6
    mvz.w   E_TO(%a4),%d0
    sub.l   %d6,%d0
    muls.l  %d3,%d0
    asr.l   %d5,%d0
    add.l   %d6,%d0
    addq.l  #8,%a4
    move.w  %d0,(%a0,%d1.l)
    swap    %d0
    move.l  %d0,(%a1,%d1.l*2)
4:  subq.l  #1,%d7
    bne.s   1b
    bra.s   3f
2:  move.l  (%a6),(%a4)
    move.l  4(%a6),4(%a4)
    subq.l  #8,%a6
    subq.l  #1,%d4
    bra.s   4b
3:  move.w  %d4,B_N(%a3)
    moveq   #0,%d0
    rts

| Single-voice KIND_VOICE, B_REVOKED, or B_SLOT != 0: updates E_CUR, checks owners, tracks owned in a5
u_single_owned:
    suba.l  %a5,%a5
    mvz.b   B_ID(%a3),%d2
    move.l  %d4,%d7
1:
us_own_each:
    mvz.w   (%a4),%d1
    move.w  (%a0,%d1.l),%d0
    cmp.w   (%a1,%d1.l*2),%d0
u_foreign_own:
    bne.s   2f
    mvz.w   E_FROM(%a4),%d6
    mvz.w   E_TO(%a4),%d0
    sub.l   %d6,%d0
    muls.l  %d3,%d0
    asr.l   %d5,%d0
    add.l   %d6,%d0
    move.w  %d0,E_CUR(%a4)
    addq.l  #8,%a4
    mvz.w   (%a2,%d1.l),%d6
    cmp.l   %d2,%d6
w_owner:
    bne.s   4f
    move.w  %d0,(%a0,%d1.l)
    swap    %d0
    move.l  %d0,(%a1,%d1.l*2)
    addq.l  #1,%a5
4:  subq.l  #1,%d7
    bne.s   1b
    bra.s   3f
2:  move.l  (%a6),(%a4)
    move.l  4(%a6),4(%a4)
    subq.l  #8,%a6
    subq.l  #1,%d4
    bra.s   4b
3:  move.w  %d4,B_N(%a3)
    move.l  %a5,g_owned
    bra     u_owned

| Single-voice B_INIT == 0 (lock trig / NEXT first update): reads E_FROM from STATE and updates in one pass
u_single_init:
    moveq   #1,%d0
    move.b  %d0,B_INIT(%a3)
    suba.l  %a5,%a5
    mvz.b   B_ID(%a3),%d2
    move.l  %d4,%d7
1:
us_init_each:
    mvz.w   (%a4),%d1
    mvz.w   (%a0,%d1.l),%d6
    cmp.w   (%a1,%d1.l*2),%d6
    bne.s   2f
    move.w  %d6,E_FROM(%a4)
    mvz.w   E_TO(%a4),%d0
    sub.l   %d6,%d0
    muls.l  %d3,%d0
    asr.l   %d5,%d0
    add.l   %d6,%d0
    move.w  %d0,E_CUR(%a4)
    addq.l  #8,%a4
    mvz.w   (%a2,%d1.l),%d6
    cmp.l   %d2,%d6
    bne.s   4f
    move.w  %d0,(%a0,%d1.l)
    swap    %d0
    move.l  %d0,(%a1,%d1.l*2)
    addq.l  #1,%a5
4:  subq.l  #1,%d7
    bne.s   1b
    bra.s   3f
2:  move.l  (%a6),(%a4)
    move.l  4(%a6),4(%a4)
    subq.l  #8,%a6
    subq.l  #1,%d4
    bra.s   4b
3:  move.w  %d4,B_N(%a3)
    move.l  %a5,g_owned
    bra     u_owned

| Arrival: every value is its target, on each due voice, ending once all live voices have arrived
u_arrive:
    mvz.w   B_N(%a3),%d4
    move.l  %d4,%d0
    lsl.l   #3,%d0
    lea     B_ENT-8(%a3,%d0.l),%a6
    lea     B_ENT(%a3),%a4
1:  cmpa.l  %a6,%a4
    bhi.s   3f
    mvz.w   (%a4),%d1
    move.w  (%a0,%d1.l),%d0
    cmp.w   (%a1,%d1.l*2),%d0
u_foreign_end:
    bne.s   2f
    move.w  E_TO(%a4),E_CUR(%a4)
    addq.l  #8,%a4
    bra.s   1b
2:  move.l  (%a6),(%a4)
    move.l  4(%a6),4(%a4)
    subq.l  #8,%a6
    subq.l  #1,%d4
    bra.s   1b
3:  move.w  %d4,B_N(%a3)
    movea.l %d2,%a6                 | (write_voices keeps a6)
    move.l  g_due_now,%d2
    bsr     write_voices
    mvz.w   B_ARRIVED(%a3),%d0
    or.l    g_due_now,%d0
    move.w  %d0,B_ARRIVED(%a3)
    not.l   %d0
    move.l  %a6,%d1
    and.l   %d1,%d0
u_all:
    beq.s   u_ended
    moveq   #0,%d0
    rts
u_ended:
    moveq   #1,%d0
    rts

| a3 = slide, d2 = its voices: d2 = live voices, d4 = count. Uses d0, d1, d3, d5, a0
members:
    move.l  %d2,%d3
    moveq   #0,%d4
1:  tst.l   %d3
    beq.s   9f
    move.l  %d3,%d0
    move.l  %d0,%d1
    neg.l   %d1
    and.l   %d1,%d0
    eor.l   %d0,%d3
    move.l  %d0,%d5
    ff1     %d0
    moveq   #31,%d1
    sub.l   %d0,%d1
    mvz.b   B_KIND(%a3),%d0
    subq.l  #KIND_VOICE,%d0
    bne.s   2f
    lea     vserial,%a0
    mvz.b   (%a0,%d1.l),%d0
    mvz.b   B_VSER(%a3),%d1
    cmp.l   %d1,%d0
m_vserial:
    bne.s   3f
    addq.l  #1,%d4
    bra.s   1b
2:  lea     vslide,%a0
    cmpa.l  (%a0,%d1.l*4),%a3
m_vslide:
    bne.s   3f
    addq.l  #1,%d4
    bra.s   1b
3:  eor.l   %d5,%d2
    bra.s   1b
9:  rts

| d2 = voices: a0, a1, a2 = first voice's SRC, STATE and owners. Uses d0, d1
first_voice:
    move.l  %d2,%d1
    move.l  %d1,%d0
    neg.l   %d0
    and.l   %d0,%d1
    ff1     %d1
    moveq   #31,%d0
    sub.l   %d1,%d0
    move.l  %d0,%d1
    bra     voice_blocks

| a3 = slide, d2 = due voices: write each entry's E_CUR to SRC and STATE. Unrevoked KIND_NOTE
| slides skip owners lookups. Uses d0, d1, d3, d4, d6, a0-a2, a4
write_voices:
    clr.l   g_owned
    tst.w   B_N(%a3)
    beq     9f
    move.l  %d2,%d3
    mvz.b   B_ID(%a3),%d6
    tst.b   B_KIND(%a3)
    bne.s   1f
    tst.b   B_REVOKED(%a3)
    bne.s   1f
    moveq   #1,%d0
    move.l  %d0,g_owned
10: tst.l   %d3
    beq.s   9f
    move.l  %d3,%d0
    move.l  %d0,%d1
    neg.l   %d1
    and.l   %d1,%d0
    eor.l   %d0,%d3
    ff1     %d0
    moveq   #31,%d1
    sub.l   %d0,%d1
    bsr     voice_blocks
    lea     B_ENT(%a3),%a4
    mvz.w   B_N(%a3),%d4
11:
wv_fast_each:
    mvz.w   (%a4),%d1
    mvz.w   E_CUR(%a4),%d0
    move.w  %d0,(%a0,%d1.l)
    swap    %d0
    move.l  %d0,(%a1,%d1.l*2)
    addq.l  #8,%a4
    subq.l  #1,%d4
    bne.s   11b
    bra.s   10b
1:  tst.l   %d3
    beq.s   9f
    move.l  %d3,%d0
    move.l  %d0,%d1
    neg.l   %d1
    and.l   %d1,%d0
    eor.l   %d0,%d3
    ff1     %d0
    moveq   #31,%d1
    sub.l   %d0,%d1
    bsr     voice_blocks
    lea     B_ENT(%a3),%a4
    mvz.w   B_N(%a3),%d4
wv_each:
2:  mvz.w   (%a4),%d1
    mvz.w   (%a2,%d1.l),%d0
    cmp.l   %d6,%d0
w_owner_all:
    bne.s   3f
    mvz.w   E_CUR(%a4),%d0
    move.w  %d0,(%a0,%d1.l)
    swap    %d0
    move.l  %d0,(%a1,%d1.l*2)
    addq.l  #1,g_owned
3:  addq.l  #8,%a4
    subq.l  #1,%d4
    bne.s   2b
    bra.s   1b
9:  rts

| d1 = voice: a0 = SRC, a1 = STATE, a2 = owners - 34 (indexed by entry offset). Uses d0
voice_blocks:
    move.l  #202,%d0
    muls.l  %d1,%d0
    lea     owners-34,%a2
    adda.l  %d0,%a2
    lea     {SRC:#x},%a0
    adda.l  %d0,%a0
    add.l   %d0,%d0
    lea     {STATE:#x},%a1
    adda.l  %d0,%a1
    rts

| a0 = track, d1 = list: a1 = slide (0 none), d0 = place. Reads the track's places only
find:
    moveq   #0,%d0
    lea     T_PLACE(%a0),%a1
1:  tst.l   4(%a1)
    beq.s   2f
    cmp.l   (%a1),%d1
    beq.s   3f
2:  addq.l  #8,%a1
    addq.l  #1,%d0
    cmpi.l  #PLACES,%d0
    bne.s   1b
    suba.l  %a1,%a1
    rts
3:  movea.l 4(%a1),%a1
    rts

| ==== deferred start queue: finishes queued starts and chord joins on the next frame
drain_due:
    tst.l   g_qn
    beq.s   9f
    move.l  g_qframe,%d0
    cmp.l   g_frame,%d0
d_later:
    bne.s   drain
9:  rts

drain:
    lea     -60(%sp),%sp
    movem.l %d0-%d7/%a0-%a6,(%sp)
    move.l  g_qn,%d7
    beq     9f
    move.l  %d7,g_drained
    clr.l   g_qn
    lea     g_queue,%a6
d_each:
1:  movea.l (%a6)+,%a4
    move.l  (%a6)+,%d2
    mvz.b   B_STATE(%a4),%d0
    subq.l  #RUNNING,%d0
d_join:
    beq     3f                      | later note of its trig: joins without overwriting SRC/STATE
    subq.l  #QUEUED-RUNNING,%d0
d_dropped:
    bne     4f                      | dropped by re-evaluation before drain
    mvz.b   B_INIT(%a4),%d0
    subq.l  #2,%d0
d_values:
    bne     5f                      | NEXT: first update reads its values
    move.l  %d2,%d1                 | claim owners and copy E_FROM/E_CUR in one pass
    bsr     voice_blocks
    lea     B_ENT(%a4),%a0
    mvz.w   B_N(%a4),%d4
    mvz.b   B_ID(%a4),%d3
7:  mvz.w   (%a0),%d1
    move.w  %d3,(%a2,%d1.l)
    move.w  (%a1,%d1.l*2),%d0
    move.w  %d0,E_FROM(%a0)
    move.w  %d0,E_CUR(%a0)
    addq.l  #8,%a0
    subq.l  #1,%d4
    bne.s   7b
    moveq   #1,%d0
    move.b  %d0,B_INIT(%a4)
    bra.s   8f
5:  bsr     owners_only
8:  moveq   #RUNNING,%d0
    move.b  %d0,B_STATE(%a4)
    move.l  g_qclock,%d0
    move.l  %d0,B_LAST(%a4)
    clr.l   B_PROG(%a4)
    clr.b   B_VNEXT(%a4)
    moveq   #0,%d0
    bset    %d2,%d0
    move.l  %d0,B_MASK(%a4)
    bra.s   4f
3:  bsr     owners_only
    move.l  B_MASK(%a4),%d0
d_claim:
    bset    %d2,%d0
    move.l  %d0,B_MASK(%a4)
4:  subq.l  #1,%d7
    bne     1b
9:  movem.l (%sp),%d0-%d7/%a0-%a6
    lea     60(%sp),%sp
    rts

| a4 = slide, d2 = voice: claim owners only (LOCKMASK already set by queue_note / h_fast_exit)
owners_only:
    mvz.w   B_N(%a4),%d4
    beq.s   9f
    move.l  #202,%d0
    muls.l  %d2,%d0
    lea     owners-34,%a2
    adda.l  %d0,%a2
    mvz.b   B_ID(%a4),%d3
    lea     B_ENT(%a4),%a0
1:  mvz.w   (%a0),%d1
    move.w  %d3,(%a2,%d1.l)
    addq.l  #8,%a0
    subq.l  #1,%d4
    bne.s   1b
9:  rts

| a4 = slide, d2 = voice: set lock bits now, enqueue start/join for drain. Uses d0, a0
queue_note:
    move.l  %d2,%d0
    lsl.l   #4,%d0
    lea     {LOCKMASK:#x},%a0
    adda.l  %d0,%a0
    move.l  B_LMASK(%a4),%d0
    or.l    %d0,(%a0)+
    move.l  B_LMASK+4(%a4),%d0
    or.l    %d0,(%a0)+
    move.l  B_LMASK+8(%a4),%d0
    or.l    %d0,(%a0)+
    move.l  B_LMASK+12(%a4),%d0
    or.l    %d0,(%a0)
queue_only:
    move.l  g_qn,%d0
    cmpi.l  #QUEUE_N,%d0
q_full:
    bcs.s   1f
    bsr     drain
    moveq   #0,%d0
1:  lsl.l   #3,%d0
    lea     g_queue,%a0
    adda.l  %d0,%a0
    move.l  %a4,(%a0)+
    move.l  %d2,(%a0)
    addq.l  #1,g_qn
    move.l  g_frame,%d0
    move.l  %d0,g_qframe
    move.l  {CLOCK:#x},%d0
    move.l  %d0,g_qclock
    rts

| a4 = a buffer from the pool with its id, or 0 when full. Uses d0, d1, d5
pool_alloc:
    move.w  %sr,%d5
    move.w  #0x2700,%sr
    move.l  g_free,%d0
    beq.s   1f
    movea.l %d0,%a4
    move.l  B_NEXT(%a4),%d0
    move.l  %d0,g_free
    bra.s   2f
1:  move.l  g_bump,%d0
    cmpi.l  #{POOL_N},%d0
    bcc.s   3f
    addq.l  #1,g_bump
    move.l  #BUF_SIZE,%d1
    muls.l  %d0,%d1
    lea     pool,%a4
    adda.l  %d1,%a4
    addq.l  #1,%d0
    move.b  %d0,B_ID(%a4)
2:  move.w  %d5,%sr
    rts
3:  suba.l  %a4,%a4
    bra.s   2b
"""
