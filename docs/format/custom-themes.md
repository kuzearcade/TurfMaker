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
  is opaque). **ground** (`snow`, `desert` or `dry`; absent = the game's grass) recolours the grass, see below.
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
- **Tiles:** blank, unreferenced runs of sprite tiles outside the hole-map range that are still blank in the
  working C1/C2 copies (the same pool custom objects use; up to 192 per theme, fewer after de-duplication).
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
- **Behind the golfer:** slots 0x10-0x26 of the shot-setup list (0x57AD2), except the water slot 0x17. They are
  added to the theme's own palette list, which the band routine loads right after that list; no extra code.
- **Overhead flight view:** the shot-launch list (0x57A24) is loaded at 0x58498 and 0x586D8, and at 0x79A9C for the
  green close-up of the hole intro. The patch loads it and then the hole's additions. Slots 0x1A-0x1D (putting
  greens) are left alone; in 0x18 and 0x19 (green edges) only the shades without red change, which are the grass
  around the green.
- **Water animation:** in flight the actor at 0x7A040 reloads the shore and water slots from its own lists
  (0x7A45C-0x7A55F) at 0x7A082 and 0x7A0EC, which would bring the green shore back. The patch moves the list pointer
  to a recoloured copy of the block.
- **Hole strip** (the corner map, and the map on the hole intro board): one palette, bank 0x26, requested at 0x5530E
  and 0x79892. The patch requests the hole's own copy.
- A 128-byte (slot, hole) table picks the ground (0 = unchanged), so holes without a ground, and slots that are not
  exported, look as before.
- **Not recoloured:** tee pads and putting greens (on purpose), the lie close-up after a shot, the tuft under the
  golfer in the rough, trees, the solid hole picture on the intro board, and the editor's own map.
- MAME (2026-12-24, headless and muted): a snow hole from the intro to the green, two desert holes for the tee shot
  and the second shot, and a hole with normal grass in the same export, which kept its colours.

## Previews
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
