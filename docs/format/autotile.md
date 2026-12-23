# Terrain auto-tiling (src/core/autotile)

Users paint *surfaces* (fairway, rough, green, bunker, water, ...); the engine
chooses terrain words whose shapes and art match, like the original courses.
Everything it knows is computed at runtime from the user's ROM; no learned table
is stored in the repo.

## Data built at load (TileSet, ~0.3 s)

- Word set: every terrain id used by the 72 original holes (about 3,900 ids).
- Per word: its surface at every pixel (surfaceAt, docs/format/terrain.md), the
  two surfaces it mixes (a, b), per 2x2-pixel block the number of pixels of
  surface a (8x8 blocks per cell), the surface and colour of the pixels on each
  edge, and its four green slope bytes.
- From the original maps: how often each word is used (overall and per course)
  and how often each pair of words sits side by side (horizontally/vertically),
  plus for each word and side the 12 most common neighbours.
- Words allowed for automatic choice: ids below 0xD00 except 0 (0 is the hidden
  outer frame), plus the sea fills 0x12B0-0x12BF. Bridges, rocks, cliffs and the
  free-form art pages (0xD00 and up) are pictures, meant for a stamp tool.

## Targets

- Surface target: 8x8 samples per cell (one per 2x2 pixels), each a surface code.
- Slope target: 2x2 per cell (the game's slope quadrants), raw slope byte.
- Both start out as what the current words already are, so painting only changes
  what the brush touched.

## Solver

For each cell in the region: candidates are uniform words of the main target
surface, two-surface words for the two main surfaces, the current word, and,
during the sweeps, the words the originals put next to the current neighbours.
Cost = surface pixels that disagree with the target + a usage prior (per-course
style or all courses) + slope mismatch (green) + seams with the 4 neighbours.
A seam costs for surface changes the target does not ask for, and for colour jumps
between pixels of the same surface (scaled by the originals' average). Pairs
the originals actually use get a bonus. Three or four sweeps of iterated
conditional modes over the top 16 candidates per cell. Flag bits (0xE000) of the
old word are kept. Cells within 2 of the map edge are never written; the game
keeps its outer frame of id 0 there.

## Painting API

- TerrainPainter(ts, info, grid): paintCircle (round brush, fractional centre and
  radius, in cells), paintCells (rectangle tool), fill (flood fill by surface),
  paintSlope (direction 0-15, strength 0-3), resync (after outside edits),
  style ('mix' or course 0-3).
- Painting a green adds a fairway collar (0.75 cells) where it would touch rough,
  heavy rough or out of bounds, as on the originals (option collar).
- A 3x3 majority filter rounds square corners (option smooth, default 1 pass).
- createSurfacePainter(ts, info) (editor-adapter.ts): one painter per editor hole,
  writing through a callback so the UI can record undo steps.
- buildRomTileSet(p1, c1, c2) builds everything from the user's ROM.

## Results on the originals (re-solving all 72 holes from their surface maps)

- 98.5% of cells get exactly the same 16x16 surface mask as the original (98.2-98.7%
  per course); 99.9% of 2x2-pixel samples match; 99.7% of green cells get the
  original's slope bytes; 82% of cells get the very same word (the rest are
  equivalent words with different art).
- Colour seams between same-surface pixels average lower than the originals'
  (the solver prefers clean joins over texture variety).
- Speed: about 0.3-0.6 s to solve a whole hole; a 5x5-cell brush dab takes about
  7 ms on average (9 ms at the 95th percentile), and a 9-cell dab about 16 ms.

## Known limits

- A cell can only mix two surfaces. Where three meet in one cell (e.g. a bunker
  touching a green and its collar), one gets a straight cut along the cell edge.
- Thin features below about 2 pixels (cart path lines) follow the 2x2-pixel samples,
  so drawn paths can show small steps; a dedicated path tool would do better.
- Painting a uniform slope over a large area repeats the slope art, giving a
  visible grid; the originals use gradients.
- Picture words (cliffs, bridges, waterfalls, sea cliffs) are not chosen automatically.

## Local evaluation

NTM_AUTOTILE=1 npm run test:local -- autotile (add NTM_AUTOTILE_RENDER=1 for
side-by-side PNGs in local/a9, NTM_AUTOTILE_STYLE=mix, NTM_AUTOTILE_HOLES=n,
NTM_AUTOTILE_W='{"slope":8}' to try weights). Code: tools/autotile-eval.ts.
