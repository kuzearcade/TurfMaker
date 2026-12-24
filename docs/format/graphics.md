# Graphics formats (Neo Turf Masters, MAME set turfmast)

Written from our own reading of the game code and hardware behaviour. Addresses
are 68000 CPU addresses in P1 (see src/core/rom/p1.ts). No game data is
reproduced here; everything is read from the user's ROM at run time by
src/core/gfx.

## Sprite tiles (200-c1.c1 / 200-c2.c2)

- 16x16 pixels, 4 bits per pixel, 128 bytes per tile, split across the chip pair:
  C1 holds bitplanes 0 and 1, C2 bitplanes 2 and 3, 64 bytes each at offset
  tile * 64 in each chip. Each chip is 4 MiB, so the set has 65,536 tiles.
- Inside a chip's 64 bytes: bytes 0-31 are the right half (x 8-15), bytes 32-63
  the left half (x 0-7). Each half is 16 rows of 2 bytes (lower plane, then the
  upper plane of that chip). Bit n of a byte is the pixel at x = n within the
  half, bit 0 being the leftmost.
- Colour index 0 is transparent.
- Code: decodeSpriteTile / encodeSpriteTile / writeSpriteTile / SpriteTiles.
  Verified by rendering the frame bank (multi-part frames line up, text is
  readable) and hole maps against MAME screenshots.

## Fix tiles (200-s1.s1)

- 8x8 pixels, 4 bits per pixel, 32 bytes per tile (4,096 tiles in 128 KiB).
- Bytes are grouped by column pairs: 16-23 = columns 0-1 of rows 0-7, 24-31 =
  columns 2-3, 0-7 = columns 4-5, 8-15 = columns 6-7. Low nibble = left pixel.
- Code: decodeFixTile / encodeFixTile.

## Colours

- Hardware colour word: bit 15 dark, bits 14/13/12 = red/green/blue low bit,
  bits 11-8 red bits 4-1, 7-4 green, 3-0 blue. So 5 bits per channel plus a
  shared dark bit (an inverted sixth low bit). neoWordToRgb gives an 8-bit
  approximation.
- Palette RAM holds 256 palettes of 16 colours; a sprite tile's palette comes
  from the high byte of its attribute word.

## Palette bank (0xAD730)

- 767 palettes x 16 colours, 4 bytes each {R, G, B, 0} with channels 0-31.
- The game converts a colour to a hardware word through a 32,768-entry lookup
  table at 0xBA030 indexed by (R << 10 | G << 5 | B). bankPaletteWords uses the
  same table so colours match the game exactly.
- Palette request lists: {u16 hardware slot, u16 bank index} pairs ended by
  0xFFFF (readPaletteRequestList). HwPalettes builds a palette RAM image from
  such lists.

### Palettes used for hole maps

- Two lists fill slots 0x10-0x3A during a round (checked by dumping palette RAM
  in MAME during the attract rounds on all four courses):
  - 0x57A24 is loaded when a shot is launched; the overhead ball-flight view
    draws the hole map with it. These are the colours of the top-down map art
    (terrainPalettes()).
  - 0x57AD2 is loaded at shot setup for the behind-the-golfer view, whose
    ground is built from different tiles (see terrain.md).
- Both lists are the same for every course, so hole-map colours are shared by
  all four courses. During flight a small actor (0x7A040)
  animates the water: it keeps reloading slots 0x11, 0x13, 0x14, 0x15, 0x17, 0x32,
  0x33 and 0x3A from five phases of short palette lists (0x7A45C-0x7A55F), so those
  slots shift slightly while the ball flies; the editor uses the base list.
- Course-specific colours live elsewhere: slots 0x28-0x2B (backdrop, from the
  table at 0x612B4) and 0x40 upward (objects and scenery).
- Hole directory entries (course tables at 0x57B44, 24 bytes each) also carry
  palette bank numbers at +0x0A, +0x12 and +0x16 next to their frame pointers.
  These seem to go with the per-hole preview frames; the course-format work
  should confirm this.

## Frame bank (0x88000-0xAD730)

- 4,444 frames packed back to back (the parser checks that the last one ends
  exactly at 0xAD730).
- Frame: u8 part count, u8 flags (bit 0 h-flip, bit 1 v-flip, XORed with the
  drawing actor's flips). Each part: s16 x, s16 y, u8 columns, u8 rows, then
  columns * rows u16 tile numbers, column-major. A part is drawn as `columns`
  hardware sprites side by side, each a strip of `rows` tiles.
- y follows the hardware sprite convention (it counts upward), so a part's top
  edge on screen is at -y relative to the actor's position. x counts right.
- Tile words are tile numbers 0-0xFFFF; the palette is chosen by the drawing
  actor, not by the frame.
- The sprite renderer at 0x878 also has a scaled path (actor field +0x0E not
  0xFFFF); renderFrame draws unscaled. Flips are drawn by mirroring the whole
  frame, which is close to but not exactly what the hardware path does.

## Tools

- tools/render-gfx.ts (local only) writes all 72 hole maps, their surface maps,
  the palette bank, the terrain tile range, the fix font and a frame sample to
  local/renders/. Run with: NTM_RENDER=1 npm run test:local -- gfx-render.
