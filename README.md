# Turf Maker

A browser-based course editor for **Neo Turf Masters / Big Tournament Golf** (Neo Geo, MAME set `turfmast`).
Build golf courses from scratch in an intuitive editor, share them as small XML files, and export
them into a copy of your own ROM set to play in an emulator or on real hardware.

**No game content is included.** The page asks for your own MAME `turfmast.zip` and reads everything it
needs (tiles, palettes, terrain rules, physics tables, fonts) from it, in your browser. Nothing is uploaded.

## Features

- Bring-your-own-ROM gate: the nine `200-*` files are checked against SHA-256 pins before anything unlocks.
- Top-down editor drawn with the game's own tiles: terrain brushes with automatic edges, green slope brush,
  trees and objects from all four courses, tee / 8 pin positions / height mounds, ruler in yards, undo/redo.
- Randomizer: a seeded generator that makes a complete, checked hole with a safe and a bold route.
- Import any original hole as a starting point; per-hole themes (scenery, music) from any course.
- Theme manager: your own sky and horizon panoramas on any course's scenery, with snow, moonlit snow, desert or dry-grass ground, shared as `.ntmtheme.xml`.
- Custom names (8-character in-game name, 12-character label, tournament titles) and generated artwork
  (hole pictures, strip maps, select-screen card, title banners) written into the ROM.
- Custom objects and terrain textures from your own PNGs; asset packs (`.ntmassets.xml`).
- Third Party Content: ready-made skies, objects, textures and music by other artists, with a Christmas set (CC0, all credited in
  [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)), plus our own hole templates on classic golf designs.
- Music: import a MIDI file and it plays on the game's own sound chip, per course or per hole; see [docs/music.md](docs/music.md).
- Share courses as `.ntmcourse.xml`, or up to four together as a set in one `.ntmset.xml` (no game data inside).
- Ready-made course sets: four Christmas courses with their own music, in the editor and in [courses/](courses/). On the start page one
  button builds them into your own ROM, another plays them in the browser: <https://turfmaker.app/#christmas>.
- Export: choose which of the four course slots (USA, Germany, Japan, Australia) each custom course replaces,
  then download a new `turfmast.zip`, the changed files, or IPS/BPS patches.
- Playtest in the page (physics ported from the game) and, optionally, in a MAME build that runs in the
  browser (needs your own `neogeo.zip`).

## Use

Open `dist/index.html` (one self-contained file; works from `file://` or any static host) and follow
[docs/user-guide.md](docs/user-guide.md).
Hints and catches for course builders: [docs/tips-and-catches.md](docs/tips-and-catches.md).

## Build

```sh
npm ci
npm run build        # type check + dist/index.html
npm test             # unit tests, synthetic data only
npm run audit        # leak audit: fails if any tracked/built file contains ROM data
npm run build:emu    # optional: package the MAME WebAssembly emulator into dist/emu/ (see docs/emulator.md)
npm run build:cf     # optional: one-file page with the emulator, ready for Cloudflare Workers (see docs/hosting.md)
```

Developers: see [docs/developer-guide.md](docs/developer-guide.md) and [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).
Format notes are in [docs/format/](docs/format/); the project plan is [docs/PLAN.md](docs/PLAN.md).

## Source and issues

Source code: <https://github.com/kuzearcade/turfmaker>. Report bugs and suggest features at
<https://github.com/kuzearcade/turfmaker/issues>.

## Legal

Turf Maker is an unofficial fan tool, not affiliated with or endorsed by SNK, Nazca or any other holder of
rights in Neo Turf Masters; all trademarks belong to their owners. No game content is included: you must
supply your own legally obtained ROM set, which never leaves your browser.

Editor code: MIT ([LICENSE](LICENSE)), with a carve-out: no game content is included or licensed. The
optional test emulator is a custom build based on MAME, under the GNU GPL v2 or later; its licence texts
ship in `dist/emu/` and its source is the unmodified `mame0285` tag plus `tools/emu/build-mame-wasm.sh`.
Details: [docs/legal.md](docs/legal.md) and [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md). In the app:
**Help → Legal**.

## Credits

Emulation in the test panel by [MAME](https://www.mamedev.org/) (the MAME team and contributors; Neo Geo
driver by Bryan McPhail, Ernesto Corvi, Andrew Prime, Zsolt Vasvari and others). Bundled libraries: fflate,
fast-xml-parser. Research reference: ntm-decomp by Blake Bratcher and contributors. Full list:
[docs/credits.md](docs/credits.md), or **Help → Credits** in the app.
