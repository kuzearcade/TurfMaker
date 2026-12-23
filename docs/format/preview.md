# Perspective preview and playtest (src/core/preview, src/preview)

There are two renderers:
- **FaithfulViewRenderer** (faithful.ts, gameview.ts, machine.ts, cpu68k.ts, lspc.ts) shows the
  behind-the-golfer view exactly as the game draws it. It runs the game's own routines from the
  user's P-ROM in a small 68000 interpreter and draws the resulting sprite RAM.
- **PerspectiveRenderer** (view.ts) is the older calibrated approximation. It is still used by
  `renderHoleView` (artgen) and by the playtest panel while the ball is in flight.

No game code, data, graphics or palettes are stored in the repository. All of them come from the
user's ROM at runtime.

## How the game draws the round view (what the faithful renderer reproduces)

### Inputs
The view is built by the hole-screen actor 0x61304. Before it runs, the game has set:
- player record pointer `*0x107076` (record at 0x107004), with ball x/y as 16.16 at +4/+8 and
  ball height at +0xC;
- hole block pointer `*0x10707A`;
- course 0x10D4B8 and hole 0x10D4BC;
- pin 0x10D4C2/C4, plus 16.16 copies at +4/+8;
- water band y range 0x10D4D2/D4 (0xFFFF when there is none);
- tee 0x10D4D8/DA (from the type-7 lookup 0x5A3A6);
- mound list 0x10D4AE (0x5926C) and tree type 0x10D4C0 (0x5A182);
- lie 0x106FD6 (4 tee, 0 fairway, ...);
- ground-chain sprite bases 0x10D606 = 0 and 0x10D608 = 0xC4;
- aim unit vector c/s at 0x10EB9C/0x10EBA0 (0xBD3C normalises target minus ball);
- view angle 0x107080, equal to atan2(c, -s) in 1/4096 turns;
- nearest mound 0x10EB7E (0x621EC). This runs only when the ball height is non-zero, that is,
  when the ball sits on a raised tee mound.

The ball height is ground_height_query 0x5929A at the ball position:
- 0x100 on top of a mound, sloping to 0 at 0xA0 from its centre;
- a fixed negative value inside the band.

### Build steps
0x61304 runs its build steps in order (step marker at 0x10EB92):
- outline transform: 0x62A4A;
- extents at three depths: 0x62AD6/0x62B06;
- rough base: 0x62A06;
- table B base when a mound is near: 0x6219A;
- cliffs: 0x61652;
- fairway blocks across the extent columns: 0x626C0;
- edge pictures: 0x620F8 via 0x62830;
- band-0 streams: 0x659C0;
- backdrop blit and palettes: 0x63F2C;
- tee pad: 0x61864;
- palette remap: 0x63638;
- green, bunker and pond stamps: 0x62CE2;
- table B upload: 0x62156.

The result is two {tile, attr} tables of 56 columns by 9 bands:
- A at 0x10D996, the far layer;
- B at 0x10E176, the near layer when a mound is close.

They are shown as two 32-sprite sticky chains, sprites 1.. and 0xC5..
- Table column (c+28) mod 56 maps to VRAM column c, so screen x 160 is about table column 28.
- Rows 0-5 of chain 1 hold the backdrop.

### Children and object actors
Then the build spawns its children:
- 0x6367E sets up the raster: the scroll table 0x10D730, the timer values and the timer IRQ
  handler (pointer at 0x102EA8, 0x63B5E for courses 0-1, 0x63D94 for 2-3).
  - The handler changes SCB4 x of sprite 1 every 2 lines, swaps the chains and shows the water
    texture rows.
  - Its per-frame part 0x63816 registers the vblank copy 0x63828 (shadow 0x10D62C to 0x10D730)
    and accumulates the turn shear (0x638D4).
- 0x63F86 steps the band rows and the ring.

The marker spawner 0x62450 then creates the object actors:
- trees, flag, palms, tee markers, the far-green picture, through the scene actor 0x6784E;
- they come from the 0x10E95C list of visible objects.

Each actor:
- allocates a palette slot (0xB9A22, slots 0x40+);
- queues its frame through 0xF08 into the sorted sprite list at 0x1020A2.

The list builder 0x788 writes SCB1 directly and buffers SCB2-4; the vblank upload 0x5D8 applies
the buffer.

### Turning the aim
Turning does not rebuild the ground. While the stick is held:
- the angle moves by the turn rate 0x106FEA (±1 or ±2 per frame);
- 0x638D4 adds per-row deltas to the scroll shadow (a shear);
- the ring step streams backdrop columns;
- the actors slide by their +0x48 speed.

The view rebuilds (toward the pin) only when the ball comes to rest after a shot.

### Video chip details used by the drawer (lspc.ts)
- Sticky chains, 512-line y wrap and the more-than-0x20-rows rule.
- Horizontal shrink patterns.
- Vertical shrink: with shrink value z, the z+1 shown source lines are those whose bit-reversed
  index XOR 0x11 is at most z, in ascending order. This exactly matches the selection MAME takes
  from the BIOS lookup ROM, which we do not need.
