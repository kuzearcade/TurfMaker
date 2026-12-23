# Hard-coded course and hole behaviour (A16 audit)

Our own description of every place in the program ROM (P1) that tests or indexes by the course
index (word 0x10D4B8, byte 0x10D4B9), the hole number (word 0x10D4BC, byte 0x10D4BD), their saved
copies (0x10D4BA / 0x10D4BE), the card course byte 0x10EEB7, or builds a (course << 8 | hole) key,
and what the exporter does about it. Addresses are CPU addresses in the original 200- ROM.

## Method

- Absolute operand sweep: every instruction with an absolute long operand in 0x10D4B4..0x10D4C1
  or 0x10EEB6/7 was decoded (capstone, our local disassembler; data regions from the decomp
  region tables skipped). About 150 hits.
- PC-relative and indirect access: the decomp RAM-name tables and indirect-target list name no
  further readers of these variables; all key tables found are reached by `lea (d16,PC)` or
  absolute `lea` right next to one of the hits above.
- Each hit was read in context and classified below. MAME runs (headless, muted) back the
  behaviour notes where marked.

## Classification

### Already carried by the exporter (A2 / A7 / A10 / A12)

- Course directory and par lookups: 0x5893A, 0x711F0, 0x728DE, 0x7695A, 0x79708, 0x83C58.
- Per-course and course/hole-keyed tables: tree type 0x5A182 (table 0x5A194), water bands
  0x5A1AC, contest holes 0x5AAD4, waterfall keys 0x6162A, cliff records 0x6165C.
- Themes (A12, docs/format/themes.md): 0x63F38, 0x637B4, 0x63D2A, 0x678F8, 0x679E2, 0x67A40,
  0x7B5A2, music 0x58862, voice 0x772F8, clubhouse 0x782E6 / 0x7830A / 0x78A7A, scorecard
  0x76A20 / 0x769E4 / 0x76F4E.
- Identity and artwork (A10): course map 0x73D7E with the Australia-only second layer 0x73DA8
  (patches/australia-picture.ts), 0x768DA, 0x769B4, 0x770A6, 0x77358, 0x6F934, 0x6B384, names on
  best-score and cards 0x83A10 / 0x83D38 / 0x85A06 / 0x85B08 / 0x858F8 / 0x85816 (0x10EEB7),
  attract rotation 0x7FE78, hole pictures 0x79174 (table 0x7A74C by course * 18 + hole - 1),
  yardage text 0x796C0 (table 0x7A9E0).

### Needed a table rewrite or patch for replaced slots (done by A16)

| Site | What | Before | Now |
|---|---|---|---|
| 0x555EA, keys 0x55622 | Wind indicator placement. A list of 14 (course << 8 \| hole) keys moves the indicator from its usual spot to an alternative one up and to the left. | A custom hole in a listed position inherited the move; an original long hole moved elsewhere lost it. | Hole flag bit 0 (WIND_ALT) in a 4 x 32 table, set from the hole: identical original holes keep their flag, other holes use the map-height rule below; per-slot override `hardcoded.windAlt`. |
| 0x61C08 | Distance-marker setup. Keys 0x000C (USA 12) and 0x0303 (Australia 3) are hard-coded compare immediates; on those holes the marker scan 0x61B16 is skipped and, when the ball is still near the tee, a fixed marker bracket (0x10D5F3 = 1, 0x10D5F8 = 0x6F, 0x10D5FA = 0x63) is used instead. Both are water-carry par 3s; the rule cannot be derived from the hole data. | Any hole put in USA 12 / Australia 3 got it. | Hole flag bit 1 (DISTANCE): kept only for a hole identical to the original USA 12 / Australia 3, wherever it is placed; opt-in `hardcoded.distanceSpecial`. |
| 0x78F4E, table 0x7A280 | Hole intro voices: 72 rows of 3 sound commands by course * 18 + hole - 1: hole number (0x1145 + hole - 1), yardage line (one recorded line per distinct original yardage), par line (0x1142 / 0x1143 / 0x1144 for par 3 / 4 / 5). | A custom hole announced the old hole's yardage and par. | The hole-number word stays (it belongs to the position). Yardage and par words are copied from the identical original hole, or from an original with the same par, tee and pins; otherwise the par word comes from the hole's par and the yardage word is the recorded line for the hole's yardage (`fairwayYardage`, the yardage shown on the intro board, or `hardcoded.yardages`) when one exists, else 0. A 0 word plays nothing (silent-word hook). |
| 0x809C0 / 0x80AAA / 0x80B36 | Tree canopy over the ball: one tile panel and palette for the whole slot, chosen by 0x10D4C0. | Mixed tree types drew the wrong canopy on the other types. | Canopy patch (below), installed when a slot mixes tree types. |

