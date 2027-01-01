# Course and hole data format

Written from our own analysis of the program ROM (200-p1.p1, read in CPU order; see src/core/rom/p1.ts).
Addresses are 68000 CPU addresses in the fixed half of P1. No game data is reproduced here.
Code: src/core/course/. Local checks: tests/local/course.local.test.ts.

## Units and orientation
- Map cell = 16 map units. Positions in hole data (objects, pins, tee) are map units.
- 4 map units = 1 displayed yard (the HUD distance is the map-unit distance shifted right by two).
- The decoded map is column-major: cell (cx, cy) is at index cx * height + cy, matching the reader at 0x59312
  (x >> 4 times the row count, plus y >> 4). x runs across the hole (width, columns), y runs along it (height, rows).
  In the originals the tee is near the bottom (large y) and the green near the top (small y).

## Course directory and course tables
- 0x57B44: 4 longs, one per course slot (0 USA "G.CANYON", 1 Germany "WOODY", 2 Japan "FUJIYAMA", 3 Australia "SEASIDE"),
  each pointing at that course's table (originally 0x57B54, 0x57EE4, 0x580AC, 0x57D1C).
- A course table has 19 entries of 24 bytes, indexed by the 1-based hole number (entry 0 has the same hole pointer as hole 1 but
  different screen words). Entry layout (reader hole_record_load 0x5893A):
  +0 u32 hole data block pointer; +4 u32 frame pointer A; +8/+A u16 x/y; +C u32 frame pointer B; +10/+12 u16 x/y; +14/+16 u16 x/y.
  The frames/positions belong to the hole presentation screens (identity work, see identity.md); they are kept verbatim.
- 0x58988 (hole_par_lookup) reads par as byte +1 of a hole block, for holes 1..18 (anything else traps).

## Hole data block
All big-endian; pointers are absolute CPU addresses, so a block can be placed anywhere in the fixed bank if its pointers are rebuilt.

| Offset | Size | Meaning |
|---|---|---|
| +0x00 | u8 | flags: bit 0 = three-band tee pad (0x61864, tee screen), bit 1 tested by 0x616E8 (set on every Australia hole); other bits unused in the originals |
| +0x01 | u8 | par |
| +0x02 | u32 | -> 8 pin positions {u16 x, u16 y} |
| +0x06 | u32 | -> object list |
| +0x0A | u32 | -> marker list |
| +0x0E | u32 | -> cup-grid list |
| +0x12 | u16 | width (columns) |
| +0x14 | u16 | height (rows) |
| +0x16 | ... | RLE terrain map |

Every original block stores its parts in the order header, RLE map, object list, cup-grid list, marker list, pins, and the
18 blocks of a course tile its span with no gaps (spans: course 2 0xF4FA-0x20A64, course 0 0x20A64-0x334F6,
course 3 0x334F6-0x44D54, course 1 0x44D54-0x549BC). The serializer writes the same order, which reproduces all 72 blocks
byte for byte.

### RLE terrain map (decoder 0x5A428)
Words until 0xFFFF. A word with bit 15 set is one cell of value (word & 0x7FFF). Otherwise the word is a value and the next word a
count n (n copies; the decoder loops with dbra, so n = 0 would mean 65536). The original data is exactly the output of a greedy
encoder: maximal runs, runs of one use the single-word form. Terrain values are therefore 0..0x7FFF (originals use 0..0x2BFF).

### Object list (6-byte records)
{u8 type, u8 flags, u16 x, u16 y}, ended by the word 0xFFFF (a type byte >= 0x80 ends the walk).
- Record 0 is always the type-3 flag; its x/y are 0 and the drawn flag uses the chosen pin (0x2E34). The tee lookup (0x5A3BA)
  starts at record 1, so record 0 must not be the tee.
- Flags bit 2: no actor is spawned for the record (0x2D8A). Bit 3: the record stands on raised ground
  (drawn 12 pixels higher; follows from the mounds, see objects.md).
  Other bits are passed to the per-type handlers; keep them verbatim.
- The spawner keeps one slot per record in a 45-entry array (0x102B84), so a hole may have at most 45 records.
- Records of types 4, 5, 0xA and 0xC must appear in non-decreasing y order (assertion 0x5A3E4 traps otherwise).
- Type 6 records (height mounds) are copied into a 10-byte RAM list (0x10D4AE) read by ground_height_query 0x5929A: at most 2,
  because a third would overwrite the course index. The record draws nothing: every original mound has a ring of 172 shaded
  terrain cells around it, 128 to 160 units from its centre. The ring ids are 0xD00-0xDFF on fairway, 0xE00-0xEFF on rough
  and 0xF00-0xFFF out of bounds, with the same low byte at the same place of the ring; they also carry the slope that
  turns bounces and rolls. The export and the editor map lay the ring around mounds that have none; it is read from
  the user's ROM (src/core/course/hills.ts).
- Types seen in the originals (per course counts in the stats below):
  0 green marker (one per hole, near the green; flag_object_height is sampled at the first one),
  1 (many per hole, flags 4/C/14 - mostly no-actor; exact role still open),
  2 (Germany/Japan only), 3 flag, 4 Australia trees, 5 Germany/Japan trees, 6 height mound (flags 6), 7 tee (flags 1/11/19),
  0xA USA trees, 0xB (Australia only), 0xC (Germany/Japan), 0xD (four per course, flags 6), 0xE rock pillar in a water band.
