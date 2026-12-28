# Course identity artwork and names (writer side)

Companion to [identity.md](identity.md), which lists where the game shows a course's name and
pictures. This page describes how `src/core/identity` and `src/core/artgen` rewrite them for a
slot that receives a custom course. Everything is read from the user's ROM at run time; the code
only knows addresses, layouts and its own drawing rules.

## Entry point

`applyIdentity(rom, slot, options, context?)` (src/core/identity/apply.ts) writes into the ROM
set's working P1, C1 and C2 and returns a report:

- `options.shortName` (1-8 characters, A-Z 0-9 space . - ') goes into the best-score table and
  is drawn on the select card and in the course logo.
- `options.label` (1-12 characters, also !) becomes the AES memory-card name, the centre-panel
  label and the default tournament titles ("<LABEL> OPEN", "<LABEL> MATCH PLAY"; override with
  `strokeTitle` / `matchTitle`).
- `options.holes` defaults to whatever the slot holds in the working P1 (so call it after the
  course export). `yardages` overrides the computed hole lengths.
- `options.overrides` maps a picture key to a user picture (decoded RGBA or an artwork
  `UserAsset`, whose first PNG frame is decoded by `artgen/png.ts`). Overrides go through the
  same quantise, tile and frame path as generated art.
- `featuredHole` picks the hole used for the card photo, logo emblem and panel map;
  `cameraAngle` turns the card photo camera; `dither` is `'ordered'` (default) or `'none'`;
  `keep` lists picture keys to leave untouched.
- `sceneryCourse` (0-3) makes the course intro and best-score screens of the slot show that
  original course's scenery (pass the slot's visual theme). See "Scenery" below.
- `context.alloc` is the P1 free-space allocator to place new frame records and strings in.
  Pass one built from the export report's `pool.freeRanges` so the two writers never collide.
  Without it the zero tail at the end of the banked half is used (checked to still be zero).
- `context.allowSpareTiles` lets the tile pool fall back to long runs of blank tiles that no
  frame references (see below); the report then carries a warning.

Picture keys (the full-screen `scene/...` keys are described under "Scene pictures"): `holePicture/1..18`, `strip/1..18`, `hudLabel/1..18`, `parRow/front`,
`parRow/back`, `banner/stroke`, `banner/match`, `logo/emblem`, `logo/text`, `panel/map`,
`panel/label`, `card/photo`, `card/name`.

## Names

- Best-score name: the 9-byte record of the slot, ASCII then a 0xFE end byte, padded with 0xFF.
- Memory-card name: a list of big-font fix tile words ended by 0xFFFF, reached through the
  slot's pointer. Rewritten in place when the new name is not longer than the old one, otherwise
  placed in free space and the pointer is changed. The big font has no space or hyphen; a space
  uses a blank 2x2 fix-tile group found in the user's S1 (one that is not a glyph), a hyphen is
  shown as a space.
- Yardage: three ASCII characters per hole (leading space below 100). The original numbers were
  set by the designers and follow the fairway, so they are longer than a straight line. The
  default (`fairwayYardage`, src/core/identity/yardage.ts) is the length of the playing line:
  the cheapest path over the hole's surface map from the tee cell to the middle of the eight pin
  positions (16-direction moves; cost per cell length 1 on fairway, green and tee, 1.5 heavy
  rough, 1.7 bunker, 2 rough, cart path and water hazard, 4 out of bounds and water out of
  play), straightened by string pulling over cheap ground, never shorter than the straight
  line; 4 map units per yard. Par 3s use the straight carry. Costs were tuned against the 72
  original holes: mean absolute error 6.5 yards, median 3.9, 90th percentile 21, worst 26,
  mean bias -0.6 (the straight line: mean 9.3, median 4.7, worst 62, bias -6.9). The editor
  should still let the user correct it.

## Tiles

New art needs sprite tiles in C1/C2. The pool is built from tiles that, after the change, nothing
can show:

1. All frame records in the frame bank are parsed and every tile they use is indexed.
2. The frames being replaced are checked: every 32-bit occurrence of the frame's address in P1
   must be one of the identity table entries that will be repointed or rewritten. A frame that is
   referenced from anywhere else keeps its tiles (and is not rewritten in place).
