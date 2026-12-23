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

## Research reference

- **ntm-decomp** by Blake Bratcher and contributors (<https://github.com/blakebratcher/ntm-decomp>, MIT):
  documentation and metadata about how Neo Turf Masters works, used as a reference. No decomp sources, game
  code or data were copied; findings were re-checked and written up in our own words in `docs/format/`.
- MAME's Neo Geo driver and the NeoGeo Development Wiki: hardware references (memory map, sprite and fix
  tile formats).

## Tools (not shipped)

Vite, vite-plugin-singlefile and TypeScript (build); Vitest and Playwright (tests). MIT / Apache-2.0.

## The game

Neo Turf Masters was developed by Nazca and published by SNK (1996). Turf Maker is an unofficial fan tool and
is not affiliated with or endorsed by them.
