"""The note and lock-trig hooks of the parameter-slide engine, as an assembly template for
`scripts/build_pslide.py` (rendered with `scripts/pslide_engine.py`'s, whose names it uses).

- `h_pre`, `h_apply`, `h_post` (each note, in the audio-frame interrupt): the start values from the
  track's last voice, before stock's restore can overwrite a reused voice, which takes them there
  when it keeps its sound; when no non-sliding lock bit remains, stock's empty restore is skipped,
  and when every lock slides with stock's applier unhooked, `h_pre` completes the queued start in
  one trip and jumps straight to `POST_BACK`. Otherwise `h_apply` passes the non-sliding locks and
  `h_post` finishes the start or join.
- `h_lock` (each voice of a lock trig): the slots the trig locks leave the voice's older slides
  (`B_REVOKED = 1`), and the voice gets a slide of its own, from its own values.
"""

NOTES = """
| ==== each note, before stock restores locked values or loads another sound: d2 = voice, a0 = event
h_pre:
    tst.l   g_head
    bne.s   1f
9:  movea.l %d2,%a4
    move.l  64(%a0),%d0
    jmp     {PRE_BACK:#x}
1:  lea     -40(%sp),%sp
    movem.l %d1/%d3-%d6/%a0-%a3/%a5,(%sp)
    bsr     drain_due               | earlier frame's queued starts come first
    clr.l   g_note
    move.l  16(%a0),%d0
    moveq   #16,%d1
    cmp.l   %d1,%d0
    bcc     pre_exit
    lsl.l   #T_SHIFT,%d0
    lea     tracks,%a5
    adda.l  %d0,%a5
    tst.l   T_NB(%a5)
    beq     pre_exit
    move.l  84(%a0),%d1
    movea.l %a5,%a0
    bsr     find
    move.l  %a1,g_note
    beq     pre_exit
    mvz.b   B_STATE(%a1),%d0
    subq.l  #PENDING,%d0
    beq.s   5f
    subq.l  #RUNNING-PENDING,%d0
p_dropped:
    beq     pre_exit                | running: joins in h_post
    subq.l  #QUEUED-RUNNING,%d0
p_queued:
    beq     pre_exit                | queued in this frame: chord joins in h_post
    clr.l   g_note                  | dropped (another machine): locks change at once
    bra     pre_exit
5:  movea.l %a1,%a4
    tst.b   B_ISNEXT(%a4)
    beq.s   6f
    bsr     last_voice
p_next_machine:
    bne.s   7f
    bra     pre_exit
7:  bsr     sv_drop
    bra     pre_exit
6:  moveq   #1,%d0
    movea.l 20(%sp),%a0             | event (saved a0)
    tst.l   64(%a0)
    bne.s   3f
    move.l  60(%a0),%d1
    beq.s   3f
    lea     {VOICE_SOUND:#x},%a0
    cmp.l   (%a0,%d2.l*4),%d1
p_whole:
    bne.s   3f
    moveq   #2,%d0
3:  move.b  %d0,B_INIT(%a4)
    bsr     start_values
    tst.l   g_note
    beq     pre_exit
| Check LOCKMASK[d2] & ~B_LMASK once in registers
    move.l  %d2,%d0
    lsl.l   #4,%d0
    lea     {LOCKMASK:#x},%a0
    adda.l  %d0,%a0
    lea     B_LMASK(%a4),%a1
    move.l  (%a1),%d0
    not.l   %d0
    and.l   (%a0),%d0
    move.l  4(%a1),%d1
    not.l   %d1
    and.l   4(%a0),%d1
    move.l  8(%a1),%d3
    not.l   %d3
    and.l   8(%a0),%d3
    move.l  12(%a1),%d4
    not.l   %d4
    and.l   12(%a0),%d4
    mvz.b   B_INIT(%a4),%d5
    subq.l  #2,%d5
p_restore_whole:
    bne     pre_clear_mask
    move.l  %d0,%d5
    or.l    %d1,%d5
    or.l    %d3,%d5
    or.l    %d4,%d5
p_need_restore:
    bne     pre_clear_mask
| B_INIT == 2 and nothing left for stock's restore: take 1-trip fast exit when all locks slide
| and stock's applier is unhooked
    tst.w   B_NRES(%a4)
    bne     pre_skip_restore
    tst.l   g_applier_stock
p_applier_stock:
    beq     pre_skip_restore
h_fast_exit:
    clr.l   {FRAME_FLAG:#x}
    move.l  B_TNUM(%a4),%d0
    lea     lastv,%a2
    move.l  %d2,%d1
    addq.l  #1,%d1
    move.b  %d1,(%a2,%d0.l)
    move.l  g_frame,%d0
    addq.l  #1,%d0
    move.l  %d0,g_start
    lea     vserial,%a2
    mvz.b   (%a2,%d2.l),%d0
    addq.l  #1,%d0
    move.b  %d0,(%a2,%d2.l)
    lea     vslide,%a2
    move.l  %a4,(%a2,%d2.l*4)
    clr.l   g_note
    moveq   #QUEUED,%d0
    move.b  %d0,B_STATE(%a4)
| LOCKMASK[d2] is a subset of B_LMASK; write only if different so steady-state dense-80 stays clean
    move.l  (%a1),%d0
    sub.l   (%a0),%d0
    move.l  4(%a1),%d1
    sub.l   4(%a0),%d1
    or.l    %d1,%d0
    move.l  8(%a1),%d1
    sub.l   8(%a0),%d1
    or.l    %d1,%d0
    move.l  12(%a1),%d1
    sub.l   12(%a0),%d1
    or.l    %d1,%d0
    beq.s   11f
    move.l  (%a1)+,(%a0)+
    move.l  (%a1)+,(%a0)+
    move.l  (%a1)+,(%a0)+
    move.l  (%a1),(%a0)
11: bsr     queue_only
    movem.l (%sp),%d1/%d3-%d6/%a0-%a3/%a5
    lea     40(%sp),%sp
    movea.l %d2,%a4
    lea     {VOICE_SOUND_INDEX}(%a4),%a4
    jmp     {POST_BACK:#x}
pre_skip_restore:
    movem.l (%sp),%d1/%d3-%d6/%a0-%a3/%a5
    lea     40(%sp),%sp
    movea.l %d2,%a4
    lea     {VOICE_SOUND_INDEX}(%a4),%a4
    jmp     {RESTORE_SKIP_BACK:#x}
pre_clear_mask:
    move.l  %d0,(%a0)+
    move.l  %d1,(%a0)+
    move.l  %d3,(%a0)+
    move.l  %d4,(%a0)
pre_exit:
    movem.l (%sp),%d1/%d3-%d6/%a0-%a3/%a5
    lea     40(%sp),%sp
    bra     9b

| a4 = slide: d3 = track's last voice, or -1. Z clear on machine/filter mismatch. Uses d0, d1, a0, a1
last_voice:
    move.l  B_TNUM(%a4),%d0
    lea     lastv,%a0
    mvz.b   (%a0,%d0.l),%d3
    subq.l  #1,%d3
    bmi.s   8f
    lea     {VOICE_TRACK:#x},%a0
    cmp.l   (%a0,%d3.l*4),%d0
    bne.s   8f
    lea     {VOICE_SOUND:#x},%a0
    move.l  (%a0,%d3.l*4),%d0
    beq.s   8f
    cmp.l   B_SOUND(%a4),%d0
s_same_sound:
    beq.s   10f
    movea.l %d0,%a0
    bra.s   9f
8:  moveq   #-1,%d3
    move.l  B_TNUM(%a4),%d0
    move.l  #{SOUND_BYTES},%d1
    muls.l  %d1,%d0
    movea.l {KIT:#x},%a0
lv_kit:
    lea     {KIT_SOUND}(%a0,%d0.l),%a0
9:  movea.l B_SOUND(%a4),%a1
    move.w  {SOUND_MACHINE}(%a0),%d0
    cmp.w   {SOUND_MACHINE}(%a1),%d0
10: rts

start_values:
    bsr     last_voice
sv_machine:
    bne     sv_drop
    tst.l   %d3
    bmi     sv_sound
    move.l  %d3,%d0
    lsl.l   #4,%d0
    lea     {LOCKMASK:#x},%a2
    adda.l  %d0,%a2
    mvz.w   B_N(%a4),%d5
    lea     B_LMASK(%a4),%a0        | unrolled 4-word s_novel check
    move.l  (%a0),%d0
    not.l   %d0
    and.l   (%a2),%d0
    move.l  4(%a0),%d1
    not.l   %d1
    and.l   4(%a2),%d1
    or.l    %d1,%d0
    move.l  8(%a0),%d1
    not.l   %d1
    and.l   8(%a2),%d1
    or.l    %d1,%d0
    move.l  12(%a0),%d1
    not.l   %d1
    and.l   12(%a2),%d1
    or.l    %d1,%d0
s_novel:
    beq     sv_values
    lea     B_ELIG(%a4),%a0
    move.l  (%a2),%d0
    and.l   (%a0),%d0
    move.l  4(%a2),%d1
    and.l   4(%a0),%d1
    or.l    %d1,%d0
    move.l  8(%a2),%d1
    and.l   8(%a0),%d1
    or.l    %d1,%d0
    move.l  12(%a2),%d1
    and.l   12(%a0),%d1
    or.l    %d1,%d0
sv_returns:
    beq.s   sv_values
    move.l  %d5,%d0
    lsl.l   #3,%d0
    lea     B_ENT(%a4,%d0.l),%a1
    moveq   #0,%d6
1:  move.l  (%a2,%d6.l*4),%d4
    lea     B_ELIG(%a4),%a0
    and.l   (%a0,%d6.l*4),%d4
2:  tst.l   %d4
    beq.s   4f
    move.l  %d4,%d0
    ff1     %d0
    moveq   #31,%d1
    sub.l   %d0,%d1
    bclr    %d1,%d4
    move.l  %d6,%d0
    lsl.l   #5,%d0
    add.l   %d1,%d0
    movea.l B_SOUND(%a4),%a0
    move.l  %d0,%d1
    add.l   %d1,%d1
    mvz.w   {SOUND_VALUES}(%a0,%d1.l),%d1
    bsr     add_entry
    bra.s   2b
4:  addq.l  #1,%d6
    moveq   #4,%d0
    cmp.l   %d0,%d6
    bne.s   1b
    move.w  %d5,B_N(%a4)
sv_values:
    tst.l   %d5
    beq.s   sv_done
    mvz.b   B_INIT(%a4),%d0
    subq.l  #2,%d0
sv_claim:
    beq.s   sv_take
    move.l  #{STATE_VOICE_BYTES},%d0
    muls.l  %d3,%d0
    lea     {STATE:#x},%a0
    adda.l  %d0,%a0
    lea     B_ENT(%a4),%a1
5:  mvz.w   (%a1),%d1
    move.w  (%a0,%d1.l*2),%d0
    move.w  %d0,E_FROM(%a1)
    move.w  %d0,E_CUR(%a1)
    addq.l  #8,%a1
    subq.l  #1,%d5
    bne.s   5b
    bra.s   sv_done
sv_sound:
    movea.l B_SOUND(%a4),%a0
    lea     {SOUND_VALUES}-{SRC_HEADER_BYTES}(%a0),%a0
    lea     B_ENT(%a4),%a1
    mvz.w   B_N(%a4),%d5
    tst.l   %d5
    beq.s   sv_done
6:  mvz.w   (%a1),%d1
    move.w  (%a0,%d1.l),%d0
    move.w  %d0,E_FROM(%a1)
    move.w  %d0,E_CUR(%a1)
    addq.l  #8,%a1
    subq.l  #1,%d5
    bne.s   6b
sv_done:
    moveq   #1,%d0
    move.b  %d0,B_INIT(%a4)
    rts

| Voice d2 takes start values from voice d3's STATE. Uses compact B_SLOTS (cache line 2) when
| B_N <= 16, skips STATE self-write when d2 == d3. Preserves d2, d3, a4. Uses d0, d1, d4, a0, a1, a3, a5
sv_take:
    move.l  #202,%d0
    muls.l  %d2,%d0
    lea     {SRC:#x},%a0
    adda.l  %d0,%a0
    add.l   %d0,%d0
    lea     {STATE:#x},%a1
    adda.l  %d0,%a1
    mvz.w   B_N(%a4),%d4
    cmpi.l  #16,%d4
    bhi.s   svt_big
    adda.l  #{SRC_HEADER_BYTES},%a0
    adda.l  #2*{SRC_HEADER_BYTES},%a1
    lea     B_SLOTS(%a4),%a5
    cmp.l   %d2,%d3
    bne.s   svt_diff
1:  mvz.b   (%a5)+,%d1
    move.w  (%a1,%d1.l*4),%d0
s_target:
    move.w  %d0,(%a0,%d1.l*2)
    subq.l  #1,%d4
    bne.s   1b
    rts
svt_diff:
    move.l  #{STATE_VOICE_BYTES},%d0
    muls.l  %d3,%d0
    lea     {STATE:#x},%a3
    adda.l  %d0,%a3
    adda.l  #2*{SRC_HEADER_BYTES},%a3
3:  mvz.b   (%a5)+,%d1
    move.l  (%a3,%d1.l*4),%d0
    move.l  %d0,(%a1,%d1.l*4)
    swap    %d0
    move.w  %d0,(%a0,%d1.l*2)
    subq.l  #1,%d4
    bne.s   3b
    rts
svt_big:
    move.l  #{STATE_VOICE_BYTES},%d0
    muls.l  %d3,%d0
    lea     {STATE:#x},%a3
    adda.l  %d0,%a3
    lea     B_ENT(%a4),%a5
4:  mvz.w   (%a5),%d1
    move.l  (%a3,%d1.l*2),%d0
    move.l  %d0,(%a1,%d1.l*2)
    swap    %d0
    move.w  %d0,(%a0,%d1.l)
    addq.l  #8,%a5
    subq.l  #1,%d4
    bne.s   4b
    rts

sv_drop:
    moveq   #DROPPED,%d0
    move.b  %d0,B_STATE(%a4)
    clr.l   g_note
    rts

| ==== the note path's call of the lock applier (voice, list, mirror)
h_apply:
    move.l  g_note,%d0
    beq.s   1f
    movea.l %d0,%a0
    tst.b   B_ISNEXT(%a0)
    bne.s   1f
    mvz.w   B_NRES(%a0),%d0
a_none:
    bne.s   a_part
    tst.l   g_applier_stock
a_stock:
    beq.s   a_part
    rts
1:  jmp     {APPLIER:#x}
a_part:
    movea.l 8(%sp),%a1
    move.l  8(%a1),-(%sp)
    move.l  %d0,8(%a1)
    move.l  16(%sp),-(%sp)
    move.l  16(%sp),-(%sp)
    move.l  16(%sp),-(%sp)
    jsr     {APPLIER:#x}
    lea     12(%sp),%sp
    movea.l 12(%sp),%a1
    move.l  (%sp)+,8(%a1)
    rts

| ==== the note path, after the applier: compact single-line lastv[16], zero register saves on
| idle or non-slide notes, single-register save on queued first notes
h_post:
    clr.l   {FRAME_FLAG:#x}
    movea.l -36(%a6),%a0
    move.l  16(%a0),%d0
    moveq   #16,%d1
    cmp.l   %d1,%d0
    bcc.s   8f
    lea     lastv,%a1
    tst.l   g_head
    bne.s   7f
    move.l  %d2,%d1
    addq.l  #1,%d1
    move.b  %d1,(%a1,%d0.l)
8:  jmp     {POST_BACK:#x}
7:  mvz.b   (%a1,%d0.l),%d1         | previous voice + 1 (kept in d1 for chord join)
    move.l  %d2,-(%sp)
    addq.l  #1,(%sp)
    move.l  (%sp)+,%a0
    move.l  %d1,-(%sp)
    move.l  %a0,%d1
    move.b  %d1,(%a1,%d0.l)
    move.l  (%sp)+,%d1
    move.l  g_frame,%d0
    addq.l  #1,%d0
    move.l  %d0,g_start
    lea     vserial,%a0
    mvz.b   (%a0,%d2.l),%d0
    addq.l  #1,%d0
    move.b  %d0,(%a0,%d2.l)
    lea     vslide,%a0
    move.l  g_note,%d0
    clr.l   g_note
    move.l  %d0,(%a0,%d2.l*4)
    beq     8b
    movea.l %d0,%a0
    mvz.b   B_STATE(%a0),%d0
    subq.l  #PENDING,%d0
    bne.s   post_slow
    mvz.b   B_INIT(%a0),%d0
    subq.l  #1,%d0
q_whole:
    beq.s   post_slow
    move.l  %a4,-(%sp)
    movea.l %a0,%a4
    moveq   #QUEUED,%d0
    move.b  %d0,B_STATE(%a4)
    bsr     queue_note
    movea.l (%sp)+,%a4
    bra     8b
post_slow:
    lea     -48(%sp),%sp
    movem.l %d1-%d6/%a0-%a5,(%sp)
    movea.l %a0,%a4
    mvz.b   B_STATE(%a4),%d0
    subq.l  #PENDING,%d0
    bne.s   2f
    bsr     note_start
    bra.s   9f
2:  subq.l  #QUEUED-PENDING,%d0
q_later:
    bne.s   5f
    tst.b   B_ISNEXT(%a4)
    bne.s   4f
    move.l  (%sp),%d3
    subq.l  #1,%d3
    bsr     sv_take
4:  bsr     queue_note
    bra.s   9f
5:
n_join:
    bsr     note_join
9:  movem.l (%sp),%d1-%d6/%a0-%a5
    lea     48(%sp),%sp
    bra     8b

note_start:
    bsr     voice_claim
    moveq   #RUNNING,%d0
    move.b  %d0,B_STATE(%a4)
    move.l  {CLOCK:#x},%d0
    move.l  %d0,B_LAST(%a4)
    clr.l   B_PROG(%a4)
    clr.b   B_VNEXT(%a4)
    moveq   #0,%d0
    bset    %d2,%d0
    move.l  %d0,B_MASK(%a4)
    rts

note_join:
    bsr     voice_claim
    move.l  B_MASK(%a4),%d0
    bset    %d2,%d0
    move.l  %d0,B_MASK(%a4)
    rts

voice_claim:
    move.l  %a3,-(%sp)
    mvz.w   B_N(%a4),%d4
    beq.s   5f
    move.l  %d2,%d1
    bsr     voice_blocks
    mvz.b   B_ID(%a4),%d3
    lea     B_ENT(%a4),%a3
    tst.b   B_INIT(%a4)
    beq.s   3f
1:  mvz.w   (%a3),%d1
    move.w  %d3,(%a2,%d1.l)
    mvz.w   E_CUR(%a3),%d0
    move.w  %d0,(%a0,%d1.l)
    swap    %d0
    move.l  %d0,(%a1,%d1.l*2)
    addq.l  #8,%a3
    subq.l  #1,%d4
    bne.s   1b
    bra.s   5f
3:  mvz.w   (%a3),%d1
    move.w  %d3,(%a2,%d1.l)
    addq.l  #8,%a3
    subq.l  #1,%d4
    bne.s   3b
5:  move.l  %d2,%d0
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
    movea.l (%sp)+,%a3
    rts

| ==== the lock-trig loop, for each voice of the track
h_lock:
    move.l  %d0,g_lock_list
    moveq   #-1,%d1
    move.l  %d1,g_lock_n
    tst.l   g_head
    beq     lock_apply
    move.l  g_frame,%d1
    addq.l  #1,%d1
    move.l  %d1,g_start
    lea     -48(%sp),%sp
    movem.l %d1-%d7/%a0-%a4,(%sp)
    move.l  %d0,%d7
    bsr     drain
    bsr     revoke
    movea.l -36(%a6),%a0
    move.l  16(%a0),%d0
    moveq   #16,%d1
    cmp.l   %d1,%d0
    bcc.s   9f
    lsl.l   #T_SHIFT,%d0
    lea     tracks,%a0
    adda.l  %d0,%a0
    tst.l   T_NB(%a0)
    beq.s   9f
    move.l  %d7,%d1
    bsr     find
    tst.l   %a1
    beq.s   9f
    movea.l %a1,%a3
    moveq   #KIND_TEMPLATE,%d0
    move.b  %d0,B_KIND(%a3)
    moveq   #1,%d0
    move.b  %d0,B_USED(%a3)
    lea     {VOICE_SOUND:#x},%a0
    move.l  (%a0,%d2.l*4),%d0
    beq.s   2f
    movea.l %d0,%a0
    movea.l B_SOUND(%a3),%a1
    move.w  {SOUND_MACHINE}(%a0),%d0
    cmp.w   {SOUND_MACHINE}(%a1),%d0
l_machine:
    bne.s   9f
2:  bsr     pool_alloc
    tst.l   %a4
    beq.s   9f
    tst.b   B_ISNEXT(%a3)
    bne.s   1f
    mvz.w   B_NRES(%a3),%d0
    move.l  %d0,g_lock_n
1:  bsr     lock_slide
9:  movem.l (%sp),%d1-%d7/%a0-%a4
    lea     48(%sp),%sp
lock_apply:
    pea     {SRC:#x}
    move.l  g_lock_list,-(%sp)
    move.l  %d2,-(%sp)
    move.l  g_lock_n,%d0
l_part:
    bmi.s   1f
    movea.l g_lock_list,%a1
    move.l  8(%a1),%d1
    move.l  %d1,g_lock_save
    move.l  %d0,8(%a1)
    jsr     {APPLIER:#x}
    movea.l g_lock_list,%a1
    move.l  g_lock_save,%d1
    move.l  %d1,8(%a1)
    jmp     {LOCK_BACK:#x}
1:  jsr     {APPLIER:#x}
    jmp     {LOCK_BACK:#x}

| d2 = voice, d7 = lock trig's list: revoke its slots and mark the voice's note slide B_REVOKED
revoke:
    movea.l %d7,%a0
    move.l  8(%a0),%d0
    beq.s   9f
    lea     vslide,%a1
    move.l  (%a1,%d2.l*4),%d1
    beq.s   2f
    movea.l %d1,%a1
    moveq   #1,%d1
    move.b  %d1,B_REVOKED(%a1)
2:  lea     20(%a0),%a0
    move.l  #202,%d1
    muls.l  %d2,%d1
    lea     owners,%a1
    adda.l  %d1,%a1
1:  mvz.w   (%a0),%d1
    add.l   %d1,%d1
l_revoke:
    clr.w   (%a1,%d1.l)
    addq.l  #8,%a0
    subq.l  #1,%d0
    bne.s   1b
9:  rts

lock_slide:
    movea.l %a3,%a0
    movea.l %a4,%a1
    move.b  B_ID(%a4),%d3
    moveq   #{HEADER_LONGS},%d0
1:  move.l  (%a0)+,(%a1)+
    subq.l  #1,%d0
    bne.s   1b
    mvz.w   B_N(%a4),%d0
    beq.s   3f
2:  move.l  (%a0)+,(%a1)+
    move.l  (%a0)+,(%a1)+
    subq.l  #1,%d0
    bne.s   2b
3:  move.b  %d3,B_ID(%a4)
    moveq   #KIND_VOICE,%d0
    move.b  %d0,B_KIND(%a4)
    clr.b   B_INIT(%a4)
    clr.b   B_SLOT(%a4)
    clr.b   B_HELD(%a4)
    clr.b   B_USED(%a4)
    clr.b   B_REVOKED(%a4)
    clr.b   B_VNEXT(%a4)
    clr.l   B_LIST(%a4)
    lea     vserial,%a0
    move.b  (%a0,%d2.l),%d0
    move.b  %d0,B_VSER(%a4)
    bsr     voice_claim
    moveq   #RUNNING,%d0
    move.b  %d0,B_STATE(%a4)
    move.l  {CLOCK:#x},%d0
    move.l  %d0,B_LAST(%a4)
    clr.l   B_PROG(%a4)
    moveq   #0,%d0
    bset    %d2,%d0
    move.l  %d0,B_MASK(%a4)
    move.l  g_head,%d0
    move.l  %d0,B_NEXT(%a4)
    move.l  %a4,g_head
    rts
"""
