# The behind-the-golfer 3D view: which hole data drives it

The 3D view is not rendered from the terrain map. When a hole starts, `hole_screen_build` (0x61304)
builds the picture from three hand-made lists in the hole block plus the object list, and the terrain
map is only consulted for the lie under the ball. So a map edit alone leaves the 3D view showing the old
hole (this is why sand "stayed" after A19 painted bunkers away). The editor therefore has to regenerate
these lists from the terrain: `src/core/scene3d`.

Units are map units (16 per cell, 4 per yard); y grows from the green (top) towards the tee.

## What drives what (proven in MAME)

Each item below was confirmed by patching one list of an otherwise unchanged ROM and comparing headless
MAME snapshots of the tee view and of the second shot (scripts and images in `local/a23`, not committed).

| Data | Hole block | What the 3D view does with it | Experiment |
|---|---|---|---|
| **Fairway outline** (`cupGrid` in `src/core/course`) | +0x0E list of {x, y} words, bit 15 of y = flag, ended by two zero words, at most 50 points | Polygon of the fairway. The far fairway/rough boundary bands near the horizon are drawn from it. An empty list makes `hole_screen_build` skip its outline steps (0x62A4A ... 0x61F54, incl. `extent_runs_draw` 0x659C0). | Narrowing the polygon to a 64-unit strip changed only the far fairway bands (USA 1: ~260 px at the tee, ~2.8k px at the second shot); emptying it likewise. |
| **Outline flag** (bit 15 of y) | same | Set on edge points whose outside is water rather than rough/out of bounds. 479 of the 503 flagged points in the originals have water as the first non-playing surface outward; 1810 of 1884 unflagged ones have out-of-bounds. | Data analysis (72 holes). |
| **Water crossings** (`markers`) | +0x0A list of {a, b} y ranges, ended by 0xFFFF | Each entry is a stretch of water across the line of play. `distance_marker_scan` (0x61B16) finds the crossing(s) ahead of the ball (compares the ball y with a/b) and the view draws them as water bands across the screen; objects lying inside the band are hidden while it is drawn. | Removing Japan 3's single entry (400..592) removed the river band at the horizon. |
| **Green stamp** (object type 0) | object list | `green_object_scan` (0x62CE2) draws a prefab green picture, scaled by distance, at this position. The position also aims the view (moving it changed the whole tee view and the shown distance). | Moving it by (+0x40, +0x30) changed ~11.5k px at the tee and ~39k px at the second shot. |
| **Bunker stamps** (object type 1) | object list | Same scan; a prefab bunker picture per object (drawer 0x63244, picked by distance; the close-up variant is the big sand bed seen when the ball lies near it). Not shaped by the map. | Moving USA 1's six type-1 objects to a corner removed the sand bed from the second shot (24.7k px) while the map still had the bunkers. |
| **Pond stamps** (object type 2) | object list | Prefab round pond picture (drawer 0x634A0). Used only for the 128x128 round pond terrain prefab. | Data analysis: all 10 type-2 objects sit on a 128x128 round water blob; no other water has one. |

Object flags: bit 2 is set on every stamp; bit 4 selects an alternate palette for the stamp; bit 3 an
alternate draw buffer (on greens it comes with a y position 4 units off the 16-grid). The generator
copies flags from the record it replaces and defaults to 0x14 (green, pond) / 0x04 (bunker).

Other things in the view are not hole-list driven: trees and other actors come from the ordinary object
records (`marker_actors_spawn` 0x62450), the backdrop from the round theme, sunken bands and cliffs
from the per-course tables in `src/core/course/special.ts`.

## How the originals relate to the terrain

Analysis of all 72 holes (surface classes via `src/core/gfx/surface.ts`, sampled every 4 units):

* **Green stamp** = centroid of the largest green area, rounded to 16: 65/72 exact; the other 7 are the
  bit-3 greens, 4 units off.
* **Bunker stamps** = one per connected bunker area (≥ 4 samples), at its centroid rounded to 16: 187
  stamps vs 187 areas, 186 matched within 16 units (one original area has none, one has two copies).
* **Pond stamps**: the 10 round-pond prefabs, at the prefab centre.
* **Outline** = for each 16-unit row with fairway: its leftmost and rightmost fairway sample. Order: top
  centre, left edge downwards, bottom centre, right edge upwards; then thinned. Holes without fairway
  (par 3s with only green/tee) have an empty list: 72/72 agree on empty vs not.
