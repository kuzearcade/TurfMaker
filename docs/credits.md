# Credits

Turf Maker is built on the work of these projects and people. The same list is shown in the app under
**Help → Credits**; keep it in step with `src/ui/about.ts`.

Source code and issue reports: <https://github.com/kuzearcade/turfmaker>.

## Emulation: MAME

The in-browser test emulator is a custom build based on **MAME** 0.285 (Neo Geo driver only), compiled to
WebAssembly. It is not an official MAME release. MAME is by the MAME team (MAMEdev) and its many
contributors, <https://www.mamedev.org/>. Licence: GPL-2.0-or-later for MAME as a whole; many individual
source files are BSD-3-Clause. MAME is a registered trademark of Gregory Ember. See [legal.md](legal.md)
for the licence texts and the source offer.

Parts of MAME the build uses, with the copyright holders named in their source headers (all BSD-3-Clause):

| Part | Copyright holders |
|---|---|
| Neo Geo driver and sprite hardware (`neogeo.cpp`, `neogeo_spr.cpp`) | Bryan McPhail, Ernesto Corvi, Andrew Prime, Zsolt Vasvari (thanks to Fuzz; hardware research by Charles MacDonald) |
| Neo Geo cartridge slot and protection devices | S. Smith, David Haywood, Fabio Priuli |
| Neo Geo controller ports | Fabio Priuli |
| 68000 CPU core | Olivier Galibert |
| Z80 CPU core | Juergen Buchmueller |
| YM2610 sound (ymfm) | Aaron Giles |
| uPD1990A real-time clock | Curt Coder, hap |

The desktop MAME harness used during development (`tools/mame/`) runs a stock MAME 0.285.

## Libraries shipped in the page

