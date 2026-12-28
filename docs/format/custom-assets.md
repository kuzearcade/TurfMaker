# Custom assets: user-made objects in the ROM

How the export puts a user's own picture into the game as a hole object (src/core/customassets).
All addresses are CPU addresses in the 200-p1 program ROM. No game data is stored in the repo:
the ladders, default frames and palettes the code needs are read from the user's ROM at export.

## Model
- A custom object is a `UserAsset` (src/core/model/asset.ts) of kind `object` with behaviour
  `obstacle` (collides) or `decoration` (no collision) and a `gameType` of 4, 5 or 0xA (the three
  tree types; they share one handler). Other types fall back to 0xA.
- In a hole, the object is an ordinary record of that type. The editor keeps the asset id in
  `HoleObject.custom` (src/core/course/types.ts); the XML/serialiser ignores it.
- The bridge (`modelHoleToCore(m, {customObject})`) turns `user:`/`pack:` asset references into
  such records and sets flag bit 7 (`CUSTOM_NOHIT_FLAG` = 0x80) for decorations. Without a
  resolver it still refuses them.

## Image pipeline (pure TS, browser and Node)
`prepareImage` (crop, transparent colour, alpha cut) -> `medianCutPalette` (up to 15 colours in
RGB555, entry 0 is transparent) -> `quantizeTo` (no dithering, ordered 4x4 Bayer, or
Floyd-Steinberg) -> `toIndexed`. `previewObject` returns the RGBA the hardware shows, through the
game's own colour table when a P1 is given. Frames are cut into 16x16 tiles and de-duplicated by
A10's `TilePool`. The frame format has no per-tile flip, so only exact duplicates are shared.
Only the first frame of an asset is used: tree actors show one still frame. Pictures can be at
most 256x256.

## Patches (src/core/customassets/patches-objects.ts, our own hand-encoded code)
| Site | Original | Hook | Purpose |
|---|---|---|---|
| 0x3100 | jsr 0xB9A22 (tree palette) | up to 64 bytes | record in table -> custom overhead frame into $2C(a6), custom bank into d1 |
| 0x3154 | jsr 0x80B36 | up to 60 bytes | record in table -> skip the course tree's crown-and-shadow overlay list; others go on to the routine called before (0x80B36, or the canopy patch's insert) |
| 0x7E06 | moveq/move.b/lsl (type -> jump offset) | 16 bytes | flag bit 7 set -> type 0 -> obstacle builder skips it (no collision) |
| 0x678A2 | jsr 0xB9A22 (3D view palette) | up to 94 bytes | record in 3D table -> custom palette + custom frame ladder; skips the jsr 0x67FF4(pc) at 0x678A8 |

The export checks the original instruction words at each site first. Records are matched by their
final ROM address (the hole placement is known by then), so the tables are
{u32 record, u32 frame or ladder, u16 bank}, sorted by record address. No RAM is used.
The hooks find a record by binary search. Walking the list was too slow: with the 2001 objects of the Christmas set the
how-to-play demo after START (Australia hole 3, a dozen lookups in a row) ran into the hardware watchdog and the machine reset.
That demo is skipped when the soft DIP PLAY MANUAL is off, so harness scripts that use JUMP or lib_start_1p do not test it.
None of these addresses overlaps A12's sites (0x7E6E, 0x63F38, 0x678F8, 0x679E2, 0x67A40,
0x7B5A2, 0x637B4, 0x63D2A, 0x58862).

## Palettes
The allocator at 0xB9A22 reads the palette at 0xAD730 + d1 * 64. A custom palette is either an
identical existing bank palette, or 64 bytes placed in free space at or above 0xAD730 so that
(address - 0xAD730) is a multiple of 64 (free range 0xCA99C-0x100000). The palette is shared by
the overhead and the 3D views. The game's distance haze palettes in the 3D view are not imitated.

## The two views
- **Overhead / flight view**: the tree handler draws the custom frame at the record point.
  Types 4 and 5 move their sprite 14 pixels down; the custom frame is built 14 rows taller above
  the anchor, so the anchor sits on the record point for all three types (checked in MAME).
  The course tree's crown-and-shadow overlay (20 slots per frame, count at 0x10ECE2; a 21st tree
  in view halts the game) is not used by custom objects, so they don't take overlay slots.
