# Custom themes: your own sky and horizon (src/core/themes-custom, src/themes-ui)

Written in our own words from runtime research (A32, 2026-12-23). No game code, data or pictures are part of
this document or the repository; the panorama a theme carries is the user's own picture.

## How the round screen draws the sky band
- The behind-the-golfer screen draws one **band** for the sky, distant scenery and horizon: 32 columns by 6
  rows of 16x16 sprite tiles, **512 x 96 pixels**. The band wraps: 32 columns are exactly one full turn of
  the view (the column offset comes from the view angle, angle >> 7 & 31, plus a fine x scroll), so the left
  and right edges of a panorama meet when the player turns.
- The band routine starts at **0x63F38** (also entered from 0x63F2C and from 0x6EE54). It reads the course
  index, picks an 8-byte entry from the 4-entry table at **0x612B4** (`{u32 cell map, u32 palette list}`,
  one per course), keeps the palette list pointer on the stack, blits the cell map through the generic
  sprite-map blitter (0xD1EE: 6 rows, 32 columns, starting column from the angle) and finally jumps to the
  palette-list loader (0xB9BDE), which returns to the caller. 0x612B4 has no other reader.
- **Cell map:** 192 entries of `{u16 tile, u16 attribute}`, column by column (entry = column * 6 + row).
  The attribute's high byte is the hardware palette slot, bits 4-7 extend the tile number (tile bits
  16-19); the original maps use no flip or auto-animation bits.
- **Palettes:** the palette list holds `{u16 slot, u16 bank}` pairs ended by 0xFFFF; the loader accepts slots
  0x10-0x40 and reads the 64-byte palette at 0xAD730 + bank * 64 (any bank number, so a palette can live in
  free space past the original bank as long as it is 64-byte aligned relative to 0xAD730). The band uses
  slots **0x28-0x2B**: the USA band four of them, the other three courses two. The shot-launch and
  shot-setup palette lists (0x57A24, 0x57AD2) put bank 0 into 0x28-0x2B, and the band routine runs again at
  every shot setup, so the band's own palettes are always reloaded after them. Golfer-scene and object
  palettes are allocated dynamically from slot 0x40 up and never touch 0x28-0x2B.
- **Raster effects:** two course-dependent tests in the band's raster code are not part of the band data:
  0x637B4 (course == 3) picks the timer values of the mid-screen raster split for the seaside course, and
  0x63D2A (course >= 2) adds a separate horizontal scroll for the lower part of the band (the water of the
  Japan and Australia bands). The existing theme patch (docs/format/patches.md) routes both through the
  per-hole visual theme, so a custom theme gets them from its **base course**.
- Cloud and sea movement in the originals comes from that scrolling, not from palette cycling; a custom
  panorama scrolls the same way.

## What a custom theme is
- A user asset of kind `backdrop` with behaviour `{ kind: 'theme', base, music?, palettes?, ground? }` and one frame:
  the 512 x 96 panorama (PNG, full colour, exactly as the theme editor fitted it). The asset-pack schema
  carries it (`<behaviour kind="theme" base="2" music="3" palettes="4"/>`), so themes live in the library,
  in packs, embedded in course files, and on their own as **.ntmtheme.xml**:
  `<ntmTheme xmlns="https://turfmaker.invalid/ns/theme/1" formatVersion="1"><asset ...>...</asset></ntmTheme>`.
  Readers accept .ntmtheme.xml, .ntmassets.xml packs and a bare `<asset>`; DOCTYPE/ENTITY are refused and
  files over 16 MiB rejected.
