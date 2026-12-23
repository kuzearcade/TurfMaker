# Ball physics (src/core/physics)

A TypeScript port of the game's shot code. It uses 16.16 fixed point and the same operation order
as the game. Every table is read from the user's ROM at runtime (addresses below). There are no
numbers copied from the ROM in the repository.

## Units
- Ball record position: 16.16 **yards**. Map units = (pos * 4) >> 16 (16 per cell, 4 per yard).
- Velocities are per 16 frames: each frame adds v >> 4 to the position.
- Angles are 12-bit (0x1000 per turn). sin/cos come from the quarter-wave long table at 0xF78
  (routine 0x277E; sin = cos(a + 0x400)).
- The multiply helper (0x2844) multiplies the magnitudes, truncates, then applies the sign.

## Frame driver (0x5AD44)
- When the ball is airborne:
  1. Integrate (0x7446): x, y, z += v >> 4.
  2. Run the landing check (0x76BC).
  3. If the ball is still airborne, run the airborne update (0x75AA).
- When the ball is rolling (record bit 0), the roll step (0x95AA) runs. The recordings show
  that the frame's friction is applied before that frame's position step.
- Motion is over when record bit 1 is set.
- On the ball actor's first tick only the velocity is updated.

## Launch (0x4CBE)
Inputs:
- golfer (player record +1) and bag slot (0x106FDE)
- power (0x106FE6) and accuracy (0x106FE8; 0x11 is dead centre)
- curve (0x106FE4; 4 is straight)
- wind direction and strength (0x106FE2 / 0x106FE0)
- aim unit vector and lie (0x106FD6)

Per-golfer tables (each is a pointer table indexed by golfer):

| Table | Contents |
| --- | --- |
| 0x5330 | launch angle words |
| 0x5410 | base speed longs |
| 0x5038 | accuracy error pairs, 8 bytes per club |
| 0x55B2 | power factor longs, indexed by power >> 1 |
| 0x5C2A | putter power factors, indexed by power (not per golfer) |
| 0x5E16 | launch scale pairs: pointer list by (sub-index + lie), then {word a, word b} per club; value = (w << 16) >> 10 |
| 0x8318E | bag display records {distance * 4, club type} |

Formulas:
- Horizontal speed = -cos(angle) minus the accuracy error, times 64, then multiplied by base,
  power factor and scale A. Then vx = aim.x * speed and vy = aim.y * speed.
- Vertical speed = sin(angle) plus the accuracy error, times 64, then multiplied by base, power
  factor and scale B, then halved.
- Roll and side spin come from curve and accuracy. Lift is clamped at 0. Wind = sin/cos(dir << 8)
  times strength.
- On the tee the ball starts slightly raised. The recordings show 0x25C0 for the driver and
  0x3580 for an iron. Where this height comes from is not decoded; ShotInput.teeHeight can set it.

## Airborne (0x75AA)
- Drag 0x1D0 pulls the horizontal velocity toward the wind.
- The wind weight is 0 near the ground and ramps up to full at 32 yards.
- Side spin is applied across the direction of travel.
- Lift decays by the drag factor. Gravity is 0xA000 per frame.

## Landing (0x76BC)
- Contact is found with a 16-step sweep, like 0x7EBA.
- The bounce direction comes from the terrain byte (0x5933E). On sloped art cells the ball is
  reflected about the slope normal (0x7C78); otherwise vz is negated.
- The surface class comes from the surface rule (src/core/gfx surfaceAt). Its row of the surface
  table at 0x7346 holds {landing scale, restitution, spin bite, roll friction}. The landing scale
  multiplies vx, vy and spin; the restitution multiplies vz.
- On flat ground the roll-spin transfer runs (0x7A22).
- The rest of the frame then runs with the new velocity (0x8076).
- The ball starts rolling after 5 bounces or once vz <= 2.0. Bounces on surface 8 (hard) don't
  count toward the 5.

## Ground height (0x5929A / 0x460A)
- Type-6 mound points: height 0x100 within 0x80 units, falling to 0 at 0xA0 units.
- Water band: -0xD55 inside the band's y range (except cell 0x12AF).
- Converted to yards as (h << 16) >> 6. A mound peak is 4 yards.

## Roll (0x95AA) and putting
- Each frame multiplies the velocity by the surface's roll friction. When putting off the green,
  0.75 is used instead.
- On sloped art cells a push of 0x2000 is applied along the slope direction.
- On the green the slope byte (0x981A, table 0x9862) adds a force along its direction. The force
  magnitude comes from the word table at 0xB062.
- The ball stops when |vx| and |vy| are both <= 0x4000.
- The cup capture is simplified. The game's below-plane putt path (0xB6A0) and cup check
  (0x9766) are not ported: the port holes the ball when it is within 0.75 yd of the pin
  (1.5 yd when putting) and slower than 3 yd per 16 frames.

## Approximations
- Obstacles: the actor collision bands (0x8662, via collisionFor) are tested against the ball.
  A hit reverses and quarters the horizontal velocity. The game's exact response codes are not
  ported.
- Penalties are handled by the playtest Round, not the per-frame code:
  - surface 6 (water hazard): +1 and a drop at the water's edge;
  - surface 7 (sea/band) and 5 (out of bounds): +1 and a replay from the previous spot.
- The random bounce on surface 8 in map class 0x1280 uses Math.random.

## Validation against MAME
tests/local/physics.local.test.ts replays two shots recorded with tools/mame (headless and
muted). The recordings are local/a15/scripts/shot.ntmh and shot3.ntmh. Each one dumps the ball
record 0x102C38 and the shot variables at launch, and WATCHes x, y and z every frame. The test
seeds the port from the dumped inputs and compares every frame.

| Shot | Frames | Max error | End error |
| --- | --- | --- | --- |
| USA 1, driver, power 0x11, accuracy 0xC, wind 2 | 164 | 0.003 yd | 0.003 yd |
| USA 3, slot 9, power 0x14, accuracy 9, wind 4 | 118 | 0.001 yd | 0.001 yd |

Launch vz, roll and wind match exactly. Both shots were straight (curve 4) on flat ground, so
slope bounces, spin bends, tree hits and putts are ported from the disassembly but have not been
checked against MAME frame by frame.