- **3D view** (the pre-shot view behind the golfer): each tree type has a ladder of 55 pre-scaled
  frames chosen by distance (per-type table at 0x6800E: {handler, ladder}; ladder entries are
  {u32 frame, u32 threshold}). For each custom asset the export reads the base type's ladder and
  works out the scale of each step against the type's overhead frame. It snaps the scales to
  steps of sqrt(2), capped at 4x (`teeViewMaxScale`), and stores one nearest-neighbour scaled
  frame per step it uses, plus a 440-byte ladder with the original thresholds. A flat
  decoration (for example a flower bed) stands upright like a billboard in this view.
  The game still draws at most 13, 9 or 4 trees in this view (fewer when trees are close), and
  custom objects count toward that limit.

## Collision
An obstacle collides like every tree of the slot: trees use the course's tree band list
(0x10D4C0, see objects.md). A decoration (flag bit 7) is never put in the obstacle list.
All 45 records still count toward the hole's object limit.

## Budget (reported in `ExportReport.custom`)
- C-ROM tiles: blank, unreferenced runs outside the terrain range (about 850 on the original ROM), then the tiles of
  original pictures the export no longer shows. The pool is shared with skies and scene pictures (artwork.md).
  When the objects do not fit with everything else, the planner tries again with 3D frames of at most 2.83 and
  then 2 times the size instead of 4, and says so (`objects-scale` warning). Example: a 32x48 cactus
  uses 6 overhead tiles plus about 108 tiles for 10 3D frames. A 32x16 flower bed uses 2 + 64.
- P1: frames + ladder (about 0.9 KB per 32x48 asset), 128 bytes per palette, 10 bytes per
  placed record in each table, and about 230 bytes of hooks.
- Assets are stored once, however many records, holes or slots use them.

## MAME evidence (local/a14/out, headless and muted)
- `usa-custom-v2`, `germany-custom-v2`: the cactus and flower bed in the 3D view and the overhead view.
- `wall-cactus-v2`: a row of cactus obstacles in front of the tee stops the drive at 9 yards.
- `wall-beds-v2`, `control`: the same row as decorations; the drive goes the same 150 yards as with no row.
- `raise-v2`: type 0xA and type 4 custom objects at the same y sit on the same baseline.

## Limits and follow-ups
- One still frame per object (no animation); types 4/5/0xA only. Types 0xC and 0xE set their
  frame elsewhere and are not hooked.
- No haze palettes in the 3D view. Above the 4x cap, close-up 3D frames stop growing.
- Terrain textures: see below. Object density: see below.

## Custom terrain textures (src/core/customassets/terrain.ts)
A `UserAsset` of kind `terrain` with behaviour `{kind: 'surface', surface}` gives new overhead-map
looks for a surface (fairway, rough, green, ...). No code patch is used.

- **How.** The overhead map draws word w with sprite tile 0x5000 + (w & 0x1FFF) and a palette from
  the attribute tables. The surface comes from the id alone (terrain.md). A texture takes ids that
  no original hole uses, rewrites their tiles in C1/C2 with the user's art, and quantises the art
  to that id's palette. Ids qualify when:
  - the whole 16x16 cell resolves to the wanted surface;
  - the id is not auto-animated or flipped, and its palette is in the overhead list (0x57A24) but
    not one of the five slots swapped during flight;
  - for greens, the id has no slope;
  - no frame in the frame bank references its tile;
  - it is in `SAFE_TERRAIN_IDS`.

  All of these except the last are checked at runtime against the user's ROM.
  `planCustomTerrain` tries each palette that has enough free ids and keeps the one with the lowest
  colour error.
- **Recoloured ground.** A theme's ground (custom-themes.md) changes the terrain palettes, so a texture must be matched to
  the changed ones. `textureGrounds(holes, groundOf)` finds the ground of each texture from the holes that use it, and
  `planCustomTerrain` takes it as `grounds` (asset id to ground). The pipeline and the editor's export do this. A texture
  has one set of tiles for the whole export; when its holes have different grounds (`mixed`, normal grass counts as one)
  it is matched to the game's own colours and the plan warns (`terrain-ground`). The editor map shows the same result
  (`previewTextureColours`, `RomGroundColours.texture`), and the asset editor has a "Preview on" choice.
