# ROM export (src/core/export, src/core/bridge)

Written in our own words; addresses are 68000 CPU addresses in the fixed half of P1.

## Pipeline
1. **Bridge** (src/core/bridge): editor holes (terrain row-major, objects as asset ids, tee/pins/mounds as fields)
   to ROM holes (terrain column-major, raw 6-byte object records). Lossless for originals: all 72 holes survive
   original -> editor model -> .ntmcourse.xml -> model -> ROM bytes unchanged (local test). Hole flags, cup grid and
   markers ride in hole.extra under "game.flags", "game.cupGrid", "game.markers"; the source course is "game.source".
   Game objects use ids "game:<usa|germany|japan|australia>/obj/<hex type>". Custom (user:) objects are refused until
   the custom-asset pipeline exists.
2. **Planner** planExport(rom, assignments): starts from the ORIGINAL P1 every time.
   - An assignment = {slot 0..3, 18 ROM holes, optional specials, optional origin, optional presentation}.
   - Free pool = the spans of every replaced slot (cleared to zero) + fill in the fixed half re-checked byte by byte
     (0xCA99C-0x100000 and 0x864E8-0x88000, about 226 KB). Blocks are placed biggest first, first fit, word aligned.
   - Course table entries 1..18 (and entry 0 = hole 1) are repointed. Non-replaced slots are verified byte-identical.
   - Course/hole-keyed tables are rebuilt: entries of replaced slots are dropped and the assignment's own added, within
     the fixed capacities (water bands 6, cliff records 6, waterfall sounds 3). Contest holes and the per-course tree type
     (0x5A194; inferred from the holes when not given) are written for the slot.
   - Attract demo rounds pointing at a replaced slot follow their holes when the assignment has origin set, else move
     to a kept slot's demo; if every slot holds custom holes a warning is raised (the demo start words at 0xF2D6 are not
     understood yet: they do not equal the tee object's position).
   - Each placed block is re-read and compared; the report lists placements, pool usage and issues.
3. applyExport writes the image into RomSet's working P1; exportZip returns the new turfmast.zip (only 200-p1.p1 changes).

Only the course tables point into hole data (full-ROM scan in tests/local/export.local.test.ts; the four other
matches were checked by disassembly and are coincidences), so blocks may move freely.

## Table capacity limits (real constraint for the editor)
The water-band, cliff and waterfall tables are shared by all four slots and cannot grow. Copying one course into a
second slot (keeping the original too) overflows them in 6 of 12 cases: USA->Germany/Japan/Australia,
Japan->Germany/Australia, Australia->Germany. Swaps and rotations always fit. The editor must count these features
across the whole export, or a later loader patch must move the tables.

## MAME verification (2026-12-23, MAME 0.285 headless and muted, tools/mame harness)
Cases: (a) USA slot holding Japan's holes, (b1) USA<->Germany swap, (b2) Germany slot holding USA's holes with the
special tables dropped, (c) all four slots rotated, plus the original ROM as baseline. Every hole of every replaced slot
was started through the normal course select (GOTO), snapshotted at the tee and after 30 shots' worth of A taps:
360 runs, all status ok - no trap, watchdog reset or hang. A RAM dump of the decoded map (0x1070A2) for slot 0 hole 12
in case (a) matches Japan hole 12 exactly.

## Phase 0b findings (cross-course)
- **Hole preview art follows the course table, not the hole data.** The top-right hole map with its yardage and par
  is a pre-drawn picture chosen by course-table entry fields (+4 frame A, +0xC frame B and their screen positions).
  Moving holes without these shows the old course's maps, yardage and par (e.g. "218Y PAR 3" over a par-4 hole).
  The exporter now moves them with original holes (assignment.presentation); custom holes need generated pictures
  (Phase 5b) and get a warning until then.
- **Backdrop, sky and horizon scenery follow the slot (course_index).** Japan's holes in the Australia slot show the sea
  and buildings of Australia instead of Mt Fuji and the lake; any course's holes in the USA slot show the canyon. Making
  the theme a per-hole or per-course choice needs the backdrop table 0x612B4 and the other course-indexed tables to be
  redirected (patch or loader).
- **Trees render correctly in any slot** once 0x5A194 is set to the holes' tree type (palms from USA in the Germany slot,
  pines from Germany in the Japan slot). Mixing tree types from several courses in one slot is not handled yet (warning).
- **Waterfalls and cliffs** follow their records: re-keyed records make the cliff wall and waterfall appear in the new
  slot. Without the records (case b2) the sea gap renders as a flat water band and the sunken-water physics band is gone;
  no crash.
- Terrain colours looked the same in every slot in these views.

## API
- bridge: originalHoleToModel(core, holeNumber, sourceCourse), modelHoleToCore(model) (throws BridgeError{problems}),
  columnToRowMajor / rowToColumnMajor, gameObjectAssetId / parseGameObjectAssetId, COURSE_KEYS.
- export: planExport(rom, assignments, opts) -> {image, report}; applyExport (throws ExportError{report});
  exportZip(rom, assignments, {level}) -> {zip, report}; validateAssignments; readSlotSpecials(p1, course);
  originalCourseAssignment(p1, from, slot); inferTreeType(holes); verifiedFillRanges; FIXED_FILL_RANGES.

## Reproducing the MAME checks
NTM_LOCAL=1 NTM_EXPORT_OUT=1 npx vitest run tests/local/export-mame.local.test.ts writes the case zips to local/a7/zips;
run tools/mame/run.sh --zip <zip> <script> with a script that does INCLUDE lib_start_1p.ntmh, GOTO <hole>,
SELECTCOURSE <slot>, waits for 0x100160 == 0xEBB2 and snapshots.