- **base** (course 0-3): everything except the band follows this course: golfer-scene palettes and frames,
  the shot-result backdrop, the two raster tests above, and the music when the course's music setting
  follows the scenery ("Match each hole's scenery theme"). **music** overrides that music course.
  **palettes** (1-4, default 4) limits the colours: n palettes of 15 colours (entry 0 is never used: the band
  is opaque). **ground** (`snow`, `desert`, `dry` or `moonlit`; absent = the game's grass) recolours the grass, see below.
  The attribute is left out when absent; readers treat a value they do not know as absent.
- Holes refer to a theme like any custom asset: `theme="user:<id>"` or `theme="pack:<pack>/<id>"` instead of
  `game:theme/<course>`. Courses embed the themes they use when "Embed my assets" is on; opening such a
  file adds them to the library (renamed when an asset with the same id but other content exists).

## Import pipeline (src/core/themes-custom/panorama.ts, band.ts)
1. **Fit** any picture to 512 x 96: *stretch* (the whole picture is one full turn; very tall pictures are
   cropped to twice the band's aspect), *crop* (scale to 96 px high, keep a 512 px window) or *repeat*
   (scale to 96 px high, repeat). Area-averaging when shrinking, bilinear when enlarging. Transparent pixels
   are blended over sky blue (the band is opaque).
2. **Seam:** the last n columns are cross-faded into the mirrored first columns so column 511 meets column 0
   smoothly; 'auto' blends 16 px only when the measured wrap step (mean RGB difference between columns 511
   and 0) is 12 or more.
3. **Palettes:** tiles start in horizontal groups (sky rows to the first palette, scenery rows to the last),
   then alternate median cut (15 RGB555 colours per group) and moving each tile to the palette that draws it
   with the least error, until stable (at most 5 rounds). Deterministic.
4. **Quantise** each tile with its palette (ordered dithering by default, error diffusion or none), never
   colour 0. Identical tiles are stored once.
5. The library's game-graphics guard checks the saved panorama against the user's C1/C2 like every other
   asset. Plain gradient stripes, nearly flat tiles and tiles that are only a few flat areas with simple
   borders are ignored by the guard (any sky has them); a screenshot of an original band is still refused.

## Export (src/core/themes-custom/apply.ts, patch.ts)
- Runs after custom objects and textures (export step 3d) when any exported hole uses a custom theme.
- **Tiles:** the pool custom objects and scene pictures share: blank, unreferenced runs of sprite tiles outside the
  hole-map range, then the tiles of original skies, course pictures and reaction backdrops nothing shows any more
  (artwork.md, "Tiles of original pictures"); up to 192 per theme, fewer after de-duplication.
- **Program ROM:** per theme the 768-byte cell map, n palettes (64 bytes each, aligned to 0xAD730 modulo 64,
  at or above 0xAD730) and the palette list; once per export a 128-byte band table, the extended entry table
  (the four original entries copied first, then one per custom theme) and the pick routine (56 bytes).
- **Patch at 0x63F38** (24 bytes, checked against our own encoding of the original instructions first):
  `jsr pick / move.l 4(a0),-(a7) / movea.l (a0),a0 / 6 x nop`. The pick routine computes
  `(course_index & 3) * 32 + (hole_number & 31)`, reads the band number from the table and returns
  `a0 = entries + 8 * band`; d3 is preserved, d2 is free at that point (the routine reloads it). The table
  starts as the visual theme table (so holes with game themes show the band of their visual course) with
  custom holes set to 4, 5, ...; hole 0 and holes 19-31 repeat hole 1. Slots that are not exported keep
  their own band.
- Errors: missing theme asset, unexpected bytes at the site, more than 16 custom themes, no free tiles or
  program ROM space. The export dialog's budget shows the themes' tiles and bytes.

## Ground colours (src/core/themes-custom/ground.ts)
Only palettes change; the ground keeps the game's own pictures. The repository holds nothing but a short list of
target colours per ground. At export every ground palette is read from the user's ROM, and its grass shades (green
is the strongest channel, below the near-pure green of the map's markers) are replaced by the target colour of the
same brightness. Water, sand and paths have no such shades and stay. Each ground is stored once per export.
- **Moonlit snow** (`moonlit`) is snow by night, deep to pale icy blue. It does everything snow does (`isSnowy`), and also
  dims sand, water, paths, trunks and walls a little towards blue (`nightColour`, `otherColour`). Putting greens are
  turquoise so they stand apart, and the lie pictures stay darker so the white ball shows.
- **Rock under snow:** on both snow grounds the warm rock shades of the out-of-bounds, shore and cliff slots of the
  flight view (0x32 and up), and of the rock pillars under tees, become blue-grey with snow on the lightest shades
  (`rockColour`). This is also what gives out-of-bounds textures a white (custom-assets.md).
- **Behind the golfer:** slots 0x10-0x27 of the shot-setup list (0x57AD2), except the water slot 0x17 (changed by moonlit only) and the
  cliff slots 0x19 / 0x1A (holes with a cliff record load their own palettes there first). They are
  added to the theme's own palette list, which the band routine loads right after that list; no extra code.
- **Overhead flight view:** the shot-launch list (0x57A24) is loaded at 0x58498 and 0x586D8, and at 0x79A9C for the
  green close-up of the hole intro. The patch loads it and then the hole's additions. Slots 0x1A-0x1D (putting
  greens) get the greens' colours; in 0x18 and 0x19 (green edges) the shades without red are the grass around the
  green, the others the green itself.
- **Water animation:** in flight the actor at 0x7A040 reloads the shore and water slots from its own lists
  (0x7A45C-0x7A55F) at 0x7A082 and 0x7A0EC, which would bring the green shore back. The patch moves the list pointer
  to a recoloured copy of the block.
- **Hole strip** (the corner map, and the map on the hole intro board): one palette, bank 0x26, requested at 0x5530E
  and 0x79892. The patch requests the hole's own copy.
- A 128-byte (slot, hole) table picks the ground (0 = unchanged), so holes without a ground, and slots that are not
  exported, look as before.
- **Tees** (`ground-tee.ts`): the pad under the golfer uses slot 0x18, chosen at 0x618C0: tees whose record has flag bit
  4 keep the shot-setup palette, the others load a one-entry list at 0x618D6. The patch loads the hole's own list
  instead. The overhead tee and the rock under it (object type 7) ask for their palettes at 0x3016 and 0x3046. The
  colours are the ground's, slightly tinted so the tee stands apart from the fairway.
- **Putting greens** (`ground-greens.ts`): frosted on snow, pale smooth sand on desert, light dry green on dry grass.
  Greens in the rough load their own list at 0x5924E. The putting screen (0x6EE54) draws the sky band after its
  palettes, and the band's list holds the behind-the-golfer ground, so the patch loads the overhead ground again after
  it. Far greens and the raised ground around them are sprites whose palette bank is swapped at 0x678A2 and 0x67DAE;
  the strip of green in front of the cup, drawn while the ball drops in, at 0x6EDA0.
  Far bunkers with a grass lip (bank 0x16) are swapped there too. The hole strip keeps the bright green marker, so the green is easy to find.
- **Trees** (`ground-trees.ts`): snow covered (blue on moonlit snow), sun-bleached olive or autumn. Each tree asks the palette allocator for a
  bank (flight view 0x3100, 0x307C, 0x30B8; golfer view 0x678A2, 0x67CA6; leaves when hit 0x6A07A), and the canopy over
  the ball loads one at 0x809FA. The patch looks the bank up in the hole's list and then goes on to whatever the call
  led to before (the free-standing rock at 0x2FB4 goes the same way), so the custom object hooks still run and custom objects keep their colours. Trunks stay.
- **Lie pictures** (`ground-closeup.ts`): the framed close-up after a shot runs one short script per lie (table
  0x6BD34). At 0x6D2E0 the grass scripts (0x6BDE0) and the bunker scripts after them are replaced by copies with recoloured palettes, and the putting
  green's (0x6BE76) by one that sets the palette and jumps into the original. The round picture in the power gauge gets
  its own fix palette at 0x56A8E. The ball's shades are kept, and snow stays below white so the ball shows.
- **Tuft under the golfer** (`ground-tuft.ts`, rough and heavy rough): its objects ask for one palette, bank 0xAC, at
  0x6817A. Golfer, ball and shadow use other palettes.
- **Far bank** (`ground-shore.ts`): when a water crossing reaches the horizon behind the golfer, two screen lines above
  the water stay empty and show the backdrop colour (slot 0xFF, last entry) as the grass of the far bank. The routine at
  0x61DA8 picks one of four one-entry palette lists (0x61DDE) by distance and loads it at 0x61DD6 with
  a loader that counts banks from 0xB7EF0; the patch loads the hole's own copy.
- **Hole picture** (`ground-holepic.ts`, the solid picture on the hole intro board): all pictures, original, generated
  or uploaded, share palette 0x1C7, requested at 0x79168. The two brightest greens draw the putting green and stay.
- **Clubhouse picture and reaction screen** (`ground-house.ts`): both follow the current hole, that is the first hole
  before the round and the finished hole after it. Palette requests go through a swap list per ground at 0x78A96,
  0x7B5B8 and 0x7B5C4; the lawn record (0x78B38) is picked at 0x78AB0. On snow the clubhouse gets a second sprite with
  snow on its roof, started at 0x783B0 and cut at export from the user's own ROM picture (15 to 30 tiles, only for slots
  whose first hole is on snow and that have no clubhouse picture of their own (artwork.md, "Scene pictures"), left out
  with a warning when tiles run short).
