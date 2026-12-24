# Hole randomizer

Code: `src/core/randomizer/` (no DOM), `src/ui/randomizer.ts` (dialog and ROM-backed inputs).
Tests: `tests/randomizer.test.ts` (synthetic), `tests/local/randomizer.local.test.ts` (real ROM, skipped
without it), `tests/e2e/randomizer.spec.ts` (editor).

## Contract

`generateHole(env, options)` returns a complete `Hole` plus its two planned routes, or throws
`RandomizerError`. The same seed, options and ROM data give the same hole in every browser: the random
source is integer-only and the geometry uses the same exactly rounded sine and arctangent as the artwork generator.

Nothing from the game is stored in the code. `RandomizerEnv` brings it in at run time: the club distances
of all golfers, the plain out-of-bounds word, the surface query, the auto-tiler, each course's tree, and
the editor's own checks.

## Steps

1. **Idea.** Par (given or drawn from the seed) and one of 14 archetypes: four par 3s (water carry, island,
   sand-ringed, creek and trees), six par 4s (bunkered landing area, dogleg, cape, creek at the green, split fairway,
   drivable) and four par 5s (double dogleg, round a lake, two creeks, split second shot).
2. **Layout** (`layout.ts`). Works in cells with the tee at the origin and play going up. All lengths are
   fractions of the clubs: the safe route uses the shortest-hitting golfer's two longest clubs, the bold
   route the reach of the longer-hitting half. Hazards are placed relative to the landing areas of those routes.
   Half of the layouts are mirrored.
3. **Route check.** Every shot is within reach, the safe route reaches the green in par minus one or
   fewer shots, and the bold route saves a shot or leaves a clearly shorter last one.
4. **Drawing** (`raster.ts`). Discs along smoothed centrelines into a grid of 8x8 samples per cell: water,
   rough, woods (heavy rough), fairway, creeks, green with collar, bunkers. Surfaces the game has no
   edge pieces for are kept apart by a ring of rough. Bunkers sit on whole cells because their
   pieces are 4x4 cells. The cart path uses only straight and 45 degree stretches.
5. **Trees, slopes, pins.** Woods first, then loose groups along the corridor. The first 28 and last 9 cells
   of each planned shot stay free of trees. Green slopes come from a small height field (front tilt
   plus humps); the eight pins are spread over the flatter parts.
6. **Ground check.** Landing areas must be mostly short grass with no water or sand close by.
7. **Tiles.** `SurfacePainter.layout` solves the whole map once. The cells of the cart path are solved a
   second time with weights that favour the drawn line over looks, otherwise thin diagonals lose pieces.
8. **Final check.** Tee, pins and landing areas are read back through the game's surface query, crowded tree
   views are thinned, and the hole goes through the Checks panel rules (map size, border, 45 records
   including 3D-view stamps, tree density, mounds, object order).

A failed step throws away the attempt and tries the next derived seed, up to 60 times. The first 20 attempts
keep the archetype. A hole with an error is never returned.

## Known limits

- Where fairway, rough and a creek meet, the bank gets a straight cut (two surfaces per cell).
- Only terrain the auto-tiler knows is used: no cliffs, bridges, waterfalls or custom assets. A cart path crosses a
  creek as plain path.
- Wind is not part of the route check.