- **Why a safe list.** The terrain tile range is shared. During play on all 72 holes (tee view and
  shots), a MAME tap on the sprite VRAM writes showed 1041 tiles in 0x5000-0x6FFF on screen that
  belong to no used id (the perspective view and other screens draw from this range). Unused ids
  still have art in every case. `SAFE_TERRAIN_IDS` contains id numbers only (36 ranges, 366 ids).
  It keeps the ids whose tile, and whose whole 16-tile group, never showed up in that capture.
- **Room** (free ids on the original ROM after the runtime checks):

  | Surface | Free ids |
  |---|---|
  | fairway | 145 |
  | out of bounds | 105 |
  | green (flat ids only) | 38 |
  | sea | 16 |
  | rough | 3 |
  | hard surface | 1 |
  | water hazard, heavy rough, bunker | 0 |

  A texture uses one id per 16x16 cell of its picture (up to 8x8 cells). The pool is shared by all
  four exported courses, and `CustomTerrainPlan.remaining` reports what is left.
- **Layouts** (`textureLayout`, `textureGeometry`; the asset editor's "Texture layout"):
  - *single tile*: a 16x16 fill, one id, the same tile in every cell (variant 0);
  - *repeating pattern*: a larger fill (32x32, 64x64, up to 128x128 = 8x8 cells) cut into cols x rows
    16x16 cells, one id per cell. `variantAt(g, x, y) = (y mod rows) * cols + (x mod cols)` picks the
    cell from the map position, so the pattern repeats seamlessly however the area is painted. A crop
    that is not a whole number of cells uses its whole cells; a picture smaller than the pattern
    wraps. Patterns over 16 cells raise a warning (they may not fit next to other textures);
  - *piece sheet*: the 48x80 guide (3x5 pieces); only the fill (middle of row 2) is used, as a
    single tile (see Edges). A 48x80 or 48x48 picture is guessed as a sheet, 32 px or more on a
    side as a pattern, anything smaller as a single tile.
- **Colours** (`fitPalette`, src/core/customassets/colour-map.ts). Each candidate palette is fixed
  (it belongs to the ROM), so the art is mapped onto it, not quantised freely. Distances are
  perceptual (CIE L*a*b*, delta E). Without dithering the picture's colours are first reduced
  (median cut) and then assigned greedily, most frequent first, to the nearest palette entry not
  taken yet when that is not much worse than the nearest one, so two distinct greens of a mowing
  pattern stay two colours on screen instead of merging. A source colour counts as merged when it
  covers at least 1 % of the picture and ends up within delta E 5 of another one on screen. The
  palette score is colour error + merged colours x `MERGE_PENALTY` (400); the lowest score wins and
  the asset editor shows the merges. With dithering, nearest-colour dithering per cell is used.
- **Edges.** Custom edge pieces are not possible without a patch. An id's surface mask is fixed,
  and no unused id has the same mask as any edge word of fairway, rough, green or water. So a
  textured area meets its neighbours through the game's standard edge words. Autotile
  (`TileSet.index`) treats a texture cell as the most common fill of its surface, and the solver
  leaves texture cells alone unless the surface under them changes. `pieces` other than `fill`
  only raise a warning.
- **3D view.** The ground behind the golfer is not drawn from these tiles. A texture keeps the
  surface's standard look there. In the MAME runs below, the 3D scene also did not follow a map
  edit (bunkers changed to fairway still showed sand behind the golfer); that is outside this
  feature.
- **Editor words.** A texture cell is a placeholder word:
  - bit 15 set and bit 14 clear;
  - bits 9-12: the surface;
  - bits 6-8: the texture slot n (at most 8 per hole);
  - bits 0-5: the variant (`variantAt`, which tiles a cols x rows picture seamlessly);
  - bit 13: the game's cell flag.

  `hole.extra['custom.terrain.<n>']` holds the asset id. `stampTexture` turns the uniform cells of
  a freshly painted surface into placeholders.
- **Export.** Steps:
  1. `planCustomTerrain(p1, c1, assets, {extraUsed, grounds})`.
  2. `modelHoleToCore(hole, {customTerrain: terrainResolver(plan)})` turns placeholders into
     real ids. Without a resolver, holes with texture cells are refused.
  3. `planExport(rom, slots, {customTerrain: plan})` writes the tiles (`ExportReport.customTerrain`
     has the textures, tiles and remaining ids). Only those tiles change in C1/C2.

  `previewCustomTerrain` shows a texture as the hardware will draw it.
- **Editor checks, playtest map and physics.** Before a plan exists, a placeholder stands for the
  plain fill word of its surface (`resolvedTerrain` / `SURFACE_FILL_WORDS` in
  src/core/preview/adapt.ts, or the catalogue's fill brush): the checks panel validates that word
  (a missing texture asset is still reported), and the playtest map and shot physics use it, so
  lies and bounces match the exported surface.
- **Playtest game view.** For a hole with texture cells or custom objects, the playtest builds the
  export-patched image with the same `toAssignments` + `planExport` run as a real export
  (src/ui/preview-image.ts, cached per hole edit, about 0.2 s), and the game view
  (src/core/preview/gameview.ts) runs the game's code on it with the hole block at its exported
  address (`holeAddr`). The object hooks, frames, palettes and tiles therefore act as in the ROM,
  and the planned texture ids are what the game sees. Checked against MAME (headless, muted,
  local/a27): tee view of the A24 e2e course (beacon object + 32x32 mown-stripes fairway), 5 of
  14300 scene pixels differ by more than 8 per channel; the beacon matches. Custom palettes outside
  the original bank list are read from the patched image directly.
- **MAME check** (headless, muted, local/a19). USA hole 1 had every uniform fairway cell replaced by
  a procedural 32x32 diamond-mowing texture (`diamondFairwayArt`, 4 ids, 1399 cells):
  - the flight view shows the diamond pattern where the original shows plain fairway;
  - a run on the original zip with the same inputs gives identical play;
  - a variant that also turned the fairway bunkers into textured fairway: the drive lands on the
    texture with the game's "FAIRWAY" banner, the next shot uses the fairway club choice, and
    holes 1-3 were played to the end (exit ok, no trap).

## Object density (src/core/course/limits.ts: checkDensity, validateDensity, in validateHole)
- **Overlay slots.** Each frame, every course tree (types 4, 5, 0xA) that is in view takes one of
  20 slots: the count at 0x10ECE2 is reset to 20 by 0x80A7C, and the insert at 0x80B36 runs
  `trap #15` when it goes below 0.
- **In view** (hole_object_in_view 0x2E34):
  - focus = the ball (player record 0x107004, x at +4, y at +8), clamped to x in
    [0xAC, width*16 - 0xD3] and y in [0xA0, height*16 - 0xA0];
  - window x in [fx - 0x8C, fx + 0xB4], y in [fy - 0x80, fy + 0x70];
  - an object's box is +-e around its point (y + 12 with flag bit 3), with e from the extent table
    at 0x2CBA: 0x28 for types 4 and 7, 0x3C for 5, 0xA and 0xC.
- **Check.** `checkDensity` finds the focus point anywhere on the map that sees the most trees.
  Custom objects and records with flag bit 2 are not counted.
  - error: more than 20 trees stay in view while the focus moves 8 units in every direction;
  - warning (`tree-density-edge`): more than 20 only in a thinner sliver;
  - with `{canopyPatched: true}`, both are warnings. `planExport` passes this when any slot mixes
    tree types, because the canopy patch then returns instead of trapping (hardcoded.md).
- **3D view** (`teeview-trees`, a warning): the view behind the golfer draws at most 13 trees. The
  count is an estimate: the tree records inside the window around the tee.
- **Evidence** (MAME, headless, muted):
  - original Germany hole 10, played to the end with the ball position and slot count logged every
    frame: the model agreed on every frame (85 of 85 after start-up), and at most 20 trees were in
    view (count reached 0, no trap). The model does find 21 trees there, but only when the ball is
    within about 2 units of (480, 500), short of the green. That is the only original hole above
    20, so it gets the warning only. All 72 original holes pass with no error
    (tests/local/customassets-a19.local.test.ts);
  - USA hole 1 with 24 palms in one screen (the export refuses it; for the test the zip was patched
    afterwards) trapped (`trap #15`) on the first frame the trees came into view. The same hole
    with 20 palms played normally, with the count reaching 0.
