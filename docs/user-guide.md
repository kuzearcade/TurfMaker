# User guide

## 1. Open the editor and provide your ROM

1. Open `index.html` in a current browser (Chrome, Edge, Firefox or Safari).
2. Pick or drag in your MAME **`turfmast.zip`** (the nine `200-*` files). The page checks every file
   against known SHA-256 hashes and shows a per-file result.
   - A `neogeo.zip` (BIOS) or a broken zip is refused with an explanation.
   - An already modified set is detected; the editor asks for the original, because it needs unmodified
     data to build its catalogue and clean exports.
3. Optional: tick **Remember on this device** to keep the zip in this browser's storage (IndexedDB).
   Use **File > Forget ROM** to remove it. The ROM never leaves your computer.

**Only want to play the Christmas courses?** Open <https://turfmaker.app/#christmas>, choose your `turfmast.zip` and press **Make the Christmas ROM**. The new
`turfmast.zip` lands in your downloads, with all four courses in it. The same button is on the normal start page after you chose your ROM, and in the editor under
File → **Ready-made course sets…**. Keep your original file: the new one has the same name.
**Test the Christmas ROM in browser** next to it plays the courses right in the page; it asks for your `neogeo.zip` (the Neo Geo BIOS) once.

## 2. The screen

- **Top bar:** File menu, undo/redo, course tabs (several courses can be open), Course settings,
  problems counter, Export ROM.
- **Left:** tools, brush size, the palette with filters *All / USA / Germany / Japan / Australia / Custom /
  Packs*. Terrain is grouped in folding families (Solid ground, edges, greens, bunkers, cart paths, water,
  bridges/cliffs, sea cliffs, free-form art). Course markers and objects follow, then Third Party Content, which
  is folded away until you click its heading; inside, each category (Christmas, Trees, Cacti and desert plants,
  Rocks, Logs, flowers and props) folds the same way.
- **Centre:** the hole, drawn with the game's own tiles. Tee at the bottom, green at the top.
- **Right:** minimap, hole inspector (name, par, wind, theme, yardage, notes, size, import original, randomize),
  selection inspector, checks list grouped by hole (click a problem to jump to it).
- **Bottom:** the 18 holes.

## 3. Tools and shortcuts

Press **?** in the editor for the full list.

| Key | Tool / action |
|---|---|
| B | Paint terrain |
| R | Rectangle |
| F | Fill area |
| E | Eraser |
| K | Green slope (16 directions, strength 0-3) |
| I | Pick terrain (eyedropper) |
| V | Select / move (objects, pins, tee, areas) |
| O | Place object |
| U | Ruler (yards) |
| H | Pan (also Space-drag, middle or right drag) |
| [ / ] | Smaller / bigger brush |
| + / - / 0 | Zoom in / out / fit hole (mouse wheel zooms) |
| G | Toggle grid |
| PageDown or . / PageUp or , | Next / previous hole |
| Ctrl+Z, Ctrl+Y (Ctrl+Shift+Z) | Undo, redo (one step per brush stroke) |
| Ctrl+C, Ctrl+V, M, Shift+M | Copy area, paste, mirror clipboard left/right, top/bottom |
| Delete / Backspace, Esc | Delete selection, cancel |
| Ctrl+S, Ctrl+O, Ctrl+Alt+N | Save course XML, open course XML, new course |

Distances: 1 cell = 16 map units = 4 yards. The distance overlay shows tee to the selected pin and the
range over all 8 pins.

## 4. Painting terrain

- **Solid ground** brushes (fairway, rough, heavy rough, green, out of bounds, water hazard, sea, cart path,
  bunker) paint *surfaces*. With **Automatic edges** on, the editor picks the game's edge, corner and
  shape pieces so borders look like the original courses. Greens get a fairway collar automatically.