3. Frames of the slot that an export already disconnected (zero references, for example the
   original strips after another course's holes were copied in) are added.
4. A tile qualifies when every frame that uses it is one of those frames, and it is not in the
   hole-map tile range.

The original identity art of one slot frees about 900-1300 tiles; the generated art of a slot
needs about 930 before de-duplication, mostly for the eighteen hole pictures.

A second, unproven pool is available on request: runs of at least 64 blank tiles that no frame
uses, outside the hole-map range. Cell maps and computed tile numbers are not fully traced, so
these are not used by default.

Tiles are written through `TilePool`: identical tiles are stored once, empty tiles point at a
blank tile already used as blank by original frames.

## Frames

`buildFrame` cuts an indexed picture into 16x16 tiles, keeps vertical runs of non-empty tiles
per column, merges neighbouring columns with the same run into one part, and writes the record
in the frame-bank layout (see graphics docs): part count, flags, then per part x, y (y counts
up), column count, row count and the tile numbers column by column.

A new record replaces the old one in place when it is not longer and only one identity entry
uses that frame; the rest of the old record is zeroed (the bank parser steps over zero words).
Otherwise it goes to free space and every pointer to the old frame from the slot's identity
tables is changed.

## Palettes

Pictures whose palette is fixed in code (hole pictures, strips, the HUD label, par rows,
centre-panel map and label, card name) are quantised onto that palette. Where the palette id
comes from a per-course table (logo emblem, card photo) the best-fitting palette of the whole
palette bank is chosen and written into the table (logo palette pair, every centre-panel record
of the slot, every card record of the slot). No palette data is written for generated pictures; a
course thumbnail gets a palette of its own (next section).

Quantisation uses a weighted RGB distance over colours 1-15 and optional 4x4 ordered dithering.

## Course thumbnail (user picture on the select-screen card)

`src/core/identity/thumbnail.ts`, dialog in `src/ui/thumbnail-dialog.ts`. The thumbnail is the
override of picture key `card/photo`, an `artwork` asset embedded in the course file like every
other replaced picture, so undo, autosave and the course XML need nothing new.

- **Size.** The card photo is 5x4 tiles, but only the left 72 and top 56 pixels are visible picture on
  all four original cards; the rest is empty. Anything drawn there covers the card's frame, so both
  thumbnails and the generated card photo are 72x56.
- **Framing.** The dialog stores the picture already framed (crop with zoom and position, or fit with
  bars; area-averaged; opaque). Other sizes, for example from older course files, are centre-cropped
  at export.
- **Colours.** Median cut to 15 colours, with the asset's own dither setting (none, ordered, error
  diffusion). The card record holds a palette bank number which the game multiplies by 64 from
  0xAD730, so a 64-byte palette in free program space at a matching address works like a bank palette.
  An identical bank palette is reused; without reachable space the closest bank palette is used and
  the export warns.
- **Where it shows.** The export repoints the slot's card record in all three country tables (Japan,
  USA, Europe). Highlighted and unselected cards use the same picture; only the frame around it changes.
- **Checks.** The game-graphics guard runs on the chosen picture, on the framed result, and on
  replacement pictures in course files that are opened (bad ones are left out with a message).

Checked in MAME (headless, muted): a test picture in each of the four slots (US BIOS), plus Germany
with the Japan BIOS and Japan with the Europe BIOS, with the cursor on and off the card.

## Generated pictures

All hole pictures start from the hole map: each map cell's real terrain art (sampled per pixel,
or averaged per cell), its surface type, and a course mask. The mask keeps playable ground (not
out of bounds, not water out of play, not cart paths), the tee's surroundings, and a margin of
about three cells of whatever surrounds them; a 5x5 opening removes thin strips, and specks are
dropped.

- Hole picture: the masked hole rotated so the tee is bottom left and the green top right,
  squashed vertically for an oblique view, a darker rim on the top surface, an earth wall under
  the lower edge, trees from the hole's tree objects and the flag at the mean pin position.
- Strip: the hole from above at the game's fixed scale of 20 map units per pixel with the map
  origin at the frame origin (the HUD ball marker and the hole-board placement use the same
  scale), with a light outline. The slot's hole-board nudges are reset to zero.
- HUD label and par rows: copies of the original frames with the numbers redrawn. The digit
  shapes are harvested from the original frames of all four courses (their numbers are known from
  the yardage table and hole pars), so no glyph art is stored by us.
- The tournament titles are centred on the visible letters of the original title, which sit in the middle
  of the coloured bar on the scorecard (its tile block does not), and are at most 244 pixels wide.
- Titles, logo text, card name, panel label: drawn with the game's own fonts (the 16x16 big
  font and the outlined 8x8 font in S1), which carry their own outline and a seven-step shading
  ramp; the ramp is mapped to the brightest colours of the target palette and the outline to its
  darkest. Lines wider than the space are squeezed horizontally. The panel label keeps the
  original bar and arrow and replaces the text.
- Card photo (`cardPhoto`, artgen/identity-art.ts): a raised camera behind the tee placed so the
  tee sits at the bottom edge and the green at mid height, the horizon at a quarter of the
  height; sky gradient, low hills and a tree line; the ground beyond the course uses the mean
  colour of the hole's rough (water stays water), light haze far away. The ground luminance is
  stretched (3rd-97th percentile to a bright range) with a saturation boost, rendered at 2x and
  box-filtered. The palette is the best fit among bank palettes that have a sky blue, four
  greens and a red or white.
