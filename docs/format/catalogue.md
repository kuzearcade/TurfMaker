# Game asset catalogue

The editor's palette of terrain, objects and themes from all four courses. It is built at
runtime from the user's own ROM (src/core/catalogue, src/ui/real-ports.ts); the repository holds
only the rules for building it.

## Ids (stable, used in .ntmcourse.xml)
- game:<course>/obj/<hex type> — a hole object, listed under the course it comes from (the same
  form src/core/bridge writes for original holes). Ids for any course/type pair resolve, even if
  that course never used the type. <course> is usa, germany, japan or australia.
- game:terrain/fill/<surface> — the solid brush for a surface (fairway, rough, heavy-rough, green,
  out-of-bounds, water-hazard, water-out, hard, bunker).
- game:terrain/w/<hex word> — any single terrain word.
- game:theme/<course> — that course's backdrop and palettes.
- game:special/tee, game:special/pin, game:special/mound — markers the editor manages itself.

## Terrain brushes
- Every word used by the 72 original holes is counted per course and described with the game's
  own surface query (all 256 sub-cell points), so each brush knows which surfaces it contains
  and which courses use it (its palette tab: a single course, or "shared").
- Solid brushes: for each surface, the most used word whose whole cell is that surface (words
  with bit 0x2000 are skipped in favour of the plain word). The out-of-bounds fill (word 0x390 in
  this ROM set) is the eraser value. The tee box has no solid word: the game draws the tee pad
  with separate stamps.
- Families, by word range: below 0x400 edges and shapes (two surfaces picked by bit masks) or
  solid fills; 0x400-0x4FF green edges; 0x500-0xAFF green cells with slopes; 0xB00-0xB7F heavy
  rough shapes; 0xB80-0xC7F bunker shapes; 0xC80-0xCFF cart paths and sidewalks; 0xD00-0xFFF
  free-form art; 0x1000-0x127F bridges, rocks and cliffs, with 0x1080-0x10FF water features and
  waterfalls; 0x1280 and up sea cliffs and shore (Australia).
- The palette lists the 24 most used pieces of each family; every other word is reachable with
  the eyedropper (brushForTerrain creates an entry on demand).
- Terrain looks the same in every course slot: the overhead map palettes (list at 0x57A24) are
  shared by all courses (see graphics.md).

## Objects
One entry per (course, type) for the types each course's holes use; types no original hole uses
(the water sparkle) are listed under USA. Names, behaviour, sprites and collision rules are in
objects.md. Records of types 3, 6 and 7 (flag, mounds, tee) come with original holes but are
managed through the editor's tee, pin and mound markers.

## Themes
The round screen picks a backdrop and a palette request list by course index from the 4-entry
table at 0x612B4 ({u32 cell map, u32 palette list}). A backdrop map is 32 columns by 6 rows of
{u16 tile, u16 attribute} stored column by column; the attribute's high byte is the palette slot
and bits 4-7 extend the tile number. The theme entry carries both pointers, the decoded palette
list and the course's tree type; its thumbnail is the backdrop drawn at runtime.

## Previews
Thumbnails and map drawing render ROM tiles at runtime: terrain words through the terrain tile
rule (graphics.md), objects through their frame and palette bank, themes through the backdrop
map. Nothing is cached outside the page.