**Map-height rule.** The 14 original WIND_ALT holes are exactly the 14 holes whose map is at least
160 cells tall (checked for all 72 holes by `tests/local/hardcoded.local.test.ts`). The top-right
hole strip is drawn at a fixed scale (20 map units per pixel), so for those holes it reaches down
to the wind indicator's usual spot. Generated strips use the same scale, so the rule holds for
custom holes too (`windAltForHeight`).

### Hole-picture x offset (A10 to apply)

0x799EA adds a per-hole x offset to the hole picture on the intro board. The offset is looked up by
(course << 8 | hole byte) in 4-byte records {key, s16 dx} from 0x7A86C (72 records, one per
original hole, -8..+5 px, ended by a negative key). The offset centres that hole's original
picture. **What A10 must do:** when it writes the hole picture for (slot, hole) (table 0x7A74C),
also write the matching offset with `hardcoded.writeHolePictureDx(p1, slot, hole, dx)` from
`src/core/patches/hardcoded.ts`: the source hole's `readHolePictureDx(base, course, hole)` when it
copies an original picture, or 0 (or its own centring) for a generated picture. Every
(slot, hole) has a record, so this rewrites in place and needs no patch. The exporter itself does
not touch the table, because the pictures belong to the identity code.

### Harmless: depends on the hole number only (same for every course)

These treat hole N the same in every slot, so a custom hole N behaves like any hole N. Listed so
editor users know:

- 0x5A2C0: holes 1-3 never have wind (the wind strength is forced to 0).
- 0x56E8E: a difficulty clamp on hole 1; 0x56F86: a wind clamp for holes 1-4 (table 0x56FB0).
- 0x55390: hole-number frames (table 0x553A2).
- Round flow compares of the hole number with 2, 10, 15, 18 and 19 (front/back nine, last hole,
  round over): 0xED1E, 0xED66, 0xEE94, 0x58276, 0x58660, 0x5B6DE, 0x6D132, 0x6D55E, 0x6F8EA,
  0x75A6C..0x7676C, 0x8554E, 0x858F8.
- Scorecard and hole-board digits by hole number (<= 9 or >= 10): 0x7962E, 0x7972A, 0x7978A,
  0x797DA, 0x6C964 (0x10 threshold), 0x6C5B2 / 0x6C5D8 / 0x6C5FE (saved copy).
- Player-record reads indexed by hole - 1 (scores and lies of the current player): 0x6FAB6,
  0x746E0 / 0x746F6, 0x776C4, 0x7B760, 0x78D5E (holes remaining), 0x58BB6 / 0x58BEE.

### Harmless or cosmetic: depends on the slot only

- 0x77142 / 0x77168 / 0x771CA / 0x7726C: bit 0 of the course index shifts the scorecard header by
  8 px (layout of the per-slot header art, which follows the slot).
- 0x6DD80: picks a scroll-strip marker record by course (0 / 3 / others).
- 0x6A072: the leaf/bounce effect when a tree is hit is chosen by the slot's tree type (0x10D4C0,
  table 0x6A11C). With mixed trees the effect follows the slot's main type; cosmetic, not patched.
- 0x7A280 hole-number word: per position, correct for any hole.

### Writers, saves and copies (no decision made on them)

0xE9C4, 0xF27C / 0xF282, 0xF31A / 0xF350, 0xF48E / 0xF496, 0xF4D8, 0x59F26, 0x59FA6 / 0x59FB0 /
0x5A026 / 0x5A030 (challenger snapshot of course and hole), 0x6B11E, 0x743B4, 0x73E40, 0x85AB0 /
0x85ABE. Base-register leas of 0x10D4AE (0x5927C, 0x592A4) and 0x10D4E0 (0x5AA7C, 0x5AAE0) address
neighbouring variables, not the course or hole.

## Patches (src/core/patches/hardcoded.ts, canopy-hook.ts; export/hardcoded.ts)

All patch code is our own, assembled by `src/core/patches/asm.ts` (a small two-pass 68000
assembler with labels), placed in free fixed-bank space, and written only when the result differs
from the original ROM. Every site is checked for the expected original instruction first.

### Hole flags (128-byte table + 2 routines)

Table index slot * 32 + hole (bit 0 WIND_ALT, bit 1 DISTANCE).

- 0x555EA (12 of 28 bytes): `jsr wind` / `bcc.w 0x5561C` / `bra.s 0x55606`. `wind` builds
  slot * 32 + hole, tests bit 0 and returns carry set for the alternative position (clobbers d0,
  d1, a0 like the original list scan; a1, the default position, is kept).
