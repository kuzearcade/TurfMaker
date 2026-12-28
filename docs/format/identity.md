# Course identity: where a course's name and pictures appear (Phase 0d)

This is the inventory of every place the game shows which course is being played, so a custom
course written into a slot can carry its own name and generated artwork. Addresses are 68000
CPU addresses in P1 (fixed bank 0x000000–0x0FFFFF, banked window 0x200000–0x2FFFFF). Sizes are
in 16x16 sprite tiles unless noted. No game graphics or data are reproduced here.

Evidence: MAME harness runs (`docs/mame-harness.md`, scripts `identity_*.ntmh`) on MVS US,
MVS Japan, MVS Europe and AES (Universe BIOS, Europe region), plus the decomp's names
(`research/ntm-decomp-main/config/names*`) and a local scan of the tables listed below.
"Seen" = observed on screen in a harness run.

## Course slots

course_index (0x10D4B8, word; value in the low byte 0x10D4B9): **0 = USA** (Grand Canyon),
**1 = Germany**, **2 = Japan**, **3 = Australia**. Confirmed by selecting each card in MAME and
reading course_index.

The 2x2 course-select grid maps card slots to courses through one of three 4-word tables picked
by the BIOS country code (0x10FD83): 0x6B156 (Japan: Japan, Germany, USA, Australia in slot
order), 0x6B15E (USA: USA, Germany, Japan, Australia), 0x6B166 (Europe: Germany, USA, Japan,
Australia). Slot bit 0 is the row, bit 1 the column. So the top-left card is the home country's
course. These tables do not need patching for custom courses (they hold indexes, not names).

## Inventory

Each entry: what it is, text or art, how the game selects it, and what a custom course needs.

### 1. Course select screen (seen)

- **Course cards** (2x2 grid of photo cards, each with the country name as part of the
  picture). Art. Spawned by select_actors_spawn 0x6AEA4 (template 0x6AEFA, palette 0x150);
  the per-card frame choice is made in the card fly-in body around 0x6AF18 and is **not yet
  pinned down** (open item). Custom course: new card picture with the custom label drawn in.
- **Centre panel** for the card under the cursor: country silhouette map with a region label
  (e.g. the state name) and the course logo. Art. select_course_panel_actor 0x6B5FA picks a
  24-byte record from 0x6B4C8 / 0x6B528 / 0x6B588 (by country code) indexed by slot:
  {4 frame pointers, s16 x, s16 y, u16 palette, u16 palette}. The four frames live in the
  frame bank at 0x9E11C–0x9E3D0: frame 0 is the map piece (up to 6x4 tiles, about 96x103 px),
  frames 1–3 are the logo/label pieces (up to 6x3 tiles, about 96x48 px each). Each course
  uses its own two palettes (0x14F–0x15F range). Custom course: generate up to four frames in
  the same size class; new palettes or reuse.
- Background, title bar and timer: shared, no course identity.

### 2. Course intro after confirming (seen)

- **Scenery picture** (full-screen photo-style image of the course). Art: a sprite map of
  20x16 cells (`{u16 tile, u16 attr}` per cell, 320x256 px) in the banked area 0x239xxx–0x23Axxx.
  course_select_commit 0x6B37A reads the 12-byte record 0x6B28E + course*12:
  {palette stream, scenery record, second scenery record or 0}; scenery records follow at
  0x6B2BE (12 bytes each, the first long is the cell-map source).
