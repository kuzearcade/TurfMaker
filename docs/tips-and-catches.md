# Hints and catches

Practical notes for building courses. Each item is a **Tip** (something that helps) or a **Catch**
(something that can surprise you), with what to do about it. Limits come from the game itself and are
checked by the editor's Checks panel and the export dialog.

Contents:
[Shaping holes](#shaping-holes) ·
[Terrain painting](#terrain-painting) ·
[Objects and trees](#objects-and-trees) ·
[Greens and slopes](#greens-and-slopes) ·
[3D view](#3d-view) ·
[Custom assets](#custom-assets) ·
[Names and artwork](#names-and-artwork) ·
[Themes](#themes) ·
[Export and limits](#export-and-limits) ·
[Testing](#testing)

## Shaping holes

- **Tip: the map is always a rectangle.** That is how the game stores a hole. Shape the course by
  painting inside it: out of bounds is the background, then rough, fairway, green, hazards on top.
- **Tip: orientation and units.** The tee is at the bottom of the map and the green at the top, as in
  the original courses. One cell is 16 game units; 4 units are 1 yard, so a cell is 4 yards.
- **Catch: Resize keeps the top-left corner fixed.** Making a hole taller adds rows at the bottom;
  making it shorter cuts rows off the bottom, which is usually where the tee is. New cells are out of
  bounds. Resize does not move objects, the tee or pins.
  *What to do:* check the tee, pins and objects after resizing. If you need room at the top, resize
  first, then select the painted area (V), copy it (Ctrl+C) and paste it higher up.
- **Catch: map size.** At most 12,800 cells (width x height). Above 11,115 cells (the largest original
  hole, 57x195) the editor warns, because bigger maps have not been proven in the game.
  *What to do:* stay at or below 11,115 cells, or test a bigger hole in the emulator.
- **Catch: the border.** The ball is kept 32 units (2 cells) inside the map edge, and the outer frame of
  cells is the hidden border. *What to do:* keep the tee, pins and play area away from the edge; the
  Checks panel warns when the tee is inside the border.

- **Tip: start from a random hole.** **Randomize hole…** gives you a finished, checked hole to edit further.
  Write down the seed and settings if you want the same one again; the seed is also in the hole's notes.
- **Catch: Randomize replaces the whole hole**, including its size, name and notes. *What to do:* press Ctrl+Z if you
  want the old hole back, or work on an empty hole.
- **Catch: random holes use the common ground pieces only.** No cliffs, bridges or custom assets, and a creek bank
  can show a straight cut where fairway and rough meet the water. *What to do:* touch these spots up by hand.

## Terrain painting

- **Tip: paint surfaces, not tiles.** With **Automatic edges** on, the solid-ground brushes (fairway,
  rough, heavy rough, green, out of bounds, water hazard, sea, cart path, bunker) pick the game's edge
  and corner pieces for you.
- **Tip: style.** Choose one course's style (for example Japan bunkers) or mix all; the difference is
  mostly in bunker shapes.
- **Catch: two surfaces per cell.** A cell can only mix two surfaces, so where three meet (a bunker
  touching a green and its collar) one of them gets a straight cut along the cell edge.
  *What to do:* leave a cell or two between features, or accept the cut.
- **Catch: picture pieces are never automatic.** Cliffs, bridges, waterfalls, rocks and sea cliffs are
  not chosen by Automatic edges. *What to do:* paint them with individual pieces from the palette
  families, or pick one from an original hole with the eyedropper (I).
- **Catch: thin cart paths** may show small steps. *What to do:* make paths a bit wider or smooth
  corners by hand with individual pieces.
- **Tip: start from an original.** "Import original..." copies any hole from any of the four courses as
  a starting point.

## Objects and trees

- **Catch: 45 records per hole, and more are counted than you place.** The limit includes the flag, the
  tee and mounds, plus the 3D-view markers the export adds for painted greens, bunkers and ponds.
  The Checks panel counts all of them and says how many are 3D-view markers.
  *What to do:* remove objects, or merge or remove painted bunkers and ponds.
- **Catch: at most 2 height mounds and 8 pin positions** per hole. A hole needs a tee and at least one
  pin; the export fills unused pin positions.
- **Catch: too many trees in view halts the game.** If more than 20 course trees (palms, pines, round
  trees) are in view around the ball at once, the original game stops. The editor shows an error when
  this holds over an area and a warning for a thin edge case (one original hole, Germany 10, has one).
  When an export installs the tree patch (see the next item), running out only means some trees lose
  their canopy, so it becomes a warning. *What to do:* spread dense groups of trees out.
- **Tip: trees from different courses can be mixed.** The export then installs a patch so each tree
  collides as its own type and draws its own canopy.
  **Catch:** with that patch, trees beyond the 20 in view get no canopy over the ball (the game keeps
  running).
- **Catch: the 3D view behind the golfer shows at most 13 trees** near the tee (fewer further away);
  the rest are simply not drawn there. The editor warns when a tee has more around it.
- **Tip:** trees are sorted by y automatically; the game requires that order.

## Greens and slopes

- **Tip:** painting a green adds a fairway collar where it meets rough or out of bounds, like the
  originals.
- **Tip:** the Green slope tool (K) sets the downhill direction and a strength of 0-3; the putting
  physics uses it.
- **Catch: one slope over a large area shows a grid pattern.** *What to do:* use gradients: vary
  strength and direction across the green, as the original greens do.

## 3D view

- **Tip: the view behind the golfer is built from lists, not drawn from the map.** The editor and export
  regenerate those lists (fairway outline, water crossings, green, bunker and pond markers) from your
  painting, so painted features show up there.
- **Catch: narrow creeks may not show from the tee.** A 3-cell creek did not appear in the 3D view from
  the tee in testing; an 8-cell creek did. *What to do:* make water that should be seen from the tee
  wider, and check it in Playtest.
- **Catch: custom textures** keep the surface's standard look in the 3D view (see below).
- **Tip:** Playtest's game view runs the game's own drawing code, so what you see there is what the game
  shows.

## Custom assets

- **Catch: custom textures change the overhead map only.** The 3D view keeps the surface's normal look.
- **Catch: at most 8 textures per hole.**
- **Catch: texture colours come from the game's existing terrain palettes.** The editor picks the closest
  palette and warns when two of your colours end up looking the same.
  *What to do:* use colours near the game's greens, or turn on dithering.
- **Catch: one ground per texture.** A texture is matched to the ground of its holes (snow, desert, ...). Used on holes
  with different grounds, it is matched to normal grass and looks wrong on the others; the export warns.
  *What to do:* duplicate the texture, one copy per ground.
- **Catch: no custom edge pieces.** A textured area joins its neighbours through the game's own edge
  pieces.
- **Catch: free texture room depends on the surface.** Fairway and out of bounds have plenty, green some
  (flat only), sea a few, rough and hard surface almost none, and heavy rough, bunker and water hazard
  none. Big repeating patterns use one free tile per 16x16 part.
- **Catch: custom objects** are one still frame, at most 256x256 pixels, and behave like the game's trees
  (obstacle) or have no collision (decoration). They count toward the tree limits above.
- **Catch: flat decorations stand upright in the 3D view** (like a sign). *What to do:* use them for
  things that look fine upright, or keep them away from the tee view.
- **Tip:** the export dialog shows how much graphics space is left; an asset used on several holes or
  courses is stored once.

## Names and artwork

- **Catch: name lengths.** In-game name 1-8 characters (A-Z, 0-9, space, `. - '`); label 1-12 characters
  (also `!`); tournament titles up to 24 characters (same characters as the label).
- **Tip: yardage.** Each hole's board yardage is estimated along the fairway (usually within a few
  yards of how the originals were measured). Override it per hole if you prefer your own figure.
- **Tip:** the Course artwork panel previews every generated picture; replace any of them with your own
  PNG.
- **Tip: thumbnail.** Simple pictures with strong shapes read best on the select-screen card: it is only
  72x56 pixels and the course name covers the lower edge.
- **Catch: only the framed part of a thumbnail is saved.** *What to do:* to frame the original picture
  again after saving, choose the file again.
- **Tip: full-screen pictures** share graphics space with skies and objects. Using the same picture in several
  courses costs nothing extra, and replacing all pictures of all four courses frees the most room.
- **Catch: memory-card best scores.** Scores already saved on a memory card are stored by slot, so they
  will show under your new course name.

## Themes

- **Tip: per hole:** scenery (backdrop, sky, horizon, scene colours) and music can come from any of the
  four courses.
- **Catch: per course only:** the voice line, clubhouse ("Final Day Start") scenery and scorecard
  background are one choice for the whole course (Course settings). The scorecard follows the course's own pictures or sky by default.
- **Tip: your own sky:** File → Theme manager… (or **Themes…** in the hole inspector) makes a theme from
  your own panorama. Only the sky / horizon band is replaced; the base course you choose supplies the rest.
- **Tip: snow and desert.** The theme's **Ground** choice recolours the grass, tees, putting greens and trees to match
  your sky. Your own objects keep their colours, so pick ones that suit it (the packs have snowy pines and cacti).
- **Tip: night skies.** Choose **Moonlit snow** as the ground; day snow looks too bright under a dark sky.
- **Catch: snow on the clubhouse roof** takes 15 to 30 sprite tiles when a course starts on a snow hole; when tiles run
  short the export leaves it out and says so.
- **Catch: the band wraps.** 512 pixels are one full turn of the view, so the picture's left and right edges
  meet. The editor blends the seam when it would show; check it with "Turn the view".
- **Catch: colours and space.** A theme has at most 4 palettes of 15 colours, and each one uses up to 192
  sprite tiles of the space custom objects and textures share (up to 16 custom themes per export).

## Export and limits

- **Catch: shared tables.** Water-crossing bands (6), cliff records (6) and waterfall sounds (3) are
  shared by all four slots. Copying an original course with cliffs into a second slot can run out;
  extra entries are dropped with a warning. The export dialog shows usage live.
- **Tip:** courses that belong together can be saved as one set file (File → Save course set…); opening it brings back all of them with their slots.
- **Tip:** a course file (.ntmcourse.xml) is not tied to a slot; you choose the slot in the export
  dialog, and one course can only fill one slot per export.

## Testing

- **Tip: Playtest first.** It plays the current hole in the page with the game's physics.
- **Tip: Test in emulator** boots your export with your own `neogeo.zip` and jumps straight to the
  hole you are editing (it needs the optional emulator files next to the page; see docs/emulator.md).
- **Catch: MAME says "WRONG CHECKSUMS".** This is expected for a modified set; the game runs normally.
  Keep a backup of your original `turfmast.zip`.
- **Catch: real hardware.** `200-p1.p1` uses MAME's layout (1 MiB halves swapped, 16-bit words
  byte-swapped); `200-c1.c1` and `200-c2.c2` are a pair and must be written together. Check your flash
  cart's documentation for the layout it expects.
