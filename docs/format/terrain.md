# Terrain: map words, map art and surfaces

Our own description of how a hole map word turns into a picture and into a
playing surface. All tables mentioned are read from the user's ROM by
src/core/gfx/terrain.ts and src/core/gfx/surface.ts.

## Map layout

- A decoded hole map is width x height words (width/height in cells from hole
  header +0x12/+0x14), stored column-major: cell (x, y) is word x * height + y.
  One cell is 16 x 16 map units, and 16 x 16 pixels in the overhead view.
- map_cell_query (0x59312) indexes the RAM copy at 0x1070A2 exactly this way:
  (x >> 4) * rows + (y >> 4).
- The low 13 bits are the terrain id. Bit 13 (0x2000) is set on some cells in
  every course; the tile and surface code masks it off, so it is a flag used by
  something else (not yet identified; likely height or object related).
- Original holes are 38-70 cells wide and 54-199 cells tall, at most 11,115
  cells.

## Map art (overhead view)

- The course strip renderer (0x598F8) turns each map column into a hardware
  sprite column and each word into one 16x16 sprite tile, via
  terrain_tile_convert (0x59972):
  - tile number = 0x5000 + id (13-bit id, so tiles 0x5000-0x6FFF at most);
  - attribute (palette in the high byte):
    - ids below 0xD00: palette 0x17 for ids where (id & 0x1F9F) = 0x90, else a
      word from the 26-entry table at 0x599D2 picked by id >> 7 (palettes
      0x10-0x21; ids 0x700-0xAFF alternate between two green palettes);
    - ids 0xD00-0xFFF: palette = byte table 0x58D18[id & 0xFF] + 0, 2 or 4 for
      the 0xD00/0xE00/0xF00 pages;
    - ids 0x1000-0x127F: full attribute word from the table at 0x58E18 (can set
      flip bits);
    - higher ids: fixed attribute 0x3A00.
- This is what the overhead ball-flight view shows (confirmed by dumping sprite
  VRAM in MAME during a flight: the visible columns use these tiles and
  palettes). renderTerrain draws it unscaled with the overhead palettes
  (graphics.md).
- Terrain tiles and map palettes are global, not per course, so any id from any
  course draws correctly in any course slot in this view.
- Id 0 (palette 0x10) fills the outer border; the camera never shows it, and
  its colours look like a placeholder.
- The behind-the-golfer perspective view does NOT use these tiles. Its ground
  is built from other tiles (ids from about 0x5010 up, palette slots 0x10+ with
  the perspective list) by the cell/perspective code around 0x659C0-0x65E80.
  The ground terrain there follows the surface classes, and the off-course look
  differs per course (desert in the USA course, grass elsewhere). A perspective
  preview will need that code worked out; it is still open.

## Ids seen in the original courses

- 3,920 distinct ids are used across the 72 holes (2,192-2,434 per course,
  1,096 used by all four courses).
- Range use by course (USA / Germany / Japan / Australia):
  - 0x000-0x3FF base surfaces, edges and shapes: 744 / 779 / 802 / 642
  - 0x400-0x4FF shapes with byte masks: 262 / 285 / 292 / 234
  - 0x500-0xAFF greens (slope cells, slope table at 0x9862): 588 / 602 / 558 / 615
  - 0xB00-0xB7F and 0xB80-0xC7F bunkers (round shapes, byte masks): 27-31 and 56-145
  - 0xC80-0xCFF cart path pieces: 52 in every course
  - 0xD00-0xFFF free-form art pages: 348-432
  - 0x1000-0x127F special art (bridges, rocks, cliffs): 0 / 173 / 195 / 124
  - 0x1280 and up: 1 / 0 / 1 / 90 (the Australian sea and cliffs)

## Surfaces (terrain_type_query, 0x5B980)

surfaceAt(p1, word, x, y) reproduces the game's point query inside a cell
(x, y in 0-15). Meanings, from the game logic, the landing table at 0x7346
(indexed by the same number) and from comparing surface maps with the art:

- 0 fairway, 1 rough, 2 heavy rough / tree area, 3 green, 4 tee (set by other
  code, never returned here)
- 5 out-of-bounds ground (the off-course area)
- 6 water hazard inside the hole (the ball is dropped nearby)
- 7 water / sea out of play (replay from the shot origin)
- 8 hard surface (cart path, bridges, rock: bouncy, little friction)
- 0xB bunker

How an id resolves:

- Each block of 128 ids has a pair {a, b} in the table at 0x5BAE2.
- Ids 0x090 and 0x190, id 0xB00, and ids with (id & 0xF0F) = 0x200 always give b.
- Ids with (id & 0x7F) = 0x10 or (id & 0x1F) = 0x11 always give a. These are the
  solid fills; e.g. 0x390 is the solid off-course fill.
- 0x400-0x4FF, 0xB01-0xB7F and 0xB80-0xC7F use 16x16 byte masks (tables at
  0x5BC98 / 0x5FC98 / 0x5DC98): mask index = (id bit 4 ? 0x1000 : 0) +
  (id & 15) * 256 + y * 16 + x, after one of four rotations chosen by
  (id >> 5) & 3. Non-zero gives a, zero gives b.
- Other ids below 0xC80 use sixteen 16x16 bit masks at 0x5B73A (shape =
  id & 15) with one of eight orientations (id >> 4) & 7 (swap and/or mirror
  x/y). A set bit gives b, a clear bit gives a.
- 0xC80-0xC9F give 8; 0xCA0-0xCFF give 8 or 5 by a quadrant bit of the id.
- 0xD00-0xDFF give 0, 0xE00-0xEFF give 1, 0xF00-0xFFF give 5.
- 0x1000-0x127F give 5, except 0x100D and 0x1080-0x10FF, which give 7.
- 0x1280-0x12AF give 8, 0x12B0-0x12BF give 7, and 0x12C0 and up give 8 or 7 by
  a quadrant bit.
- Quadrant bit index = (x < 8 ? 1 : 0) | (y < 8 ? 2 : 0).

The full game query also subtracts the ground height (0x5929A and 0x5B20C) from
y before the lookup, and returns 7 for points below the water level inside a
hole's water band (0x10D4D4). surfaceAt is only the per-cell part; height and
bands belong to the course model.