* **Crossings** = hand-picked; the best rule found is "water lies across the line of play and fills at
  least 40% of the row".

## The generator (`src/core/scene3d`)

* `buildSurfaceGrid(hole, surface)`: surface class per 4x4-unit sample.
* `fairwayOutline`: the per-row extents above, ignoring fairway specks under 16 samples; each edge chain
  is thinned with Douglas-Peucker (tolerance raised from 3 units until the whole polygon fits in 50
  points); a change of flag always keeps a vertex.
* `waterCrossings`: the line of play runs from the green stamp through the middle of every row's
  fairway/green/tee extent (interpolated over rows without any) to the tee. A 16-unit row is wet when
  water covers most of a 9-sample window on that line AND at least 40% of the row inside the map border.
  Wet rows are merged (one-row gaps bridged); ranges shorter than 32 units and rows past the tee are
  dropped; round-pond prefabs are excluded (they get a stamp instead).
* `stampObjects`: types 0/1/2 as above. `generateScene3d` puts them where the first old stamp record
  was; every other object record keeps its order and content.
* `romSurfaceFn(p1)`: the game's own surface lookup, cached per terrain id.
* `scene3dSignature`: fingerprint of terrain + stamp objects.

### Validation against the originals (`tests/local/scene3d-validate.local.test.ts`)

| Item | Result |
|---|---|
| green stamps | 65/72 identical, 7 within 4 units |
| bunker stamps | 186/187 within 16 units, 187 generated |
| pond stamps | 10/10 |
| outline empty / non-empty | 72/72 |
| outline points within 8 / 16 units of the generated polygon | 97.7% / 99.1% of 2387 |
| outline flags (nearest generated vertex) | 97.3% |
| crossing lists | 44/72 identical, 54/72 within 48 units; the rest are designer choices (water behind the green listed on some holes but not others, open sea beside Australian holes) |

### Validation in MAME

Every original course re-exported through `exportZip` with regenerated lists, compared with the same
export using the original lists (tee view and second shot):

* USA 1, Japan 3, Japan 13, Germany 5: identical at the tee; USA 1 second shot 193 px (far fairway
  band edge), Japan 13 second shot ~5.6k px (ground band shapes at mid distance; stamps identical). Japan 3 and Germany 5:
  pixel-identical on both shots.
* USA 8: 204 px at the tee, ~3.2k px at the second shot (far ground bands; the generated crossing list
  also drops the original's 32..96 strip behind the green).
* Australia 16 (sea crossing): the crossing ends 32 units nearer the tee than the original's (688..1088
  vs 704..1056 plus a thin 320..352 strip), so the sea band edge sits a few lines lower. Same picture
  otherwise.
* Edited hole (USA 1 with every sand cell painted fairway): with the old lists the sand bed is still
  drawn; with regenerated lists it is gone (~17k px). This is the case the generator exists for.

## Integration

`modelHoleToCore(m, { scene3d: { surface, mode } })` (src/core/bridge):

* without `scene3d`: unchanged behaviour (lists from `hole.extra`, objects from the model);
* `mode: 'regenerate'`: always regenerate; `'keep'`: never;
* `mode: 'auto'` (default): `originalHoleToModel` stores a fingerprint in `hole.extra['game.scene3d']`;
  a hole whose terrain and stamp objects still match it keeps its original lists (byte-identical
  export); edited holes and new holes (no lists) are regenerated; holes saved before fingerprints existed
  keep their lists.

`withGeneratedScene3d(coreHole, surface)` does the same for code that works on ROM holes directly.
The export pipeline turns it on by passing `scene3d: { surface: romSurfaceFn(rom.originalP1()) }` in
its bridge options.

## For the 3D preview

A faithful preview should draw what the game draws, from the same (generated) data, instead of
projecting the overhead art:

1. ground: rough colour everywhere; fairway colour inside the outline polygon; water bands across the
   whole view for each crossing range ahead of the ball, and water beyond outline edges whose flag is
   set;
2. stamps: a generic green / bunker / pond picture per type 0/1/2 object, scaled by distance and placed
   with the camera projection in `preview.md` (they are prefabs, not shaped like the map);
3. actors (trees etc.) from the ordinary object records, as now.

Feeding the preview `generateScene3d` output keeps preview and game in step for edited holes.