- Logo emblem (`greenEmblem`): drawn behind the logo text, so it is a wide decoration: a
  smooth putting-green oval (gentle wobble varied by hole) with a fringe ring and shadow, a
  white flagstick and a red pennant. Palette: best fit among palettes with a red, a white and
  three greens.
- Panel map (`panelSilhouette`): the featured hole as a filled map-style silhouette turned so
  the hole runs left to right, up to the original map's frame size (long thin holes are
  stretched vertically up to 2.2x), smoothed outline with a dark rim, fairway lighter than
  rough, and a yellow dot on the green. The centre-panel label of the slot (every panel record,
  words +0x10/+0x12) is moved so the tip of its arrow lands on that dot (clamped to the panel).
  The earlier top-down picture of a narrow hole quantised to a near-black blob on the panel's
  green-only palette; that was the dark dot in the centre panel.

## Scenery

The course intro and the best-score screen draw scenery chosen by course index:

- Course intro: the 12-byte record per course (palette stream, scenery record, optional second
  scenery record). `sceneryCourse` copies the original record of the chosen course.
- Best-score screen: course_map_draw reads a cell map and a palette stream per course (two long
  tables), and for course 3 only draws a second, hard-coded cell map on top. `sceneryCourse`
  copies both table entries and sets the slot's second layer through our patch
  (src/core/patches/australia-picture.ts): the 24 bytes of the course-3 test at 0x73DA8 become
  `jsr hook` and nine NOPs; the hook looks up a four-long table (one entry per slot, 0 = no
  second layer; the table sits 16 bytes before the hook entry) and, when non-zero, draws the
  first layer itself and hands the second to the original tail call. The patch is installed only
  when some slot needs a second layer different from the original game (only Australia has one),
  verified against the expected original instructions first, and found again by later calls,
  which then only edit the table. 66 bytes of P1 free space.

Checked in MAME (headless, muted): slot 0 with Australia scenery shows the beach intro and the
beach best-score picture with its palm overlay; slot 3 with Germany scenery shows the castle
best-score picture without the overlay.

## Scene pictures (src/core/scenes)

A course can bring its own picture for four screens (the fourth, `scene/scorecard`, has a section of its own below). They are overrides like every other replaced picture
(artwork assets in the course file), but they are written by the planner (export step 3c), not by
`applyIdentity`, because they share sprite tiles with custom objects and skies.

| Key | Size | Replaces |
|---|---|---|
| `scene/intro` | 320x224 | the picture after a course is picked, and the one behind the best scores |
| `scene/clubhouse` | 320x112 | the window of the FINAL DAY START screen: sky band, house, trees and lawn |
| `scene/reaction` | 320x224 | the backdrop behind the golfer after every hole (also match play, the final placing and the staff roll) |
| `scene/scorecard` | 320x224 | the photo behind the standings, the scorecards and the match-play standing |

- **Picture.** Any size is cropped to the middle at export; the dialog stores it already framed. The game
  shows 304 columns, so 8 pixels on each side are hidden. `prepareTilePicture`
  (src/core/customassets/tile-picture.ts) fits up to 16 palettes of 15 colours; each 16x16 tile uses one.
  Without repeated tiles the pictures need 280, 140, 280 and 280 sprite tiles.
- **Palette slots 0x10-0x1F.** Nothing else on these screens uses them and every later screen loads its
  own again (checked by filling them with junk on each of the three screens and playing on).
- **Cell maps** are {tile, attribute} pairs, column by column, as for the sky bands. The full-screen maps have
  16 rows of which rows 1-14 are visible; rows 0 and 15 repeat the edge rows mirrored.
- **Intro.** Only data: the 12-byte course record at 0x6B28E (palette list, scenery record, no second layer)
  and the best-score tables 0x74570 / 0x74580. The second layer of the fourth course is switched off through
  the patch at 0x73DA8 (see Scenery).
- **Clubhouse.** The routine at 0x782E6 (8 bytes) is replaced by a call: a slot with a picture draws 20 x 7
  cells at the band's place and goes on at 0x78356. The 20 bytes at 0x7839C that start the house and tree
  sprites become a second call: with a picture it goes on at 0x783BA, which also skips the lawn strip and
  the roof snow of the ground colours. The golfer and the lettering are separate and stay in front.
- **Between holes.** The first instruction of 0x7B5A2 (6 bytes) becomes a call. The original backdrop is a ring
  of 32 columns that starts at a random place and moves left one pixel about every seven frames. A custom one starts
  at its left edge, and the 12 columns past the picture are its mirror image, so the movement shows no
  edge for about 24 seconds (then the join of the ring would come into view; the screens seen in the tests ended sooner). **The spectators are sprites of their own**
  (started at 0x7B53E, palettes allocated at run time), so they stay in front of the picture. Slots
  without a picture run the bytes the site held before, including the call of the round-theme patch.