- The left and right 8 columns are blanked.
- Colours use the MAME ladder: per channel the 5 bits weigh 8, 14, 30, 65 and 138, and the dark
  bit takes off about 3.

## How the faithful renderer works
`buildGameView(p1, input)` (gameview.ts):
- clears an emulated machine (64 KiB RAM, VRAM with its address/modulo ports, palette RAM, timer
  registers);
- serialises the hole block into RAM with a 1x1 map (the builders read the decoded map shadow at
  0x1070A2 instead) and sets the inputs above;
- runs the game's own loaders and 0x61304, the two children and one frame of every object actor,
  then 0x788 and 0x5D8;
- `runRasterFrame` replays one frame of the timer interrupt (384 clocks per line, 264 lines,
  rows = line - 40) and records the mid-frame VRAM writes with the row they take effect on.

Some routines are stubbed:
- palette request lists (0xB9BDE) are applied directly;
- the actor wait/kill helpers return;
- the vblank-function registration is recorded.

`viewAngle` replays a turn frame by frame.

`new FaithfulViewRenderer(p1, tiles).render(coreHole, { course, holeNumber, ball, target, aim,
pin, lie, band })` returns the 320x224 image.
- `target` is what the ground was built toward, normally the pin.
- `aim` is the current aim in radians. When it differs from the target, the turn is replayed.
- It takes about 10-100 ms per view in Node.

For editor holes, `previewCoreHole(p1, modelHole)` (adapt.ts) runs the export bridge with
scene3d regeneration (mode 'auto'). The preview therefore uses the same outline, crossings and
stamps an export would write. Custom user/pack objects are left out, because the game code only
knows its own types.

## Accuracy (tests/local/preview-gameview.local.test.ts)
Pairs were made against MAME captures (local/a25/*.ntmh, headless and muted). The metric is the
share of course pixels whose summed RGB difference is under 48. HUD, minimap, gauges and the golfer
are masked out, because the preview draws the course only.

| Capture | Close pixels | Mean abs diff |
|---|---|---|
| USA 1: tee, mid-fairway, second shot | 99.2% | 0.56 |
| USA 1 after turning the aim | 96.9% | 2.76 |
| Japan 3 tee (river, tee mound) | 97.6% | 0.87 |
| Japan 3 near the green | 98.7% | 0.64 |
| Custom painted hole (pond and bunkers, regenerated lists): tee | 97.4% | 1.55 |
| Custom painted hole: two fairway positions | 99.2% | 1.14 |
| Australia 16 (sea) | 78-88% | 8.6-12.3 |

Remaining differences:
- Animation phase: cloud drift and the Australian sea texture move with time. The preview shows
  one fixed phase.
- After a turn, object sprites can sit a pixel or two off, because the game accelerates the turn
  rate while we replay a constant rate.

## Approximate renderer (view.ts)
- The overhead terrain art is projected per pixel with a pinhole camera (GAME_CAMERA: horizon 75,
  focal 224 px, eye height 6, 13 units behind the ball). This was fitted to one MAME snapshot.
- The backdrop scrolls 512 px per turn.
- Objects are billboards scaled by 1/depth.
- Ground colour and texture, heights and the water band are not those of the game.

## API
- `new FaithfulViewRenderer(p1, tiles)`:
  - `.render(coreHole, request)` returns an RgbaImage;
  - `.last` holds the emulated state: VRAM, palettes, raster writes, actor count and errors.
- `buildGameView(p1, input, { machine?, maxTurn? })` is the lower level.
- `new PerspectiveRenderer(p1, tiles)`: `.render(hole, eye, angle16, opts)`,
  `.eyeForBall(ball, angle16)`, `.backdrop(course)`, `.sprite(type)`.
- `renderHoleView(p1, hole, cameraFrom, angle, size, { tiles, theme?, pin?, ball?, renderer? })`
  is the artgen entry point (approximate renderer). Its API is unchanged.
- Adapters:
  - `playHoleFromModel(modelHole, p1?)`: with p1 it also fills `core` for the faithful view;
  - `playHoleFromCore(coreHole, course)`;
  - `previewCoreHole(p1, modelHole)`;
  - `worldFor(p1, playHole, pin)`.
- `Round` (round.ts) holds the playtest logic.

## Mounting the playtest panel
```ts
import { mountPreview, previewPortsFromRom } from './preview';
const handle = mountPreview(containerEl, previewPortsFromRom(romSet), modelHole, { slotCourse: 0 });
// later: handle.setHole(otherHole); handle.destroy();
```
- The panel shows the top-down map with the aim line and the ball path, the 320x224 view (scaled
  2x by default) and the readouts.
- With `view: 'game'` (the default) the ball-at-rest view is the faithful one, built for the slot
  course (`slotCourse`). Turning the aim replays the game's turn. While the ball is in flight,
  and for holes that cannot be exported yet, the approximate view is used.
- The View button toggles between the two renderers.
- Keys: Left/Right aim, Up/Down club, Q/E curve, Space for power then accuracy, R restart.
