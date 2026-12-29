# Program patches (src/core/patches)

All patch code is our own, encoded by src/core/patches/m68k.ts from the 68000 instruction format; each patch first
checks that the ROM holds the instruction it replaces (re-encoded with the same encoder) and refuses otherwise.
Patch code and tables are placed in free fixed-bank space by the export planner's allocator. No patch is written
unless the export needs it.

## Theme patch (src/core/patches/theme-hook.ts)
- Tables: visual[4][32] and music[4][32] bytes, index = slot * 32 + (hole & 31); value = theme course 0-3.
  Holes 0 and 19-31 repeat hole 1.
- Routine "load theme into Dn" (one per register used): saves d3/a0 with movem, computes the index from
  course_index (0x10D4B8) and hole_number (0x10D4BC), loads the byte, masks to 0-3, restores, rts. Only the low word of
  Dn changes, as with the move.w it replaces.
- Compare routines for the two cmpi.w #k,course_index sites: save d0, call the d0 loader, cmpi.w #k,d0, restore d0 with
  movem (flags kept), rts.
- Sites (6-byte move.w abs.l,Dn -> jsr abs.l; 8-byte cmpi -> jsr + nop):
  0x63F38 (d2), 0x678F8 (d0), 0x679E2 (d0), 0x67A40 (d0), 0x7B5A2 (d5), 0x637B4 (cmp 3), 0x63D2A (cmp 2);
  music: 0x58862 (d0).

## Song patch (src/core/patches/song-hook.ts)

Used when a course has its own songs; it takes the place of the music half of the theme patch. The three instructions at 0x58862 become a call to a routine that reads the sound request from a
4 x 32 word table (slot * 32 + hole). Details: [music.md](music.md).

## Custom theme band patch (src/core/themes-custom/patch.ts)
- Replaces the 24-byte band entry pick at 0x63F38 with `jsr pick` + the two pointer loads from the returned
  entry; a 128-byte (slot, hole) band table and an extended copy of the 0x612B4 entries (originals first, then
  custom bands). Written after the theme patch and overrides its 0x63F38 site. Details: docs/format/custom-themes.md.

## Ground colour patch (src/core/themes-custom/ground.ts)
- Only written when an exported hole uses a custom theme with a ground (snow, desert, dry grass). Small
  routines and one 128-byte (slot, hole) table; every site is checked against our own encoding first.
- 0x58498 and 0x586D8 (shot launch) and 0x79A9C (hole intro close-up): the overhead palette list, then the hole's
  additions. 0x7A082 and 0x7A0EC (water animation): the hole's copy of the animation lists. 0x5530E (round HUD) and
  0x79892 (hole intro board): the hole's palette for the hole strip.
- Tees 0x618C0, 0x3016, 0x3046; putting greens 0x5924E, 0x6EE54, 0x67DAE, 0x6EDA0; trees 0x3100, 0x307C, 0x30B8, free-standing rock 0x2FB4, 0x678A2, 0x67CA6,
  0x6A07A and the canopy (written last, passing on to the custom object and canopy hooks); lie pictures 0x6D2E0, 0x56A8E;
  tuft 0x6817A; hole picture 0x79168; clubhouse 0x783B0, 0x78A96, 0x78AB0; reaction screen 0x7B5B8, 0x7B5C4.
  All use the same (slot, hole) table. Details: docs/format/custom-themes.md.

## Tree collision patch (src/core/patches/tree-hook.ts)
- The obstacle list builder (0x7D96) gives every tree (types 4, 5, 0xA) the collision shape of the slot's tree type
  (0x10D4C0 from table 0x5A194: 4 -> 4, 5 -> 8, 0xA -> 0xC).
- Site 0x7E6E: move.w 4(a1),d0 / cmp.w d2,d0 / bgt.w 0x7EB6 / move.w d1,d4 becomes jsr hook / bgt.w 0x7EB6 (same
  address and displacement) / nop. The hook loads the record's type byte, looks up its own shape in a 16-byte table,
  then performs the move.w / cmp.w so the flags for the bgt are unchanged.
- Installed only when a slot mixes tree types; the slot's table value is set to the most common type.
- The canopy overlay (0x809C0) used ONE tree frame set chosen by the slot's tree type; the canopy patch below now
  installs with the collision patch and gives each tree type its own canopy (the old warning is gone).
- MAME evidence: USA slot with USA holes 1-9 (palms) and Germany holes 10-18 (pines), main type pine: the obstacle list
  (0x102D3A) logged kind 0xC for a palm on hole 3 and kind 8 for pines on holes 11 and 14; all 18 holes ok.

## Canopy patch (src/core/patches/canopy-hook.ts)
- Per-type canopy over the ball for slots that mix tree types: sites 0x584DE (build), 0x2F1C (arm), 0x3154 (insert),
  0x80AAA (refresh, jmp). Up to three groups of overlay objects, each with its own panel and palette slot (0x2F, 0x3B,
  0x3C), sized 4 + a share of the rest in proportion to the trees of each type in the hole. State: 44 bytes at 0x1000D4.
  Details and MAME evidence: docs/format/hardcoded.md.

## Hole flags and intro voice patches (src/core/patches/hardcoded.ts)
- Hole flags table (slot * 32 + hole; bit 0 wind indicator alternative position, bit 1 distance-marker special case)
  read by routines called from 0x555EA (jsr / bcc.w / bra.s) and 0x61C08 (jmp). Installed only when the table differs
  from the original.
- Silent intro voice word: the three play calls 0x78F76 / 0x78FA8 / 0x78FD6 skip a 0 sound word. Installed only when
  a row of 0x7A280 holds one.
- Hole-picture x offsets (0x7A86C) have read/write helpers only (for the identity code).
- All three are documented with the audit in docs/format/hardcoded.md.

## Assembler (src/core/patches/asm.ts)
- A two-pass 68000 assembler for the forms the patches use (move/lea/cmp/cmpi/addi/subi/andi/addq/subq/add/sub/
  mulu/divu/btst/tst/clr/lsl, movem to an absolute address, push/pop, jsr/jmp/rts, Bcc/BSR/BRA.w and DBRA to labels).
  Encodings are unit-tested against hand-checked words (tests/patches-hardcoded.test.ts).