- **Style:** prefer one course's pieces (e.g. Japan bunkers) or mix all.
- **Individual pieces** (any family, or the eyedropper) paint one raw terrain word, for bridges, cliffs,
  waterfalls and other picture pieces that auto edges never choose.
- **Green slope** sets the break direction and strength used by the putting physics.
- Limits of auto edges: a cell can only mix two surfaces, so three-way joins get a straight cut; very
  large single-direction slopes show a grid pattern (use gradients).

### Randomize a hole

**File → Randomize hole…** (or **Randomize hole…** in the hole inspector) makes a complete hole: fairway, green with
slopes, 8 pins, tee, bunkers, water, trees and cart path. It needs your ROM, because it plans the hole
around the real club distances.

- **Par:** 3, 4, 5 or any. **Difficulty:** changes fairway and green size, carries, bunkers, trees and slopes.
- **Scenery:** keep the hole's theme, pick a course, or let the seed choose.
- **Seed:** the same seed and settings always give the same hole, so you can share a seed. **Reroll** picks a new one.
- The preview shows a safe route (white) that every golfer can reach and a bold route (red) for long hitters.

**Replace hole** overwrites everything on the current hole, including its size, name and notes. It is one
undo step (Ctrl+Z). The strategy and the seed are written to the hole's notes.

## 5. Objects, tee, pins, mounds

- Trees and objects come from all four courses. Every hole needs one tee and 8 pin positions; up to 2
  height mounds.
- A mound raises the ground up to 8 cells around it. The game draws everything on raised ground 12 pixels
  (3 yards) higher, so the editor shows pins, tee and objects there higher too; X and Y in the Selection
  panel are the real position. Put all pins of a hole on the mound or none of them.
- The map shows the hill as a shaded ring, the way the original holes do, and the exported game shows the same ring
  in the overhead view. The ring is laid over fairway, rough and out of bounds only; paths, bunkers, water, heavy
  rough and your own textures keep their look. Balls that land on the ring kick and roll down the slope, as on the
  original hills. Move or delete the mound and the ring follows.
- The flag, tee and mound records are managed by the Tee / Pin / Mound tools (they are not shown as
  normal objects).
- Mixing tree types from different courses works: an export patch makes each tree collide as its own
  type and draw its own canopy.

## 6. Themes

Each hole's **theme** chooses the scenery (backdrop, sky, horizon, scene colours, shot-result backdrops)
and the music from any of the four courses. Per course (Course settings) you can also choose the voice
line and the clubhouse ("Final Day Start") scenery from one of the originals, and the **scorecard background**:
**Match this course** (the default) uses the course intro picture, the picture between holes or the sky of the course, slightly darkened, and for courses with
original scenery the photo that belongs to it. You can also keep the export slot's own photo or pick one of the four.

**Your own sky (Theme manager).** File → Theme manager… or **Themes…** next to the hole's theme opens the
theme manager. **New theme…** or **New theme from a picture…** opens the theme editor: load a picture (wide
panoramas work best; the band is 512 × 96 pixels and wraps once per full turn), choose how it fits, check the
seam with the "Turn the view" slider, pick the **base course** (golfer scene colours, the picture behind the
shot result, how the lower band scrolls, default music), optionally other music, and how many palettes
(up to 4 × 15 colours). **Ground** turns the grass into snow, desert sand, dry grass or moonlit snow (snow by night, for dark skies) on the holes that use
the theme: in play, on the putting screen, on the maps and in the pictures before and after a hole. Tees, putting greens
and the game's trees change with it; your own objects keep their colours. The clubhouse picture follows the first hole.
The editor's map and Playtest show it too; untick **Ground colours** next to Grid to edit in the normal green. The preview shows the colours the game will use. Saved themes appear in every hole's
theme list; **Use on this hole** / **Use on all holes** apply them. **Export** writes a `.ntmtheme.xml` to
share, **Import theme…** reads one (or an asset pack), **Duplicate…** copies a custom theme, and
**New theme on this base…** on an original theme copies only its settings (never its picture). Courses embed
their custom themes when "Embed my assets" is on, and the export writes them into the ROM (sprite tiles,
palettes and a small patch; the export dialog shows the space used). Format notes:
[custom-themes.md](format/custom-themes.md).