- 0x61C08 (6 bytes): `jmp distance`. `distance` rebuilds d0 = course << 8 | hole as the original
  did, tests bit 1 (d1/a0 saved, flags kept across the restore), and either continues at 0x61C2A
  (the original special path) or returns with carry clear (`and.w d0,d0`).

### Silent intro voice word (12 bytes)

The three `jsr 0x804DE` play calls at 0x78F76 / 0x78FA8 / 0x78FD6 call `tst.w d0 / beq.s / jmp
0x804DE / rts`. Installed only when some row holds a 0 word.

### Canopy per tree type

Original: 0x809C0 (`overlay_objects_build`, once per shot from 0x584DE) loads the panel's palette
into slot 0x2F and builds 20 overlay objects of 3 sprites from that panel. Every frame, each tree
actor in view (state 0x3142) inserts a node {next, y, x} into one list sorted by y (0x80B36, which
traps when 20 are used). The task at 0x80AAA moves one object onto each node, hides the rest and
re-arms the list (0x80A7C, also called from the tree spawner task at 0x2F1C).

Replacement (998 bytes, state in the unreferenced work-RAM gap 0x1000D4..0x100100):

- build (0x584DE): scans the current hole's object list (hole record +6) for tree types 4 / 5 /
  0xA and makes up to three groups, one per type present (fallback: the slot's type). Each group
  gets 4 objects plus a share of the remaining 20 - 4 * groups in proportion to its trees in the
  hole, its own panel (type 4: 0x8AC30 with bank 0x30, 5: 0x8AC4A with 0x32, 0xA: 0x8B12C with
  0x4A), and its own fixed palette slot (0x2F, 0x3B, 0x3C; 0x3B-0x3D held nothing in palette
  dumps on all four courses). The 60 hardware sprites the caller allocated are split between the
  groups in order.
- insert (0x3154): routes the node to the group of the actor's object type (type byte of the
  record at 40(a6)). The shared node pool and sentinel are the original ones. When the pool is
  empty it returns instead of trapping.
- refresh (0x80AAA, jmp): per group, moves one object per node and hides the group's unused
  objects; then re-arms all lists (arm, also called from 0x2F1C).

A group with more trees in view than objects leaves the extra trees without a canopy (no trap).

## Export API

`SlotAssignment.hardcoded?: SlotHardcoded` (src/core/export/hardcoded.ts):

- `windAlt?: number[]`: holes (1..18) with the alternative wind indicator position. Replaces
  the inferred value for the whole slot.
- `distanceSpecial?: number[]`: holes with the distance-marker special case.
- `yardages?: (number | undefined)[]`: yardage per hole used to pick the yardage voice line.

`ExportReport.patches` lists every code patch written (themes, tree collision, canopy, hole
flags, voice hook). A hole counts as an original hole when it serialises byte for byte like one;
`originalHoleMatcher` / `originalLineMatcher` can be passed in.

## MAME evidence (2026-12-23, MAME 0.285, headless and muted, tools/mame/run.sh)

Zips (local/a16/zips, made by `NTM_A16_GEN=1` tests/local/patches-a16gen.local.test.ts):
`hc`: USA slot with holes 4 and 12 edited (one object moved a cell) and the short original hole
3 also placed at position 8; Australia slot with hole 3 edited. `optin`: USA with hole 12 edited,
`distanceSpecial: [12]`, `windAlt: [1, 4, 8, 11, 17]`, yardage 777 for hole 12 (no recorded
line, so silent). `mixed`: USA holes 1-3 with their trees cycled palm / pine / Australian tree;
`mixed_nocanopy`: the same with the four canopy sites put back to the original instructions.

- Distance special case: did 0x61C2E run (the return point of the special path)? Original USA 12
  and Australia 3: yes. `hc` (edited USA 12 / Australia 3): no (timeout). `optin` (edited, opted
  in): yes. The harness does not see the branch target 0x61C2A itself, so the return point is used.
- Wind indicator: did 0x55606 (the alternative placement) run? Original hole 4 and 8: yes;
  original hole 1: no. `hc` hole 4 (edited, 199 rows): yes (height rule); `hc` hole 8 (now the
  short hole 3): no; `optin` hole 1: yes. Tee snapshots show the indicator in the alternative
  spot only in the "yes" runs.
- Full play (110 A taps): USA 12 and Australia 3 finished (hole number went to 13 / 4) with no
  trap on the original ROM, `hc` and `optin` (including the silent yardage word on the intro
  board). Mixed-tree USA hole 1 with and without the canopy patch: full play ended ok, no trap.
- Canopy: in the shot snapshots of `mixed_nocanopy`, a pine near the fairway is covered by a palm
  canopy (palm fronds over the pine). In `mixed` the same pine shows a pine canopy, and palms
  keep palm canopies. Holes 2 and 3 render without corruption.
