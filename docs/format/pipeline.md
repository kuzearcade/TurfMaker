# Export pipeline (`src/core/pipeline`)

`buildExport(rom, slots, customAssets, opts)` is the single call that turns editor courses into a
finished `turfmast.zip`. It is pure core code (no DOM), so it runs in a worker or in Node, and it
works only on the user's ROM set loaded at runtime.

```ts
buildExport(rom: RomSet, slots: PipelineSlot[], customAssets?: Map<ref, UserAsset> | UserAsset[], opts?: PipelineOptions)
  -> { ok, zip, report: { ok, issues, export?: ExportReport, identity: IdentityReport[], changedFiles, verified } }

PipelineSlot   { slot: 0..3, course: Course, theme?, hardcoded?, specials?, identity?: Partial<IdentityOptions> | false }
PipelineOptions { level?, progress?, decodeImage?, allowSpareTiles?, scene3d?: 'auto' | 'regenerate' | 'keep', noZip?, planOnly? }
PipelineReport  { ok, issues, export?, identity, changedFiles, verified, slots: {slot, bands, cliffs, waterfalls, origin?}[], artworkFree? }
```

The editor's export dialog, the export worker (and its main-thread fallback) and the emulator panel's
"Test ▶" build all go through this one call (`src/ui/export-build.ts`): the dialog shows its merged issues
(errors, warnings, `info` notes; `special-dropped` warnings are repeated under the space meters) and
budgets made from the report (hole-data pool, custom objects / textures, shared special tables from
`report.slots`, per-slot artwork tiles, names-and-artwork bytes from `artworkFree`), then offers the zip, the
changed files with IPS/BPS patches and the export profile. `planOnly` stops after `planExport` (no ROM file is
changed, no artwork generated): the dialog uses it for the live checks before a build.

Object limit: the bridge's 3D-view stamps (green / bunker / pond records regenerated from the painted
terrain) count towards the game's 45 records per hole. `predictObjectCount(hole, surface)` in
`src/core/scene3d/predict.ts` gives the final count without exporting; the editor's checks
(`src/ui/validate.ts`, `romObjectCounter`) use it, and the pipeline's `objects` error says how many of the
records are stamps.

Generated pictures use only exactly rounded arithmetic (`src/core/artgen/detmath.ts` instead of
`Math.sin/cos/atan2/hypot/pow`), so a browser build and a Node build of the same course files are byte
identical (checked by `tests/e2e/a28.spec.ts`).

The ROM set is reset first; afterwards its working copy holds the result (P1, and C1/C2 when custom
objects, textures or artwork were written). Issues have levels `error` (nothing was produced),
`warning` and `info`.

## Steps, in order

1. **Checks**: at least one slot, no slot or course used twice.
2. **Assets**: the supplied assets plus the assets embedded in the course files (`user:<id>` refs).
   Custom terrain textures used by the holes are planned once (`planCustomTerrain`) against the
   original P1/C1.
3. **Bridge** each editor hole to a ROM hole (`modelHoleToCore`) with resolvers for custom objects
   (obstacle / decoration behaviour), custom terrain and the 3D view (`scene3d`, mode `auto`: holes whose
   terrain and stamp objects still match their import fingerprint keep the hand-made lists, edited or new
   holes get the fairway outline, water crossings and green/bunker/pond stamps regenerated from the
   painted terrain; see scene3d.md).
4. **Per-slot extras**:
   - round themes from the hole theme refs and `course.themes` (same rules as the UI);
   - yardage overrides from `hole.yardage` (hard-coded patch);
   - special tables (sunken water band, cliff, waterfall): holes identical to an original hole bring
     that hole's entries, renumbered, within the room the fixed-size shared tables have left after the
     slots that are not replaced (6 / 6 / 3); entries that do not fit are dropped with a
     `special-dropped` warning (the hole plays normally without that decoration);
   - origin course when the whole course is an unchanged original (the planner then keeps its
     course-specific special cases);
   - a slot that receives exactly its own original course, with identity off and nothing else changed,
     is left out of the export (`unchanged` info). An export where every slot is like that writes back
     the original files, byte for byte.
5. **planExport**: hole blocks, course tables, special tables, theme / tree / canopy / hard-coded
   patches, custom objects, custom terrain. The image goes to `rom.p1()`, the planner's C1/C2 copies to
   the ROM set.
6. **Identity** per slot (unless `identity: false`): names, yardage digits, generated pictures, scenery
   of the most common hole theme. All slots share one `FreeSpaceAllocator` built from the planner's
   remaining free ranges, so frames never overlap hole data or each other.
7. **Hole-picture x offsets** (table 0x7A86C): generated pictures are drawn centred, so their offset is
   0; pictures kept with `identity.keep` keep the slot's own offset. With `identity: false`, holes that
   are identical to an original hole take that hole's picture pointer and its offset
   (`readHolePictureDx` of the source).
8. **Verification**: every placed hole is read back from the new P1 and compared with what was written;
   every slot that was not replaced must still have its hole span, course table, identity frames and
   the C1/C2 tiles those frames use unchanged.
9. **Zip**: only changed files get new bytes; all other entries keep their original data and dates.

Songs are encoded before anything is written and installed into 200-m1.m1 (and 200-v4.v4 for the sleigh bells) at the end, see [music.md](music.md). `report.music` lists them with the space used.

## Pictures and digits

* Scorecard par rows and HUD labels reuse digit shapes harvested from the original frames. Digits the
  originals never show (a total of 71 or 70, a par 6) are drawn from another harvested digit style (the
  HUD yardage digits, without their drop shadow) or the game's 8x8 font, mapped onto the target style's
  digit box and ink colour (`completeDigits` in `src/core/artgen/digits.ts`).
* Hole pictures and minimap strips are drawn in flat map colours by surface, like the originals: water
  and sea blue, bunkers pale sand, cart paths tan, trees as dark cones / dots, a drop shadow under the
  strip. Strip colours are learned at run time from the user's original strips (each strip laid over its
  hole map at 20 units per pixel, `src/core/identity/strip-style.ts`); hole-picture colours are the picture
  palette's entries nearest to neutral prototype colours. Water next to the playable area (a lake in front
  of the tee, a creek along the fairway) and cart paths beside it are part of the picture.

## What the full-system check covers (local only)

`tests/local/pipeline.local.test.ts` builds the case zips from the user's ROM (written to
`local/a22/zips` with `NTM_A22_OUT=1`): a no-op, one custom course in each slot, four custom courses,
the originals rotated (with and without new names), and an original copied into another slot. `tests/local/a28.local.test.ts` builds a course with a custom object, a custom texture and a painted creek in
USA plus the original USA course copied into Germany through the UI export (`NTM_A28_OUT=1` writes
`local/a28/zips/a28.zip`), and `tests/e2e/a28.spec.ts` does the same through the export dialog and boots the
download in MAME at hole 1 of both slots when MAME is installed. The
MAME runs (headless and muted, `tools/mame/run.sh`) play every hole of every replaced slot from course
select. A run sets the soft DIPs for 18 holes per credit before the coin. Runs that start at a later
hole with GOTO give the skipped holes a score: without that, the original game also resets at the
half-way and final scorecards. The local test and the MAME runs keep their outputs in `local/a22`.