### Music

Under **Music** in the course settings or the hole inspector you choose one of the original tunes or a song. File → **Music…** lists the songs, plays them and imports your own MIDI files.
Everything about files, limits and licences: [music.md](music.md).

## 7. Names and artwork

- **In-game name:** 1-8 characters (A-Z, 0-9, space, . - '). This is real text in the best-score table.
- **Label:** 1-12 characters (also !), shown instead of "USA", "GERMANY", etc. in generated art.
- **Tournament titles** (stroke play and match play): up to 24 characters.
- **Yardage:** each hole's board yardage is computed along the fairway; you can override it per hole.
- **Course artwork panel:** previews every generated picture (hole pictures, strip maps, HUD labels,
  par rows, title banners, logo, select-screen card and panel). Choose the featured hole, camera angle
  and dithering, or replace any picture with your own PNG.
- **Course thumbnail** (File menu, Course settings, or the artwork panel): your own picture on the
  course's card of the game's course select screen. Choose or drop a PNG, JPEG, WebP, GIF or BMP, then
  crop it (zoom and position) or fit the whole picture, and pick the dithering. The preview shows the
  card at the game's size and colours (72x56 pixels, 15 colours) with the course name on top. The
  framed picture is saved inside the course file, never uploaded; **Remove** goes back to the picture
  made from the featured hole. Pictures that contain game graphics are refused.
- **Full-screen pictures** (artwork panel, first four entries): **Course intro picture** (after picking the
  course and behind the best scores), **Clubhouse picture (before the round)** and **Picture between holes**
  (behind the golfer and the spectators) and **Scorecard background** (standings, scorecards and match play). Until you choose one, the game's own picture is shown (the scorecard follows the course settings). Choose or
  drop any picture and frame it as for the thumbnail; the preview shows the colours the game can display
  (up to 16 palettes of 15 colours, one palette per 16x16 block). Intro, between-holes and scorecard pictures are
  320x224 pixels, the clubhouse picture 320x112. Keep important things away from the middle and right of the
  picture between holes, where the golfer stands, and from the lower half, where the spectators stand; the
  game also moves it slowly to the left. If there is no room left for your scorecard picture, the export says so and uses the automatic one.

## 8. Custom objects, textures and asset packs

- Open the asset editor, import a PNG (or sprite sheet), crop, choose the transparent colour, colour
  reduction (15 colours + transparent) and dithering, set the anchor and collision box, and choose a
  behaviour: **obstacle** (collides like a tree) or **decoration** (no collision). Max 256x256 pixels,
  one frame. Terrain textures keep the behaviour of a chosen surface (fairway, rough, ...).
- **Texture layout** (asset editor):
  - **Single tile**: one 16x16 picture repeated in every cell.
  - **Repeating pattern**: a bigger picture (for example 32x32 or 64x64, at most 128x128) repeats
    across the area seamlessly. Each 16x16 part uses one free game tile of that surface, so big
    patterns use more of the shared room (the editor warns above 16 parts).
  - **Piece sheet**: the 48x80 guide; only the middle fill piece is used. The game's own edge
    pieces join a textured area to its neighbours.

  The layout is guessed from the picture size; change it if the guess is wrong.
- **Colours.** A texture must use one of the game's existing terrain palettes. The editor tries each
  suitable palette and keeps the one that looks closest to your picture, matching colours as the
  eye sees them and keeping colours that are different in your picture different on screen. If
  two colours still end up looking the same, the editor says so; pick colours closer to the game's
  greens or turn dithering on. On holes whose theme changes the ground, the texture is matched to the changed
  colours (snow has white and blue-grey rock for out of bounds). Use a texture on one kind of ground only;
  the export warns when it is mixed. **Preview on** in the asset editor shows it on each ground.
- Painted textures behave exactly like their surface in the checks panel and in Playtest. In
  Playtest, the game view of a hole with custom objects or textures runs on the same patched ROM an
  export would build, so your objects appear there exactly as in the game. The 3D ground keeps the
  surface's standard look, as in the game.
- Assets live in your browser library; export/import single assets or **.ntmassets.xml** packs.
  Images that match graphics from the game are refused.
- Custom objects use spare graphics space in the ROM; the export dialog shows how much is left. When there is
  not enough for everything, objects close to the golfer are drawn smaller and the export says so.

### Third Party Content

File → **Third Party Content…** shows what ships with the editor, with the author, licence and source link of each item:

- **Skies** (20): put one on this hole or on all holes. They are also in every hole's theme list and in the
  Theme manager. The snow skies, the two desert skies and the four Christmas skies also change the ground to match (two of the Christmas ones to moonlit snow). A sky uses up to 192 of the roughly 850 free picture tiles of an export, so for example four different skies fit,
  or two skies and about five typical objects.
- **Objects** (76): trees, cacti, rocks and props, and a Christmas set: decorated trees, snowmen, Santa, reindeer, candy canes, presents,
  lanterns, strings and arches of lights, a cottage and more, most of them in a daylight and a night version. **Place on the map** selects one for the object tool; they are also in
  the palette under *Third Party Content* (click the heading, then a category, to open it). Each different object needs tiles from the same free space (its card shows how many);
  placing the same one again costs nothing. Trees, rocks and big props stop the ball; flowers, agaves, stumps, logs and signs do not.
- **Ground textures** (5): snowy crags, a sea of clouds, firs seen from above (day and night) and ice floes. **Paint with it** selects one
  as the terrain brush; they show on the overhead map and in flight.
- **Hole templates** (10): original layouts by the Turf Maker project on classic design ideas (Redan, Cape, island green and
  so on). A template replaces the hole but keeps its theme, wind and music; one Undo brings the old hole back.

The skies, objects and textures are, apart from a few of our own, by other artists, who released them under CC0 1.0 (public domain dedication), so courses that
use them can be shared freely. They are not part of the game, and no game graphics are included. Everyone is named under
Help → Credits and in [THIRD_PARTY_NOTICES.md](../THIRD_PARTY_NOTICES.md). To hide a pack, turn it off in File → Asset library….

## 9. Saving and sharing

- Courses autosave in the browser. **File > Save** downloads a **.ntmcourse.xml** file.
- A course file contains no game data: terrain values, positions and names only, with game assets referred
  to by name (for example `game:usa/obj/a`). Your custom assets can be embedded or supplied separately.
  Anyone with their own ROM can open it. Generated artwork is rebuilt at export, not stored.
- **Course sets:** **File → Save course set…** puts up to four courses, each with its slot, into one **.ntmset.xml** file.
  **File → Open course set…** (or Open course XML…, or dropping the file on the page) opens all of them as tabs. While they are
  open, Export ROM fills in all their slots by itself. Autosaved courses can go into a set too. After a restart, restored
  courses are no longer tied together: choose the slots by hand, or save and open the set again.
- **Ready-made sets:** **File → Ready-made course sets…** has a Christmas set of four courses: Snowman Valley, Trail of Lights,
  Summit Ridge and North Pole. The files are also in the repository's [courses](../courses/) folder.

## 10. Export

1. Click **Export ROM...**. For each slot (USA, Germany, Japan, Australia) choose *Keep original* or one of
   your courses. A course can only fill one slot; up to four custom courses per export.
2. Check the budget meters (program ROM space, graphics tiles, palettes, and the shared water-crossing /
   cliff / waterfall tables, which hold 6 / 6 / 3 entries across all four slots) and fix any problems.
3. **Build**, then download:
   - `turfmast.zip` with only the changed files replaced (usually `200-p1.p1`, plus `200-c1.c1` and
     `200-c2.c2` when artwork or custom graphics are used);
   - the raw changed files;
   - **IPS** or **BPS** patches per changed file (apply to your original files);
   - an export profile XML (which course went where; no game data).

## 11. Playing your courses

- **In the page:** the Playtest mode plays the current hole with physics ported from the game.
  **Test in emulator** (if the emulator files are installed next to the page; see docs/emulator.md) boots
  the export with your own `neogeo.zip` and can jump to the hole you are editing.
- **MAME:** put the exported `turfmast.zip` in your ROM folder (keep a backup of the original). MAME
  prints **"WRONG CHECKSUMS"**; this is expected for a modified set and the game runs normally.
- **Real hardware:** write the changed files to a flash cart or EPROMs. `200-p1.p1` is 2 MiB, stored
  with the high and low 1 MiB halves swapped and 16-bit words byte-swapped as in the MAME set (MAME's
  `ROM_LOAD16_WORD_SWAP` layout); convert to your cart's format if needed. `200-c1.c1` / `200-c2.c2`
  are an interleaved pair (odd/even bitplanes) and must be written together. Check your flash cart's
  documentation for the file layout it expects.

## 12. Limits (from the format research)

- Map size: up to 12,800 cells; above 11,115 (the largest original, 57x195) gives a warning.
- Room around the green: the centre of the green should be at least 9 columns from the left edge and 11 rows
  from the top and bottom of the map, or the hole seems to jump to another spot when you putt (the Checks
  panel warns). Too little room on the right is fixed by the export, which widens the map.
- Objects: 45 records per hole; 2 height mounds; 8 pins; green outline up to 50 points.
- Trees (types 4/5/0xA/0xC) must be in non-decreasing y order (the editor sorts automatically).
- More than 20 trees in view at once halts the game; the 3D view draws only 13 / 9 / 4 trees per band.
- Shared tables across all slots: 6 water-crossing bands, 6 cliff records, 3 waterfall sounds.
- In-game name 8 characters; label 12; titles 24.
- Custom objects: one frame, 256x256 max, about 850 spare graphics tiles in total,
  shared with custom skies (up to 192 each) and full-screen pictures (up to 280, 140, 280 and 280). Original pictures
  that no course shows any more add to this: up to about 3840 when all four courses bring their own.

## 13. Hints and catches

Practical tips and the surprises to watch for (resizing, object and tree limits, the 3D view,
custom assets, names, export): see [tips-and-catches.md](tips-and-catches.md).

## 14. Tutorial

New to the editor? **Help → Tutorial: build your first hole** walks you through one hole in 15 short
steps: the map, moving around, Resize, painting rough, fairway, green and slope, a bunker and a pond,
the tee, pins and distances, trees and the object limit, name/par/wind, the Checks panel, Playtest,
saving and what to do next. It runs on its own **Tutorial course** tab, so your courses are never
touched; each step lights up the control to use and moves on when you have done it, or press
**Do it for me** (every action can be undone). The tutorial is also offered in the bar under the map
when the editor opens with a new course (**Don't show again** hides it), on the **Welcome back**
dialog and in the keyboard shortcuts panel (**?**). When you exit or finish you choose whether to
keep the Tutorial course open or close it.

## 15. About, credits and legal

**Help → About Turf Maker**, **Credits** and **Legal** (also linked at the bottom of the ROM screen) show the
version, the source code and issue links (<https://github.com/kuzearcade/turfmaker>), who made the parts
Turf Maker uses (including MAME, which powers the test emulator), and the legal notes: Turf Maker is an
unofficial fan tool, contains no game data, and the emulator is GPL-licensed MAME. Details:
[credits.md](credits.md) and [legal.md](legal.md).