- **Tournament title banner** (the event name, e.g. the USA course's "championship" title) and
  the course logo. Art. course_confirm_actor 0x770A0 loads frames by course from
  0x77540 / 0x77550 (the same logo frames as the centre panel, frames 1–2) and the banner from
  0x77632 (stroke play) or 0x7764A (match play) with palettes 0x77642 / 0x7765A. Banners are
  single-row-pair frames of up to 16x2 tiles (256x32 px; originals 11–16 tiles wide).
- **Course voice/sound**: course_sound_play 0x772F2 plays the word at 0x77662[course]; the
  per-course music command is at 0x58876[course] (sent by 0x58840). These are V-ROM samples and
  M1 songs, so they cannot carry a new name: let the user pick one of the four originals (or a
  silent/neutral choice) per custom course.

### 3. "FINAL DAY START" / ranking screen (seen)

- Clubhouse picture with per-course scenery. Art. ranking_screen_actor 0x782E6: palette stream
  0x78B50[course] and sprite map 0x78B60[course]; these are the **same** cell maps and palette
  streams as the in-round backdrop table 0x612B4 (8 bytes per course: {cell map, palette stream}).
  Per-course clubhouse frame 0x78BA8[course] (about 176x112–144 px, 37–43 tiles) plus a shared
  frame 0x78BB8; palettes 0x78BC8 / 0x78BD0. Custom course: choose a theme (any course's
  backdrop and clubhouse) — no text here.

### 4. Hole intro board (seen, every hole)

- **"Hole No. n"** heading: shared art; the number is drawn from shared digits.
- **Yardage line "nnn YARDS"**: text. Three ASCII characters per hole in the table 0x7A9E0
  (record = course*0x36 + (hole-1)*3; a leading space pads values under 100), read by the panel
  script ops 0x796B8/0x796BE/0x796C4. Custom course: write the tee-to-pin yardage of each hole
  (max 999, three characters).
- **Par line "PAR n"**: from the hole data header (par byte), nothing extra to write.
- **3D hole picture** (perspective rendering of the whole hole): art. hole_picture_actor 0x7915A
  draws frame 0x7A74C[(course*18 + hole-1)*4] with the shared palette 0x1C7. 72 frames, each
  about 192 x 120–200 px, 44–63 tiles. Custom course: generate 18 new frames (fit to the shared
  palette, or add a palette and patch the palette id).
- **Hole strip map** (tall overhead strip of the hole, also used in the round HUD at the right
  edge): art. The course table entry (0x57B44 → 19 x 24 bytes per course) +4 is this frame
  (2 tiles wide, 6–9 tall, plus small side pieces: about 32–48 x 96–218 px, 12–23 tiles), +0xC
  is a small 2x1-tile frame, +8..+0x16 are display x/y words. board_actor 0x79892 places the
  +4 frame so the tee sits at a fixed point, with a per-hole x nudge from 0x7A86C
  (72 records {u16 key = course<<8 | hole, s16 dx}). Custom course: generate 18 strip frames
  from the map; set dx (or 0).
- The small green inset: drawn from the hole data (pin), no extra asset.

### 5. Round screen (seen)

- Right-edge hole strip: the course table +4 frame (item 4).
- Backdrop band (mountains/canyon/sea): backdrop_band_blit 0x63F38, table 0x612B4. Theme, no text.
- HUD distances: computed live from the map. Golfer scene palette 0x6790C[course] and pose
  backdrops 0x7BA5C / 0x7BA8A[course] (crowd/tree scenes on the shot-result screens): theme.

### 6. Tournament leaderboard after each hole (seen)

- Header banner with the tournament title over "FINAL ROUND": art, the course-record frames
  at 0x77520 (8 bytes per course: two frame pointers in the frame bank, drawn by
  scorecard_panel_image_actor 0x76874 / 0x768A4, palette 0x198). Custom course: generate the
  title banner frames.
- **Computer golfer names**: 31 names per course, lists via 0x83352[course] (pointers to
  0xFE-terminated ASCII names, about 4–9 characters). Not a course name, but per-course flavour;
  optional to customise (same font/limits as the best-score names).

### 7. Scorecard and standings (seen)

- Scorecard background photo: sprite maps 0x775F2 / 0x77602 [course] (20x16 cells) via
  course_map_blit 0x769E2. Match play shows the same photo: the tables 0x77612 / 0x77622 (one picture for all
  courses, also the last of the staff roll) are read at 0x769AC only when a flag is clear, and its caller sets it.
  Palettes 0x775E2[course]. Art, no text. Custom course: its own look, see artwork.md, "Scorecard background".
- Scorecard panel strip palette 0x77570[course]; extra course sprite 0x77632[course] (the banner
  of item 2) on the scorecard (scorecard_extra_actors 0x7730C).

### 8. Round results / best-score screens (seen)

- **Course map picture** (full-screen scenery) before the best-score table: course_map_draw
  0x73D7C, cell maps 0x74570[course] and palette streams 0x74580[course]; these point at the
  same scenery cell maps as the course intro (item 2). **Course 3 is special-cased** with a
  hard-coded image address (0x239798) in the code, so a patch must cover that path too.
  The same picture is the background of the BEST SCORE table in attract mode.
- **BEST SCORE table course column**: text. leaderboard_table_actor 0x74120 prints the 9-byte
  record 0x745CE + 9*course (ASCII, ended by 0xFE, padded with 0xFF; the code indexes with a
  fixed stride of 9). Fix-layer small font, S1 tiles page 0 mapped by ASCII code. The table in
  backup RAM (0x100004) stores only the course index, so saved scores show the new name.
  Default table template 0x745B5 holds course indexes only.

### 9. Memory card screen (AES only; code read, not yet seen)

- card_summary_draw 0x85812 draws the country name from 0x863B0[saved course] (4 pointers to
  strings at 0x863C0–0x863F8) at fix column 8, row 5, in the big 16x16 font (S1 page 0x0B, each
  glyph 2x2 fix tiles). Strings are fix tile words 0x0Bxx ended by 0xFFFF; for glyph i in the
  big-font sheet (A–Z = 0–25, then 1–9, 0, then punctuation) the first tile is
  0x0B00 + (i div 8)*0x20 + (i mod 8)*2. Pointers mean the strings can be relocated, so the
  length is limited only by the screen: from column 8, at most 15–16 glyphs fit.

### 10. Attract mode and ending

- Attract demos play holes listed in 0xF2EA ((course, hole) pairs). Custom courses appear there
  automatically; the demo table may be patched to show nicer holes.
- Staff roll (ending, results_sequence_actor 0x74946 → staff_roll_player 0x7F93C): per the decomp,
  intro_map_layers_ab 0x7FE60 shows course image ((step>>1) + course) mod 4 from tables near
  0x7FF3C / 0x7FF92. The tables point at the scorecard backgrounds, and the scenes between them use the reaction
  screen (0x7B5A2). Seen in MAME with a forced first place.

### Region and language notes

- MVS Japan, US and Europe BIOSes and the AES (Universe BIOS, Europe) all show the same
  English/Latin course art; only the card **positions** change with the country code (see
  "Course slots"). No kanji variants of course names were seen on these screens.
- Poking the European soft-DIP LANGUAGE byte (0x10FD93) to 0/1/2 changed nothing on the
  course-identity screens (pixel-identical snapshots). Language seems to affect only other
  messages.
- AES-only screens: level select and the memory card summary (item 9).

## Recommended name limits

The editor should ask for three strings per custom course:

1. **Short name** (best-score table, tournament leaderboard rows if customised): 1–8
   characters, upper-case A–Z, digits 0–9, space and `. - '`. Hard limit: the 9-byte record
   with its terminator at 0x745CE (stride fixed in code).
2. **Country / location label** (memory card name, drawn into the course card and centre-panel
   art): 1–12 characters, A–Z, 0–9, space and `. - ' !`. The big font certainly has A–Z, 0–9,
   `! ? + - . ( ) < >`; confirm the exact punctuation (and the blank glyph used for space) when
   the S1 decoder lands, before freezing the allowed set.
   The memory-card field could take about 15, but 12 keeps the generated card and panel art
   readable at the original sizes.
3. **Tournament / course title** (drawn into the banner and logo art only): up to 24 characters
   of A–Z, a–z, 0–9, space and `. - ' &`, rendered into at most 16x2 tiles (256x32 px) for the
   banner and 6x3-tile logo pieces.

Input should be upper-cased for (1) and (2) automatically; any other character is rejected with
a message. Because only (1) and (2) are real text in the ROM, everything else is art generated
by the editor (Phase 5b) and has no character-set limit beyond what is readable.

## What an export must write per replaced slot (summary)

Text: best-score name record (0x745CE + 9*slot), memory-card string (new string, repoint
0x863B0[slot]), yardage table rows (0x7A9E0 + slot*0x36), optionally the 31 golfer names.

Art (new frames/cell maps plus repointed table entries): course card (open item), centre-panel
frames (0x6B4C8/0x6B528/0x6B588 records for this course in all three country tables), logo
frames (0x77540/0x77550), banners (0x77632/0x7764A and 0x77520), scenery cell map and palette
(0x6B28E record, 0x74570/0x74580, plus the hard-coded course-3 path in 0x73D7C), 18 hole
pictures (0x7A74C), 18 hole strips (course table +4/+0xC, dx table 0x7A86C), optional theme
choices (0x612B4 backdrop, 0x78B60/0x78BA8 clubhouse, 0x775F2/0x77602 scorecard background,
0x6790C/0x7BA5C/0x7BA8A scene palettes and backdrops, 0x58876 music, 0x77662 voice).

## Open items

- Exact per-card frame/cell selection on the course select screen (0x6AF18 body).
- Staff-roll course images (needs a first-place run or a code read).
- Memory-card summary screen not yet captured (AES memory card needs MAME's memcard image).
- Whether the shared hole-picture palette 0x1C7 is good enough for generated pictures, or a
  per-course palette must be added.
