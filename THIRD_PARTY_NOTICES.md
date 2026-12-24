# Third-party notices

Turf Maker (source and issues: https://github.com/kuzearcade/turfmaker). Credits: docs/credits.md; legal summary: docs/legal.md.

## Shipped in dist/index.html

- **fflate** (zip/deflate) — MIT License, Copyright (c) 2026 Arjun Barrett. https://github.com/101arrowz/fflate
- **fast-xml-parser** (course/asset XML parsing) — MIT License, Copyright (c) 2017 Amit Kumar Gupta. https://github.com/NaturalIntelligence/fast-xml-parser

The full licence texts are in node_modules/<package>/LICENSE and must accompany any redistribution of the
built page (the release script copies them into the release folder). The one-file build `index-full.html`
also embeds them, together with Turf Maker's own LICENSE, and shows them under Help → Legal.

## Development only (not shipped)

- Vite, vite-plugin-singlefile, Vitest, TypeScript, Playwright — MIT / Apache-2.0 (see each package).
- Capstone (used only for local reverse-engineering scratch work under local/, never committed) — BSD-3-Clause.

## Optional emulator files (dist/emu/, shipped separately, never inlined in the default build)

- **MAME** 0.285, Neo Geo driver subset, compiled to WebAssembly — a custom build based on MAME, not an
  official MAME release. GPL-2.0-or-later (MAME as a whole; individual files may be BSD-3-Clause).
  Copyright the MAME team (MAMEdev) and contributors; Neo Geo driver by Bryan McPhail, Ernesto Corvi,
  Andrew Prime, Zsolt Vasvari and others (see docs/credits.md). MAME is a registered trademark of Gregory Ember.
  https://www.mamedev.org/
  - **Licence texts:** `dist/emu/COPYING.txt` (MAME's COPYING) and `dist/emu/legal/*.txt` (GPL-2.0,
    BSD-3-Clause and the other texts from MAME's docs/legal), copied by `npm run build:emu`; embedded in
    `index-full.html` and shown under Help → Legal.
  - **Emscripten** runtime code inside `ntmneo.js` / `ntmneo.wasm` — MIT / University of Illinois NCSA.
  - **Source offer:** the corresponding source is the upstream MAME git tag `mame0285`
    (https://github.com/mamedev/mame/tree/mame0285) (unmodified) plus our build script
    `tools/emu/build-mame-wasm.sh` (exact configuration, flags and Emscripten version; no source patches).
    Anyone who receives the emulator files can obtain this source from https://github.com/kuzearcade/turfmaker
    and upstream at no charge; `dist/emu/SOURCE-OFFER.txt` states this offer.
  - The emulator files never contain game or BIOS data; users provide their own turfmast.zip and neogeo.zip.
  - The GPL applies to the emulator files only. The editor communicates with them as a separate program
    loaded on demand; the editor's own code stays MIT.
- **FinalBurn Neo** was evaluated (docs/emulator-eval.md) but is **not** shipped, because its licence forbids
  commercial use and would bind the whole project. It may only be enabled by a developer flag in local builds.

## Research reference

- **ntm-decomp** (https://github.com/blakebratcher/ntm-decomp) documentation and classification metadata,
  MIT License. Used as a reference for addresses, names and behaviour. No decomp sources, ROM data or
  disassembly were copied into this repository; findings are re-verified and documented in our own words
  under docs/format/.
- MAME's `neogeo.cpp` driver (BSD-3-Clause/GPL) and the NeoGeo Development Wiki were used as hardware
  references (memory map, sprite/fix tile formats).