| Library | Use | Authors | Licence |
|---|---|---|---|
| [fflate](https://github.com/101arrowz/fflate) | zip reading and writing | Arjun Barrett | MIT |
| [fast-xml-parser](https://github.com/NaturalIntelligence/fast-xml-parser) | course, asset and theme XML | Amit Kumar Gupta | MIT |
| [Emscripten](https://emscripten.org/) runtime | inside the emulator files only | Emscripten authors | MIT / University of Illinois NCSA |

## Third Party Content (skies, objects, textures and music)

Art by other people, released under [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) and adapted to the game's
sizes and colours. Every item with its source and changes is listed in
[THIRD_PARTY_NOTICES.md](../THIRD_PARTY_NOTICES.md). The authors do not endorse Turf Maker.

| Source | Used for | Author |
|---|---|---|
| [Poly Haven skies](https://polyhaven.com/) | Alpine valley, Green mountains, Alpine forest, Rocky desert, Snowy field, Sunset fairway, Parkland course, Beach sunrise, Lake sunset, Pink coast, Mountain sunset | Greg Zaal, Andreas Mischok, Dimitrios Savva, Jarod Guest, Rico Cilliers (Poly Haven) |
| [Skyline Background](https://opengameart.org/content/skyline-background) | City at night | FabinhoSC |
| [Rocky desert landscape](https://opengameart.org/content/rocky-desert-landscape-layered-looping) | Red desert | Emcee Flesher, after Quantiset |
| [Ice planet landscape](https://opengameart.org/content/ice-planet-landscape-layered-looping) | Ice world | Reemax, after Emcee Flesher and Quantiset |
| [Warped Ocean View](https://opengameart.org/content/warped-ocean-view) | Ocean clouds, Ocean night | ansimuz (Luis Zuno) |
| [Desert level decorations](https://opengameart.org/content/desert-level-decorations-pixel-art) | Joshua trees, cacti, agaves and boulders | ScratchIO |
| [Pixel Pine Tree Assets](https://opengameart.org/content/pixel-pine-tree-assets-10-pack) | Dead pines and stumps | pistachio |
| [Pixelsphere tileset](https://opengameart.org/content/pixelsphere-32x32-tileset-grass-trees) | Palm trees | cynicmusic |
| [Desert - Assets](https://opengameart.org/content/desert-assets) | Painted cacti and rock formations | Cethiel |
| [Foliage Pack and Nature Kit](https://kenney.nl/) | Autumn cypress, stone head and column, canoe | Kenney |
| [Holiday Kit](https://opengameart.org/content/holiday-kit) | Christmas: cottage, reindeer, nutcracker, gingerbread man, lantern, train, sleigh, rocks and more, rendered from the 3D models; also in three Christmas skies | Kenney |
| [FREE Pixel Art Christmas Trees Pack - Animated](https://karsiori.itch.io/free-pixel-art-christmas-trees) | Decorated Christmas trees, by day and with lights at night; also in the village sky and the pictures of the Christmas courses | karsiori |
| [Spruce Tree Pack - Pixel Art - Animated](https://karsiori.itch.io/spruce-tree-pack-pixel-art-animated) | Spruces | karsiori |
| [Pixel Art Spruce Tree Pack - Snow Edition](https://karsiori.itch.io/pixel-art-spruce-tree-pack-animated) | Snowy pine, frosted pine, snowy firs (also in the skies and pictures of the Christmas courses) | karsiori |
| [FREE Pixel Art Tree Pack](https://karsiori.itch.io/free-pixel-art-tree-pack) | Autumn trees | karsiori |
| [FREE Pixel Art Flower Pack](https://karsiori.itch.io/free-pixel-art-flower-pack) | Red flower | karsiori |
| [RPG Nature Tileset](https://stealthix.itch.io/rpg-nature-tileset) | Wooden sign, log, grey rock | Stealthix |
| [KayKit Holiday Bits](https://kaylousberg.itch.io/holiday-bits) | Christmas: snowmen, candy cane, presents, rendered from the 3D models; also in the winter valley sky and the pictures of the Christmas courses | Kay Lousberg |
| [Santa Claus Figure](https://mint.gg/free-3d-models/santa-claus-figure) | Santa Claus, rendered from the 3D model (made with Mint's AI model generator); also in the pictures of the Christmas courses | Mint (mint.gg) |
| [Cute Reindeer Character](https://opengameart.org/content/cute-reindeer-character) | Reindeer in a jumper | Segel |
| [Christmas carols](https://commons.wikimedia.org/wiki/User:Rabanus_Flavus) | Music: Jingle Bells; Silent Night; Go, Tell It on the Mountain; We Wish You a Merry Christmas; Deck the Halls; Good King Wenceslas. MIDI files from Wikimedia Commons, arranged for the game's sound chip by Turf Maker | Peter Gerloff (Rabanus Flavus) |
| [Rocks](https://opengameart.org/content/rocks) | Pale, brown and dark rocks | Écrivain |

Red desert and Ice world derive from [Mars background](https://opengameart.org/content/mars-background-pixel-art) by Quantiset (CC0).

## Research reference

- **ntm-decomp** by Blake Bratcher and contributors (<https://github.com/blakebratcher/ntm-decomp>, MIT):
  documentation and metadata about how Neo Turf Masters works, used as a reference. No decomp sources, game
  code or data were copied; findings were re-checked and written up in our own words in `docs/format/`.
- MAME's Neo Geo driver and the NeoGeo Development Wiki: hardware references (memory map, sprite and fix
  tile formats).

## Bug reports

Thanks for the heads up:

- **matijaerceg** (Reddit): File and Help menus that stayed open and overlapped.
- **lithy** (Neo-Geo.com forums): reset after START when all four courses use many custom objects; flag of a
  raised green drawn a few feet from the hole (with a hint from another Fightcade player); course name off
  centre on the scorecard; hole jumping to another spot on greens near the map edge; hills that did not show from
  overhead.

## Tools (not shipped)

Vite, vite-plugin-singlefile and TypeScript (build); Vitest and Playwright (tests). MIT / Apache-2.0.

## The game

Neo Turf Masters was developed by Nazca and published by SNK (1996). Turf Maker is an unofficial fan tool and
is not affiliated with or endorsed by them.
