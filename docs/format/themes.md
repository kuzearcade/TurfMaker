# Round themes from any course (src/core/export/themes.ts)

Written in our own words. A7 found that scenery follows the slot (course_index 0x10D4B8), not the hole data.
This file lists every place the game reads course_index and says how each one is handled.

Custom themes (your own sky and horizon band on the scenery of a base course): docs/format/custom-themes.md.

## Theme model
- **Per hole (needs the theme patch, docs/format/patches.md):**
  - visual: backdrop band / sky / horizon (0x612B4 cell map + palette stream, plus the two raster settings at
    0x637B4 and 0x63D2A), golfer-scene palette and frames (0x6790C, 0x679AC, 0x67A66), shot-result pose backdrop
    (0x7BA5C / 0x7BA8A);
  - music: the per-course sound command (0x58876), re-sent at every shot setup by 0x58840.
  A single value per slot uses the same patch (its table row is just constant).
- **Per slot (table entry copied from the chosen course, no code):**
  - voice line on the scorecard: 0x77662 (word);
  - clubhouse / ranking scenery: 0x78B50 (palette stream), 0x78B60 (cell map), 0x78BA8 (frame), 0x78BC8 (palette word);
  - scorecard background: 0x775E2 (palette stream), 0x775F2 / 0x77602 (maps), 0x77570 (panel palette word). Without a
    choice the course's own look is used (artwork.md, "Scorecard background").
- SlotAssignment.theme = { visual?, music? (course or 18 courses), voice?, clubhouse?, scorecard? (course) }.
  Nothing is written when no theme is chosen.

## Every course_index read (P1 fixed half)
Handled by themes:
- 0x63F38 backdrop band; 0x637B4 (== 3) raster timing for the seaside backdrop; 0x63D2A (>= 2) backdrop scroll for
  backdrops 2-3; 0x678F8, 0x679E2, 0x67A40 golfer scene; 0x7B5A2 pose backdrop; 0x58862 music; 0x772F8 voice;
  0x782E6 / 0x7830A / 0x78A7A clubhouse; 0x76A20 / 0x769E4 / 0x76F4E scorecard.
Course data / special tables (A2 / A7, keyed or indexed by slot, follow the holes already):
- 0x5893A / 0x711F0 / 0x728DE / 0x7695A / 0x79708 / 0x83C58 course directory and par lookups; 0x5A182 tree type (0x5A194);
  0x5A1AC water bands; 0x5AAD4 contest holes; 0x6162A waterfall keys; 0x6165C cliff records; 0x79174 / 0x78F4E /
  0x796CC hole pictures and yardage (A10, artwork).
Hole-keyed code or tables NOT yet carried by the exporter (reported to the main thread):
- 0x555EA: table 0x55622 of (course << 8 | hole) keys that moves an on-screen element to a fixed position on those
  holes.
- 0x61C08: hard-coded keys 0x000C (course 0 hole 12) and 0x0303 (course 3 hole 3) that run a special distance-marker
  setup. A custom hole in those slots/holes inherits it.
- 0x799EA: table 0x7A868 keyed by (course << 8 | hole) on the hole-picture screen (A10 area).
Identity / presentation (A10): 0x73D7E, 0x768DA, 0x769B4 (course-independent map), 0x770A6, 0x77358, 0x6F934, 0x6B384,
0x83A10 / 0x83D38 / 0x85A06 / 0x85B08 (best-score and card names), 0x858F8, 0x7FE78 (attract intro rotation).
Other: 0x6DD80 picks one of three record indexes for a scroll-strip marker by course (0 / 3 / others) - cosmetic,
left alone; 0x59FB0 / 0xE9C4 / 0xF27C / 0xF496 / 0x6B11E / 0x743B4 / 0x85ABE save, clear or set the index.

## Hole flags
Hole flag bit 1 (set on every Australia hole) selects the seaside strip records at 0x60E08 / 0x6105E for the hole
strip; it travels with the hole data, so it is already per hole.

## MAME evidence (2026-12-23, headless and muted, tools/mame)
- USA slot holding Japan's holes with visual/music/voice/clubhouse/scorecard = Japan: all 18 holes ok, the tee views
  show Japan's lake-and-mountains backdrop instead of the canyon (local/a12/sheet_t1.png).
- Japan slot with odd holes themed Australia and even holes Japan: all 18 holes ok; odd holes show the flat sea
  horizon of Australia (no mountains), even holes the Japan mountains (local/a12/sheet_t2.png, sheet_b3.png).
- A full round end and the following attract loop ran without traps; the attract demo that plays the replaced slot
  shows the theme too. The per-slot scorecard / clubhouse copies were not captured on screen yet (unit-tested only).