- The per-course tree type is also listed in the word table 0x5A194 (USA 0xA, Germany 5, Japan 5, Australia 4), copied into
  RAM 0x10D4C0 by hole_load: a hole using another course's tree type needs this table (or a loader patch) to agree.

### Cup-grid list (4-byte records)
{u16 x, u16 y | bit 15 flag}, ended by two zero words (the reader stops on a zero x). Built into the 52-entry grid at 0x10D840
by 0x62A4A, which traps on the 51st point, so at most 50 points. Used by the hole-overview screen (green outline / slope).

### Marker list (4-byte records)
{u16 a, u16 b}, ended by 0xFFFF. Read by distance_marker_scan 0x61B16, which brackets the ball's y between entries.
Originals have 0 to 3 entries.

### Pin positions
Exactly 8 {u16 x, u16 y}. Each round picks one through the 16-byte table 0x5A390, indexed by two random 0..7 values plus the
difficulty level (values 8+ trap). In attract/demo play pair 0 is used.

## Tables keyed by course/hole (reached PC-relative: fixed position and capacity)
- Hole band 0x5A1DC: {u32 key = course << 16 | hole, u16 y low, u16 y high}, ended by a negative long. Capacity 6 (all used:
  0/2, 0/12, 2/4, 2/17, 3/8, 3/11). Marks the sunken water crossing: ground height is negative inside the y range except on
  terrain value 0x12AF.
- Cliff/hole-map records 0x614E4: {u16 key = course << 8 | hole, u32 cell-stamp list, u32 palette stream}, ended by a negative
  word. Capacity 6 (same six holes).
- Waterfall sound keys 0x61522: u16 course << 8 | hole, ended by a negative word. Capacity 3 (0/2, 0/12, 2/4).
- Contest holes: 0x5AB3E holds 4 signed bytes per course (+n longest drive on hole n, -n nearest pin on hole n); 0x5AB1E holds
  4 generic 8-byte masks picking which of them run.
- Attract demo rounds 0xF2EA: 5 {u16 course, u16 hole}; their tee positions are at 0xF2D6 and golfers at 0xF2D0. If a demo
  points at a replaced slot the demo tee position must be updated too.
- Generic (not course specific): wind on/off 0x5A306 (16 bytes; holes 1-3 never get wind), pin choice 0x5A390.

## Engine limits (enforced by validateHole)
- Map size: RAM 0x1070A2 holds the decoded map. The largest original is 57 x 195 = 11,115 words. No code references were found
  between the end of that and the next variable at 0x10D4A2, so up to 12,800 words probably fit; anything above 11,115 is a
  warning until proven in MAME.
- Objects <= 45, mounds <= 2, cup-grid points <= 50, exactly one tee, flag first, y order for types 4/5/A/C.
- Room around the green object (type 0): the putting view places the ball and the cup as if the green were always at the
  same screen position (0x5B43A), but scrolls the ground through the scroll limits of the map (0x59870). When the limits
  bite, the ground is off by whole cells and the cup seems to jump. Safe range: x from 140 to width * 16 - 232, y from 152
  (164 when raised) to height * 16 - 168. All 72 originals are inside it. The export repeats the last column until
  the right side fits; the other sides give a warning (src/core/course/green-room.ts).
- The ball is clamped 0x20 units inside the border; usable area is (width - 2) * 16 - 1 by (height - 2) * 16 - 1.

## Statistics (72 original holes)
- Sizes: width 38-70 columns, height 54-199 rows, 2,160-11,115 cells; block sizes 1,736-10,918 bytes.
- Course spans: USA 76,434 bytes, Germany 64,616, Japan 71,018, Australia 71,774 (283,842 total).
- Objects per hole: 3-45. Distinct terrain values per hole: up to 720.
- Object type counts: USA 0x1:74, 0x6:9, 0xA:336, 0xD:4, 0xE:1; Germany 0x1:33, 0x2:2, 0x5:428, 0x6:9, 0xC:3, 0xD:4;
  Japan 0x1:33, 0x2:8, 0x5:355, 0x6:12, 0xC:2, 0xD:4, 0xE:1; Australia 0x1:47, 0x4:338, 0x6:6, 0xB:4, 0xD:4, 0xE:4
  (plus 18 each of types 0, 3 and 7 per course).
- Hole flags: USA 14 x 0, 3 x 1, 1 x 2; Germany all 0; Japan 13 x 0, 5 x 1; Australia 14 x 2, 4 x 3.

## Open questions
- Role of object types 1, 2, 0xB, 0xC, 0xD and the remaining flag bits (needs the per-type handler tables at 0x2DF8/0x2CBA and
  the obstacle tables; graphics and asset audit work).
- Meaning of the two marker-list words and of the cup-grid flag bit.
- Whether maps above 11,115 cells are safe (MAME test), and whether any other screen reuses the RAM after the map.
- Hole flag bit 1 (all Australia holes): what 0x616E8's callers change.