- **Not recoloured:** on moonlit snow also the sky of the clubhouse picture, cliffs and waterfalls behind the golfer, the
  spectators and the sand picture in the power gauge. On all grounds: bits of grass thrown up by a swing, the grass line on top of cliffs, the hills in the sky behind
  the clubhouse, the spectators' palm on the putting screen, and lettering.
- MAME (2026-12-24, headless and muted), one export with all grounds: tee, flight, close-up, second shot, intro board,
  reaction and putting screens on snow, desert, dry grass and normal holes; original holes with cliffs, water and the
  other tree types; a custom object on each ground.

## Previews
- The editor's map, minimap, hole thumbnails and the playtest's overhead map use the same colours (`ground-editormap.ts`,
  `treeMapPalette`), cached per ground. The terrain palette's swatches keep the game's green.
- The theme editor shows the band with the colours the game will use (the user's RGB555 table) and a 320 px
  window that turns with a slider (to check the seam).
- The playtest's game view runs the game's own code on the export-patched image (docs/format/preview.md), so
  holes with custom themes show their band there; the preview's palette-list loader now also reads palettes
  placed past the original bank.

## MAME evidence (2026-12-23, headless and muted)
- USA slot, USA holes; holes 1/4/7... a sunset panorama (base USA, 4 palettes), holes 2/5/8... a night panorama
  (base Japan, 2 palettes), others the canyon: tee views, two turns of the view and the view after a shot all
  show the right band, the seam does not show when turning, no traps (local/a32/sheet_usa.png).
- Germany slot with Japan holes (night on holes 1-9, sunset 10-12, Germany theme 13-18): all as intended
  (local/a32/sheet_ger.png). Australia slot with both panoramas on Australia's base: same (local/a32/sheet_aus.png).