- Equal tiles, maps, palettes and lists are stored once across slots and screens.
- A missing or unreadable picture gives a warning and the original stays. Too little room is an error
  (`scene-tiles`, `scene-space`), except for the scorecard background.

### Scorecard background (scorecard.ts)

The standings after every hole, the half-way and final scorecards (one and two players) and the match-play
standing with its "all square" and play-off messages all draw the same two layers of 20 x 16 cells from 0x775F2 / 0x77602, with the palette list from 0x775E2, by course.
(The match-play tables 0x77612 / 0x77622 are only read by a branch that no screen seen takes; the one caller asks for the course's photo.)
A slot gets another background by new entries in the three tables, no code. Which one:

1. `scene/scorecard` (320x224), a picture chosen for it. Written by the planner after all other scenes. When there
   are too few tiles, or less than 8 KiB of program ROM would stay free for names and artwork, it is left out with the warning `scorecard-room`
   and the next rule applies; it never makes the export fail or objects smaller.
2. `<themes scorecard="...">`: an original course's photo and panel colours, or `slot` = the export slot's own.
3. Otherwise automatically, from what the export has already stored for the course: its intro picture, else its
   between-holes picture, else the sky most of its holes use (when at least half have a custom one), else its clubhouse picture.
4. Otherwise the photo and panel colours of the original course whose scenery most holes use.

Rules 3 and 4 run after names and artwork, so they only get space nothing else needs. If it is too little, rule 3 falls back to
rule 4 with a warning. Slots exported without names and artwork keep their background.

- **No sprite tiles.** Full-screen pictures are drawn with the cell map they already have. A sky or clubhouse picture gets a new map: the picture in
  the middle, its top row repeated upwards and its mirror image below, like a reflection.
- **Colours** are copies of the picture's palettes, 15 % less saturated and at 80 % brightness (the reflection 60 %), so
  that the panels stand out. A picture chosen for the scorecard is shown as it is.
- Both layers point at the same map, because the screen always draws two. The palettes go to slots 0x10-0x1F like the other scenes; the slot's
  original list entries stay in the list, since the match-play introduction loads the same list first.
- Program ROM: about 1.2 KiB per course from a full-screen picture, 1.9 KiB from a sky, 2.4 KiB for a picture of its own.
- The original photos are never changed: the staff roll shows all of them. The export's checks compare their cells and tiles.
- `PipelineReport.scorecards` says what each slot got.

Checked in MAME (headless, muted) with the four Christmas courses in one ROM: standings, half-way and final scorecards in every slot, two-player
stroke play and match play in one slot, the staff roll (first place forced), the how-to-play demo after START and attract mode. The scorecard screens take the same number of frames as before.

### Tiles of original pictures nothing shows any more (reclaim.ts)

The spare blank tiles (854 on the original ROM) are the first part of the pool that custom objects, skies and
scenes draw from. The planner then adds the tiles of original pictures the export no longer shows:

- a sky band, when no hole of any slot shows it and no ranking screen draws it;
- a course intro (both layers of the fourth), when no slot shows that course's scenery;
- a reaction backdrop, when no hole of a slot without its own picture has that visual course;
- the lawn strip of the ranking screen, when all four slots have a clubhouse picture.

A map is only freed when every pointer to it in the program ROM is one of the known table entries, and a tile only when no
frame of the frame bank uses it, it is outside the hole-map range, and no other word of the region holding all cell
maps (0x239298-0x24F884) could mean it. The scorecard backgrounds lie in that region and are never freed; the
staff roll shows those and the reaction backdrops. The house and tree frames are also drawn by the golfer view,
so they stay. The maps' own program ROM space is reused.

With all four slots exported, a custom sky on every hole and all three scenes everywhere, 2990 tiles are added:
3844 instead of 854. One slot alone gains the tiles only its own pictures used (708 and 722 in two
tests). `ExportReport.tilePool` has the numbers and the export's checks compare every picture that can still
be shown, cells and tiles, with the original.

Checked in MAME (headless, muted) with many-coloured test pictures: all four slots with four custom skies, with snow
ground, and one slot alone; the reaction screen on several holes with all six golfers, the winning, disappointed and match-play poses,
the final placing, best scores, the staff roll (first place forced) and 40,000 frames of attract mode. In the
same runs on an export that leaves the freed tiles unused, none of them was ever on screen.

## Not done yet

- The AES memory-card screen was not checked in the emulator (the harness has no memory-card
  option and the summary screen needs a saved game on a card); the string is verified by
  reading it back only.
- The staff-roll course images are the scorecard backgrounds and stay original.
