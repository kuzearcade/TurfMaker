# Legal

Turf Maker is an unofficial fan tool. This page summarises the licensing and legal position of the project
in plain words. It is not legal advice.

The same text is shown in the app under **Help → Legal** (and the **Legal** link on the ROM screen);
keep it in step with `src/ui/about.ts`.

Source code and issue reports: <https://github.com/kuzearcade/turfmaker> (issues:
<https://github.com/kuzearcade/turfmaker/issues>).

## Not affiliated

Turf Maker is not affiliated with, endorsed by or sponsored by SNK, Nazca or any other holder of rights in
Neo Turf Masters (also released as Big Tournament Golf). Neo Turf Masters, Big Tournament Golf, Neo Geo and
SNK are trademarks of their respective owners. MAME is a registered trademark of Gregory Ember; Turf Maker
is not endorsed by the MAME team. All other trademarks belong to their owners.

## No game content

- The repository, the built page and the release files contain no game program code, graphics, palettes,
  sound, data tables, disassembly or BIOS. `npm run audit` checks every tracked and built file for ROM
  data.
- Users must supply their own legally obtained MAME `turfmast.zip` (and `neogeo.zip` for the optional
  test emulator). Everything is read from those files at runtime, in the user's browser.
- The page makes no network requests (its Content-Security-Policy has `connect-src 'none'`); ROM files are
  never uploaded. Links in the About dialog only open pages in a new tab.
- Course (`.ntmcourse.xml`), course set (`.ntmset.xml`), asset pack (`.ntmassets.xml`) and theme (`.ntmtheme.xml`) files contain only
  the user's own work and any Third Party Content used. The library refuses imported pictures that match game tiles.
- Exported ROM sets are built from the user's own ROM on their own computer and are meant for personal use.

## Turf Maker's licence

Turf Maker's own code and documentation are released under the MIT License ([LICENSE](../LICENSE)). The
licence covers only the project's own work; it grants nothing in Neo Turf Masters or any game content.

## Third Party Content

The skies, objects, textures and music under **Third Party Content** are, apart from a few of our own, by other artists, who released them under CC0 1.0
(public domain dedication). They are credited in the app (Help → Credits), and
[THIRD_PARTY_NOTICES.md](../THIRD_PARTY_NOTICES.md) lists each item with its author, source and changes. The authors do
not endorse Turf Maker. The hole templates in the same window are the project's own work (MIT).

## Bundled libraries

The page bundles fflate and fast-xml-parser (both MIT). Their licence texts ship in the release folder
(`licences/`). The one-file build (`index-full.html`) also embeds them, with Turf Maker's own LICENSE, so
it can be uploaded on its own; the app shows them under Help → Legal. See [THIRD_PARTY_NOTICES.md](../THIRD_PARTY_NOTICES.md) and [credits.md](credits.md).

## The test emulator (MAME, GPL)

The optional in-browser test emulator is a custom build based on MAME 0.285 (Neo Geo driver only),
compiled to WebAssembly with Emscripten. It is not an official MAME release and does not use the MAME logo.

- **Licence.** MAME as a whole is distributed under the GNU General Public License version 2 or (at your
  option) any later version. Many individual MAME source files carry less restrictive licences (mostly
  BSD-3-Clause), as noted in their headers. The Emscripten runtime inside the engine is MIT / University of
  Illinois NCSA.
- **Licence texts ship with the binary.** `npm run build:emu` (`tools/emu/package-emu.mjs`) copies MAME's
  `COPYING` to `dist/emu/COPYING.txt` and every text from MAME's `docs/legal` folder (GPL-2.0,
  BSD-3-Clause, and the others) to `dist/emu/legal/`, and writes `dist/emu/SOURCE-OFFER.txt`. It refuses to
  package the engine without them. The one-file build (`index-full.html`) embeds the source offer, COPYING,
  GPL-2.0 and BSD-3-Clause texts; the app shows them under Help → Legal. The release script puts the whole
  `emu` folder, licence files included, in its own `turfmaker-emu-mame0285-<version>.zip`.
- **Corresponding source.** The engine is built from the unmodified MAME source at the git tag `mame0285`
  (<https://github.com/mamedev/mame/tree/mame0285>) by `tools/emu/build-mame-wasm.sh` in this repository,
  which records the exact build configuration, flags and Emscripten version (3.1.74). No MAME source
  patches are applied. `player.html`, the page that loads the engine, is our own code and ships in readable
  form. Anyone can get all of this at no charge; if a link stops working, open an issue and a copy will be
  provided. Anyone who redistributes the emulator files must pass this offer on (SOURCE-OFFER.txt does).
- **Why the GPL covers the emulator files but not the editor.** The editor and the emulator are separate
  programs. The engine lives in its own files (`dist/emu/`) and runs in its own page inside an iframe; the
  editor starts it only when the user asks and exchanges data with it by `postMessage` (the user's ROM and
  BIOS files in, status messages out). No MAME code is compiled or linked into the editor bundle, and the
  editor works fully without it. In the one-file build the emulator files are stored inside the HTML file
  as separate data blocks and started the same way, as their own page; we treat that as distributing the two
  programs side by side (aggregation), with the GPL terms and source offer included. If you
  redistribute the emulator files, the GPL applies to them, and only to them.

FinalBurn Neo was evaluated but is not shipped, because its licence forbids commercial use.

## Data formats and storage names

The XML namespaces of the file formats (`https://turfmaker.invalid/ns/...`) and the browser storage name
(`turfmaker` in IndexedDB) are identifiers only: they are never shown to users and never contacted
(`.invalid` cannot resolve).

## No warranty

The software is provided "as is", without warranty of any kind; see [LICENSE](../LICENSE).
