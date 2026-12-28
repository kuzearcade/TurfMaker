# Hole objects: types, sprites and collision

How the game turns the 6-byte object records of a hole (see course.md) into things on screen
and things the ball can hit. Everything here is read off the program code; the editor reads the
actual frame numbers, palette numbers and collision values from the user's ROM at runtime
(src/core/catalogue/objects.ts).

## Spawning
- hole_object_actors_spawn (0x2D8A) walks the object list once per shot. A record whose flag
  byte has bit 2 set gets no actor. Every other record gets an actor from the handler table at
  0x2DF8 (one long per type). Types 0, 1, 2, 6, 8, 0xB and 0xD have no handler (the table
  holds -1), so their records must have bit 2 set; otherwise the game would jump to a bad
  address. The editor reports this as an error.
- hole_object_in_view (0x2E34) keeps an actor only while its record is near the ball. The view
  window per type comes from a small extent table at 0x2CBA.
- An actor converts the record's map position to the screen. The flag (type 3) always uses the
  chosen pin position instead of its own x/y.
- Flag bit 3 means "stands on raised ground": the sprite is drawn 12 pixels higher (0x2F60), the
  height the ball is lifted by at full mound height, and the view behind the golfer uses the raised
  version of the green and bunker stamps. Collision ignores it (0x828A reads the plain position). In
  all 72 original holes the bit is set exactly on the records that stand at full mound height, so
  the export works it out from the mounds and overrides what the record says
  (src/core/course/height.ts). Without it the flag of a raised green is drawn 3 yards from the
  hole in the overhead view, and jumps to the right place in the green view, which does not use it.

## Types
| Type | Name in the editor | Drawn | Collision | Used by |
|---|---|---|---|---|
| 0 | Green marker (hole view) | no | no | all courses, one per hole near the green |
| 1 | Scenery marker (hole view) | hole-view screen only | no | all |
| 2 | Pin marker (hole view) | hole-view screen only | no | Germany, Japan |
| 3 | Pin flag and cup | flag + cup sprites, flag frame follows the wind (table 0x2D0A) | yes (shape 0) | all, always record 0 |
| 4 | Round tree | yes, drawn 14 units higher | course tree shape | Australia |
| 5 | Conifer | yes, drawn 14 units higher | course tree shape | Germany, Japan |
| 6 | Height mound | no | no (changes ground height) | all, at most 2 |
| 7 | Tee marker | yes; on water-crossing holes a second sprite (the rock under the tee) | no | all, exactly 1 |
| 8 | Overview pin marker | internal only, never in hole data | no | none |
| 9 | Water sparkle | animated twinkle driven by an actor script | no | none of the originals |
| 0xA | Palm tree | yes | course tree shape | USA |
| 0xB | Marker 0xB | no | no | Australia |
| 0xC | Large conifer with shadow | two sprites (tree 14 units higher + ground shadow) | yes (shape 0x10) | Germany, Japan |
| 0xD | Marker 0xD | no | no | all, four per course |
| 0xE | Rock pillar | yes, only when far enough up the screen | yes (shape 0x14) | USA, Japan, Australia (water-band holes) |

Types 0, 1 and 2 are the stamps of the pre-shot hole-view screen (green_object_scan 0x62CE2 picks
a stamp ladder for each: 0x63108, 0x63244 and 0x634A0). Types 0xB and 0xD only appear in the
hole-view marker list; their exact purpose is not settled yet.

## Sprites and palettes
Each handler loads a frame pointer into the actor (an instruction of the form move.l #frame,
($2C,a6), or lea for the rock pillar) and allocates a palette by bank number (moveq/move.w
#bank,d1 then a call to 0xB9A22). The editor decodes those two operands at these instruction
addresses:

| Type | Frame operand | Palette operand | Second sprite |
|---|---|---|---|
| 3 | 0x3190 | 0x3188 | cup 0x3220 |
| 4 | 0x30DA | 0x30E2 | |
| 5 | 0x30E8 | 0x30F0 | |
| 7 | 0x301C | 0x3014 | rock platform 0x304C (its own palette at 0x3042) |
| 0xA | 0x30F6 | 0x30FE | |
| 0xC | 0x30BE | 0x30B6 | shadow 0x3088 |
| 0xE | 0x2FE4 | 0x2FB0 | |

Palette bank numbers are global (they index the bank at 0xAD730), so every object draws with
the right colours in every course slot. A frame's part offsets are relative to the object's
point: the bottom of a tree sits on the record's x/y. In the overhead view one map unit is one
pixel, so a 16-unit map cell is one 16 x 16 tile.

## Collision
- The obstacle list (built by 0x7D96 each frame from the live actors) holds types 3, 4, 5, 0xA,
  0xC and 0xE. The ball test (0x821A) checks every listed object within 0xC map units (16.16)
  in x and y against a list of height bands {z low, z high, radius, response} (16.16 values,
  16 bytes each, ended by -1). The response (0..2) picks a handler from the table at 0x8656.
- The band list comes from the table at 0x8662, indexed by a byte offset: 0 = flag, 4 = round
  tree, 8 = conifer, 0xC = palm, 0x10 = large conifer, 0x14 = rock pillar.
- **Trees (types 4, 5, 0xA) do not use their own shape.** All three take the shape of the
  course's tree type in RAM 0x10D4C0, which hole_load copies from the word table 0x5A194
  (USA 0xA, Germany 5, Japan 5, Australia 4). A tree from another course keeps its own look but
  collides like the slot's own tree. If 0x10D4C0 is not 4, 5 or 0xA, the shape index is left
  undefined. The editor warns when a hole mixes tree types; the export may choose the slot's
  table value from the custom course's main tree type.
- The obstacle scan stops at the first type 4/5/0xA/0xC record past the ball (it compares y),
  which is why those records must be in non-decreasing y order.
