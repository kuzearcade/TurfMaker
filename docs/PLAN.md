# Plan: Turf Maker — browser course editor for Neo Turf Masters (BYO-ROM, single HTML page)

## Ground rules (apply to every phase)
- Repo holds only original code, docs written in our own words, addresses/offsets and the public SHA-256 pins. No ROM bytes, extracted tiles, palettes, tables, disassembly listings or decomp sources; research/ and mame_roms/ stay gitignored.
- Every game value the editor needs (surface physics, terrain shapes, tiles, palettes, hole data, fonts) is read at runtime from the user's own turfmast.zip, never hard-coded.
- Add a repo audit script plus CI job: scan all tracked/built files for any 16-byte run that also occurs in a local ROM (dev-only check), and fail on binary assets or listings.
- Deliverable: dist/index.html, one self-contained file (Vite + TypeScript + vite-plugin-singlefile), no server, works from file:// or any static host; MAME never needed at runtime.
- Assets from all four courses (USA, Germany, Japan, Australia) can be used in the editor no matter which course slots get overwritten on export.
- The user picks which of the four course slots each custom course replaces (USA, Germany, Japan or Australia); one export can hold anywhere from one to four custom courses, with the rest left original.
- A replaced slot should look like a real new course everywhere in the game: its own name (instead of "USA" etc.) and newly generated artwork for every screen that shows the course, made from what the user built.
- Three kinds of content are kept apart everywhere: game assets (only ever read from the user's ROM, referenced by stable ids), user assets (imported by users, theirs to share), and future project asset packs (our own original art, bundled later).

## Phase 0 - Reverse-engineering spec (local only, findings written up as docs/format/*.md)
- Target set: MAME turfmast (200- files); validate each file against the decomp's rom.sha256 pins.
- P1 layout: file 0x000000-0x0FFFFF = banked (CPU 0x200000), file 0x100000-0x1FFFFF = fixed (CPU 0x0), every word byte-swapped; write and test cpuToFile/fileToCpu helpers first.
- Course slots: index 0 = USA (G.CANYON), 1 = Germany (WOODY), 2 = Japan (FUJIYAMA), 3 = Australia (SEASIDE), from the card/leaderboard name tables; confirm the order in MAME. Course directory 0x57B44 -> 4 course tables (0x57B54, 0x57EE4, 0x580AC, 0x57D1C), each 19 x 24-byte entries (entry 0 repeats hole 1): +0 hole data pointer, +4/+0xC sprite frames, +8..+0x16 display x/y.
- All four courses' hole blocks: course 2 0xF4FA, course 0 0x20A64, course 3 0x334F6, course 1 0x44D54 (CPU addresses, fixed bank). Hole block = 22-byte header {flags, par, +2 pin pairs, +6 object list, +0xA search/marker list, +0xE cup-grid pair list, +0x12/+0x14 width/height in cells} + RLE tilemap (decoder 0x5A428 -> width*height words) + sub-lists.
- Write a clean-room RLE decoder AND encoder; the round-trip test must be byte-identical on all 72 original holes (test runs locally against the user's ROM only).
- Terrain word catalogue: map the id ranges (<0x400, 0x400-0x4FF shapes, 0x500-0xAFF sloped/green cells with slope table 0x9862, 0xB00-0xC7F shaped tiles, 0xD00-0xFFF and 0x1000-0x127F visual attrs, 0x12AF water-crossing ground) to surface type {0,1,2,3,5,6,7,8,0xB} via terrain_type_query 0x5B980 / result table 0x5BAE2, and to visuals via terrain_tile_convert 0x59972. Settle which surface is fairway/rough/sand/green/water/OB/path/cart path using MAME probes.
- Object catalogue: 6-byte {type, flags, x, y} records; types 0,2,3 (pin/cup),4,5,6 (mound/height),7 (tee),8,9,0xA,0xB,0xC,0xE (rock pillar). Identify trees, bushes, sidewalks/paths, signs, distance markers; record each type's sprite frames and collision box (obstacle tables 0x8200/0x8656).
- Elevation model: ground_height_query 0x5929A (type-6 point list, max ~2 per hole), green slopes, cliff/water bands.
- Hard-coded tables keyed by course and hole, to patch for whichever slots get replaced: hole band 0x5A1DC, cliff/waterfall keys 0x61522, contest holes 0x5AB1E/0x5AB3E, wind on/off 0x5A306, attract demo course/hole table 0xF2EA, backdrop table 0x612B4.
- Engine limits to encode as editor validation rules: shadow-map size at 0x1070A2 (max width*height), 45 object actor slots, marker list max 0x2D, cup grid 52 entries, y-order rule for type 4/5/0xA/0xC objects (game traps otherwise), course border 0x20, par/18 holes, 4 map units per yard.
- Graphics: decode C1/C2 sprite tiles (4bpp planar, 16x16), S1 fix tiles, palette bank 0xAD730 (767 x 16 RGB entries), frame bank 0x88000 (4444 multi-part frames).
- MAME tooling (dev only, under tools/mame/, Lua plus optional custom build with extra debugger hooks): dump decoded map RAM, VRAM/SCB and per-cell surface for every hole to produce local ground-truth fixtures, and capture reference screenshots. Reuse the decomp's inputs-only hole-play harness idea for automated playtests.

## Phase 0b - Cross-course asset audit (so any course's content works in any slot)
- Find everything the game picks by course_index (0x10D4B8): the course-indexed tables of 4 longs (0x77520..0x7765A), backdrop/parallax maps and palette streams (0x612B4), the course palette bank nibble in the render context, tee-pad maps, scenery frame and palette tables, course map images.
- For each terrain id range and object type, record whether its tiles, frames and palettes are shared by all courses or tied to one course, and which palette slots it needs at runtime.
- Find out how many palette slots and sprite tiles a round can use at once (palette request lists, slot limit 0x40) and whether the terrain palette is one per course or can mix.
- Outcome: a per-asset table (kept as docs) of "where it comes from" and "what must load for it to show", plus a decision for each case: works as-is, needs a course-indexed table patched for the target slot, or needs a small hand-written loader patch (our own code, placed in free space) that loads extra palettes per hole. The patch must work for any of the four slots, not just USA.
- Prove with MAME: put original holes from each course into each other slot (a 4 x 4 swap test) and check that terrain, scenery, backdrop and colours look right, plus a mixed test hole.

## Phase 0c - Room for new content (user assets, generated artwork, multiple courses)
- Map free space in each ROM: unused tiles in C1/C2 (all-zero or proven unreferenced 16x16 tiles, found by scanning every frame and terrain map for tile references), free P1 space (949 KB of proven fill) for new frames, palettes and tables, free palette bank rows.
- Count the space freed when a slot is replaced (that course's hole blocks, plus its course-specific artwork tiles once new art replaces them), and treat it plus the fill as one pool shared by everything in an export.
- Original assets only used by a replaced course's hole data stay in the ROM unless proven to be only that course's identity art being replaced; nothing the catalogue or other slots use is overwritten.
- Work out how an object picks its sprite: per type through the 0x2DF8 handler table, or by frame pointer. Decide the mechanism for custom objects: keep an existing type's behaviour (tree-like collision, flat decoration, water feature) but point to a new frame, using a per-object frame override table plus a small loader patch if the record has no free field.
- Work out how terrain words become tiles (terrain_tile_convert tables), so custom terrain can be a new look that keeps an existing surface behaviour (fairway, rough, sand, etc.), using unused terrain ids or a remap table.
- Prove with MAME: one custom tree and one custom terrain texture show up and collide/play correctly.

## Phase 0d - Course identity: every place a course's name or picture appears
- Inventory, with MAME screenshots for each region/language setting (Japan, USA, Europe; soft-DIP language English/Spanish/Portuguese) and for MVS and AES modes: title/attract course introduction, course-select cards, course map image (course_map_draw 0x73D7C), per-hole preview frames (course table entries +4/+0xC with their x/y), pre-hole screen and hole overview, scorecard and round headers, results/ending screens, best-score table names (0x745CE, 9 bytes), memory-card course names (0x863B0), flags or country emblems, any staff roll mention.
- For each one record: is it text (fix layer or sprite font, which character set, field length, what fits on screen) or pre-drawn art (frame, tile count, size, palette, which code picks it by course_index), and are there per-language variants (e.g. kanji names in the Japan version).
- Find the game's fonts (S1 fix font and any sprite fonts in C1/C2) and the character codes they use, so names can be drawn in the same style.
- Decide the name length limit from the tightest place it appears, e.g. a short in-game name (around 9 characters, like "G.CANYON") and a country-style label (like "USA"), and the allowed characters (those the game's fonts actually have: A-Z, 0-9, space and a few punctuation marks, confirmed by the inventory).
- Prove with MAME: hand-patch one slot's name and one card image and check every listed screen in every language.

## Phase 1 - Core library (src/core, pure TS, unit tested with synthetic data)
- Zip reader/writer (vendored fflate, MIT) with CRC32; SHA-256 through WebCrypto; ROM validator naming any missing/mismatched file.
- RomImage: cpu<->file addressing, byte-swap aware read/write, free-space allocators for P1, C1/C2 tiles and palette rows.
- Parsers/serialisers: course directory, hole header, RLE map, object/marker/cup-grid/pin lists, special tables, course name strings, for all 4 courses.
- Asset decoders: tiles, palettes, frames -> ImageBitmap atlases built in a Web Worker and cached in memory only; every asset tagged with its source course and the palette/backdrop it needs.
- Asset encoders (for user assets and generated art): image -> 15 colours + transparent, RGB555 palette, 16x16 tiles in C1/C2 planar format, multi-part frame records; dithering options, tile de-duplication, and a preview of the result as the hardware will show it.
- Text renderer: draws a name with the game's own font glyphs (read from the ROM at runtime) into fix-layer codes or new sprite tiles, with the original spacing and colours.
- Stable game-asset ids: a catalogue built at runtime from the user's original ROM, with ids like "usa/tree/3" or "terrain/bunker-edge/ne"; ids are names only, no bytes, so course files can refer to game assets safely. The catalogue always comes from the unmodified files, so it does not change when slots are overwritten.
- Physics data reader: surface table 0x7346, slope tables, club/bag tables for distance estimates.

## Phase 2 - BYO-ROM gate and storage
- Landing screen explains the requirement; file picker plus drag-and-drop for turfmast.zip; everything else stays locked until validation passes.
- Optionally remember the ROM in IndexedDB on this device (explicit opt-in, forget button); never uploaded anywhere. Strict CSP, no network requests.
- Project autosave in IndexedDB; user asset library in IndexedDB.
- If the user loads an already-modified zip, show which slots differ from the original (hash check) and ask for the original zip, since the catalogue and clean exports need it.

## Phase 2b - Shareable course file (XML, no ROM needed to share)
- Format: .ntmcourse.xml with a versioned XSD in the repo, namespace and formatVersion attribute, and migration code for older versions.
- Contents: course metadata (full name, short in-game name, country-style label, author, description, licence, created/edited dates, editor version, preferred slot as a hint only), artwork settings (which hole or view each generated picture uses, colour choices, or a reference to a user-supplied image asset), per hole: par, size, theme reference, terrain map (RLE text or base64 of terrain ids), objects (catalogue id or custom asset id, x, y, flags), pin positions, mounds, wind settings, hole name and notes.
- Generated artwork is not stored in the file; it is rebuilt from the course and the user's ROM at export, so the file stays free of game graphics.
- A course file is slot-independent: the slot is chosen at export time, so the same file can go into any slot.
- Game assets appear only as catalogue ids, never as pixels, palettes or ROM data. On load, ids are resolved against the user's own ROM; missing ids show a placeholder and a warning.
- Custom user assets used by the course are either embedded (option) as their own asset-pack XML block or referenced by id + SHA-256 so they can be supplied separately.
- Guard: before export and on import, check that no embedded image or palette matches game data from the loaded ROM (tile hash comparison); refuse to embed matches.
- Loading: open from disk, drag-and-drop or paste; works any time after the ROM gate; strict XML parsing (no external entities, size limits, schema check) since files come from other people.
- Viewing a course file without a ROM: show metadata and a plain colour schematic of the layout (no game art), with a note that the ROM is needed to edit.

## Phase 2c - Custom objects and assets (import/export)
- Asset editor: import PNG (or a sprite sheet), crop, set the transparent colour, cut to 16x16 tiles, reduce to 15 colours, set the anchor point, shadow and collision box, choose a behaviour from the game's existing ones (tree/obstacle, bush, flat decoration, water, terrain texture with a surface type), add name, author and licence.
- Asset types: scenery object (single or animated frames), terrain texture set (with edge/corner pieces for auto-tiling), backdrop/sky band (only if Phase 0c proves it can be swapped), course artwork override (card picture, emblem/flag).
- Asset pack file: .ntmassets.xml (same versioned schema family) holding the assets as PNG data, palette, behaviour and metadata; import/export single assets or whole packs; assets keep a stable id and content hash.
- Editor palette shows a "Custom" and "Packs" tab next to the per-course filters; custom assets use the same placement, validation and budget meter as game ones.
- Budget checks: free C-ROM tiles, P1 space and palette slots left after export, both per hole (what is on screen at once) and across every custom course in the export (a custom asset used by several courses is stored once).

## Phase 2d - Groundwork for a future project asset repository (later add-on)
- Design the asset-pack format now so official packs are just signed .ntmassets.xml files with a manifest (id, version, licence, author, hash).
- Leave a slot in the build for bundled packs (inlined into the HTML) and in the UI for "load pack from URL" (off by default, user opt-in since the page otherwise makes no network calls).
- Rules for the repo: original art only, licence stated per asset (e.g. CC0 / CC-BY), the same no-game-data audit runs on the pack folder.

## Phase 3 - Editor (intuitive drag-and-paint editing)
- Layout: course overview strip with 18 hole cards, main canvas, brush palette, inspector, validation panel.
- Top-down map view rendered from real ROM tiles; zoom, pan, grid toggle, minimap, smooth navigation between holes.
- Brush and object palette has a course filter (All / USA / Germany / Japan / Australia / Custom / Packs), so content from every course and user assets can be placed in any hole.
- Per-hole theme picker (backdrop, sky, parallax, waterfall/cliff effects, palette set) taken from any of the four courses.
- Brushes for every terrain class: fairway, rough, deep rough, bunker/sand dunes, green, fringe, water, OB, cart path/sidewalk, tee box, cliffs; auto-tiling picks correct edge/corner/shape tile ids so borders look like the original.
- Stamps and objects: trees and other scenery from all courses, tee, pin positions (all 8 pin pairs), mounds/height points, rock pillars, distance markers; drag, rotate where supported, delete.
- Tools: paint, rectangle, fill, freehand shape, eraser, eyedropper, select/copy/paste, mirror; undo/redo stack; per-hole par, wind flag, hole name.
- Distance tools: live ruler in yards, tee-to-pin and per-shot carry rings using the game's club distances, elevation/slope overlay.
- Start from scratch: new course templates (blank, par-3/4/5 skeletons), plus import of any original hole from any course as a starting point (read from the user's ROM at runtime).
- Course settings panel: name fields (short in-game name and country-style label) that only accept characters the game's font has, with a live counter and a preview of the name drawn in-game style on each screen where it appears (select card, scorecard, best-score table, memory card); an error if it doesn't fit.
- Course artwork panel: live previews of every generated picture (see Phase 5b) as the game will show them, with controls to pick the featured hole, camera angle, colours and crop, or to replace any picture with an uploaded image.
- Workspace can hold several open courses at once (tabs), so a user can build up to four for one export.
- File menu: new, open/save course XML, import/export asset packs, export ROM set.
- Live validation with clickable errors (map too big, too many objects, unreachable green, object order, missing tee/pin, name too long or bad characters) and the palette/sprite/tile budget meter.

## Phase 4 - Preview and playtest
- In-game style perspective preview that reimplements the course strip renderer (behind the ball, rotatable), compared against MAME screenshots; custom assets drawn the way the hardware will show them.
- Lightweight JS playtest: aim, power, ball flight/bounce/roll using the surface values read from the ROM, lie detection, hole-out.
- Generated hole-overview map matching the pre-hole screen built by hole_screen_build.

## Phase 4b - Test in a real emulator inside the browser (optional panel)
- Candidates to evaluate: (a) MAME built to WebAssembly with Emscripten, limited to the Neo Geo driver (SOURCES=src/mame/snk/neogeo.cpp), the same core used for our dev tests; (b) FinalBurn Neo built to WebAssembly (e.g. the libretro core used by EmulatorJS or webrcade, or the @mantou/fbneo npm build); (c) a hosted player like webrcade (rejected if it needs network access).
- Score each on: does turfmast run correctly, download size, licence (MAME GPL-2.0+, FBNeo non-commercial only), can it start from an in-memory zip, can it write RAM so we can jump straight to a chosen course and hole (dev_flags bit 0 at 0x100000 enables the game's own debug hole select; course_index 0x10D4B8), audio, input mapping, save states.
- The emulator also needs the Neo Geo BIOS (neogeo.zip); the user supplies it the same way as the game zip, and it is never bundled.
- Flow: "Test in emulator" builds the export in memory (with the current slot assignments, names and artwork), boots it, optionally jumps to the course and hole being edited, or to the course-select screen to check names and art.
- Packaging: the emulator is too big for the main page, so ship it as a separate optional file loaded on demand next to index.html (plus a "full" single-file build with it inlined for offline use); the editor works without it.
- Fallback if none pass: keep the JS playtest and document the desktop MAME steps.

## Phase 5 - Export to ROM set
- Export dialog: four slot rows (USA, Germany, Japan, Australia); for each, pick "keep original" or one of the open/saved custom courses; a course can't go into two slots; show the space and palette budget for the whole selection and the name each slot will show.
- Build a new P1: for every replaced slot, encode its 18 holes, place blocks in the freed spans or the shared free pool, repoint that slot's course table, patch the course/hole-keyed tables and the course-indexed asset tables/loader from Phase 0b for that slot, then re-run the parser and RLE round-trip on the result. Slots left as original stay byte-identical.
- Custom assets: write their tiles into free C1/C2 space, frames/palettes/override tables into free P1 space, stored once even if several courses use them; when nothing needs new tiles, C1/C2 stay byte-identical to the user's files.
- Write a new turfmast.zip (unchanged files copied, modified 200-p1.p1 and, if needed, 200-c1.c1/200-c2.c2/200-s1.s1) for download; also offer the raw changed files and IPS/BPS patches. Save the slot assignment as a small export profile (XML, course references only) so the same export can be rebuilt later.
- Explain that MAME will warn about a checksum mismatch (expected) and give flashing notes for real hardware (2 MiB P1, C-ROM pair interleave, word-swap convention, flash-cart formats).

## Phase 5a - Course names in the ROM
- Write the short name and the label into every text place found in Phase 0d (best-score names, memory-card names, scorecard/round headers, any other string table), padded to the field length.
- Where a name is pre-drawn art (e.g. on the course-select card or a title banner), draw the new name with the game's own font into new tiles and point the frame at them.
- For language variants (e.g. kanji course names on Japanese settings), use the custom name in every language so it shows correctly whatever the machine's region.
- Memory-card note: saved best scores on a card still store the slot index, so they will show under the new name; warn the user about this.

## Phase 5b - Generated artwork for each custom course
- Per-hole preview pictures (course table +4/+0xC frames, the pre-hole screen and hole overview): render each hole top-down from the user's map in the same style, size and colour count as the original frames, quantise to the original palettes where possible to avoid using extra palette slots.
- Course map image: lay out all 18 hole thumbnails (auto-arranged, or user-arranged on a canvas) in the original image's size and style.
- Course-select card and any course introduction picture: render the user's chosen featured hole with the perspective renderer from Phase 4 (or a top-down view), add the name, and fit it to the original frame's size and palette.
- Emblem/flag spots: pick an emblem from any original course or upload one.
- All generated pictures go through the same image -> tiles -> frame encoder as custom assets, with tile de-duplication and the shared space budget; if space runs short, offer smaller or simpler versions rather than failing.
- Every generated picture can be overridden by a user image in the Course artwork panel; an override is a user asset and can be shared in the course XML.

## Phase 6 - Verification
- Unit tests (Vitest) with synthetic fixtures; local-only ROM tests for round-trip of all 72 holes and an export that reproduces the original P1 byte for byte when no slot is replaced.
- Course XML: schema tests, save -> load -> save gives identical XML, old-version migration tests, hostile-file tests (huge files, entity expansion, bad ids), and a check that exported XML contains no game data.
- Asset packs and artwork: image -> encode -> decode gives the expected pixels; tile writes stay inside the free-space map; generated art fits each frame's size and palette.
- Names: every allowed character renders, too-long or unsupported names are refused, and each place from Phase 0d shows the new name in MAME screenshots for every region/language setting.
- Slot tests: export one custom course into each slot in turn, then all four at once, and check that untouched slots are unchanged and every slot plays in MAME with its own name and artwork.
- Cross-course and custom-asset tests: courses built from other courses' holes, mixed assets and custom objects, checked in MAME by screenshot.
- MAME acceptance: headless Lua run plays all 18 holes of every replaced slot through inputs only, checks for traps/watchdog resets (including the known 0x63504 divide-by-zero), visits the course-select, scorecard and results screens, and saves screenshots.
- Same exported zip booted in the chosen browser emulator in a Playwright test.
- Playwright tests of the HTML page (ROM gate, editing, XML save/load, asset import, naming, artwork overrides, slot selection, export) using a ROM path given by an environment variable.
- Browser matrix: Chrome, Firefox, Safari; performance target 60 fps panning.

## Milestones
- M0 format spec + round-trip + cross-course asset audit + free-space map + course identity inventory, M1 ROM gate + read-only viewer of all four courses, M2 editor MVP (terrain + objects from all courses + course XML save/load), M3 export of one course into any chosen slot that plays in MAME, M4 custom names, M5 multi-slot export (up to four custom courses), M6 custom assets and packs, M7 generated course artwork, M8 browser emulator pick + in-page testing, M9 perspective preview + playtest, M10 polish, docs, release; later add-on: project asset repository.
