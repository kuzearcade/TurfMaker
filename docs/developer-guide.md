# Developer guide

## Setup

```sh
export PATH=$HOME/.local/opt/node/bin:$PATH   # Node 22 if not on PATH
npm ci
npm run dev          # Vite dev server (#dev-demo / #dev-no-rom hashes open the editor without a ROM)
npm run build        # tsc + single-file dist/index.html
npm test             # unit tests (synthetic fixtures only, run in CI)
npm run test:local   # tests that need your ROM (tests/local, NTM_LOCAL=1)
npm run test:e2e     # Playwright, headless Chromium, muted; needs mame_roms/turfmast.zip
npm run audit        # leak audit (always before finishing work)
```

Put your own ROM set in `mame_roms/turfmast.zip` and BIOS in `mame_roms/neogeo.zip` (gitignored).

## Legal rules (read first)

- Never commit or emit into `src/`, `tests/` (non-local outputs), `docs/`, `tools/` or `dist/` any ROM
  bytes, extracted graphics, palettes, data tables, disassembly listings or decomp sources. Addresses,
  sizes, field layouts, SHA-256 pins and prose in our own words are fine.
- Learned tables (auto-tile rules, catalogues) are built at runtime from the user's ROM, never cached in
  the repo.
- Scratch output (disassembly, RAM dumps, screenshots, PNG renders, test zips) goes in `local/` only.
- Patch code in `src/core/patches` and `src/core/customassets` is our own hand-written 68000 code; each
  patch checks the original instructions at its site before writing.
- **MAME always runs headless and muted** (`-video none -sound none`); automated browser runs are
  headless and muted too.
- `tools/audit.mjs` scans every tracked/untracked-not-ignored file and `dist/` (including `dist/emu`)
  for runs of 23+ bytes copied from any ROM file (also P1 in CPU byte order, and hex/base64 encodings),
  ROM-like extensions and large binaries. Without a ROM (CI) it still checks extensions and binaries.

## Source map (`src/core`)

| Module | Owns |
|---|---|
| `zip` | zip read/write (order/dates preserved), CRC32 |
| `rom` | `P1Image` (CPU addressing, word swap), SHA-256 validation, `RomSet`, `FreeSpaceAllocator`, C1/C2 pair helpers |
| `course` | course directory, hole block parser/serialiser, map RLE codec, special per-course tables, limits/validation |
| `gfx` | sprite/fix tile codecs, palettes, frame bank, terrain renderer, surface query |
| `catalogue` | stable game asset ids (objects, terrain families, themes), previews |
| `autotile` | surface painting -> terrain words (runtime-learned rules), slope brush |
| `randomizer` | seeded hole generator: layouts, drawing, playability checks (`docs/format/randomizer.md`) |
| `model`, `xml` | editor model; `.ntmcourse.xml`, `.ntmset.xml` and `.ntmassets.xml` |
| `bridge` | editor hole <-> ROM hole (row-major vs column-major, records, extra fields) |
| `export` | slot assignment planning, free pool, table rewrites, themes step, hard-coded hole handling |
| `patches` | our 68000 hooks (themes per hole, tree collision, course-3 picture, hard-coded cases) |
| `identity`, `artgen` | names, yardage, tile allocator, generated pictures, frame pointer patching |
| `customassets` | PNG -> indexed -> tiles/frames, custom objects and textures, hooks |
| `themes-custom` | custom themes: panorama fit/seam, band palettes and tiles, `.ntmtheme.xml`, band patch and export step |
| `library` | user asset library and pack registry (IndexedDB) |
| `physics`, `preview` | fixed-point shot model, perspective renderer, round logic |
| `patchfmt` | IPS and BPS writers |

UI: `src/ui` (editor, gate, store/undo, viewport, tools, export dialog and hooks, ports), `src/assets-ui`
(asset editor), `src/themes-ui` (theme manager and theme editor), `src/preview` (playtest panel), `src/emu` (emulator panel).

Format notes in our own words: `docs/format/*.md` (course, terrain, graphics, objects, catalogue, autotile,
export, themes, custom themes, patches, hard-coded cases, identity, artwork, custom assets, physics, preview, XML).

## Local-only ROM tests and env vars

`tests/local/romfiles.ts` loads the set from `NTM_ROM` (default `mame_roms/turfmast.zip`); tests skip when
it is absent. Optional switches (outputs go to `local/`):

| Variable | Effect |
|---|---|
| `NTM_ROM` | ROM zip path (tests, e2e, audit) |
| `NTM_BIOS` | BIOS zip path for e2e emulator tests |
| `NTM_COURSE_PNG=1` | course-maps test writes raw map PNGs |
| `NTM_RENDER=1` | gfx-render writes hole/atlas renders to local/renders |
| `NTM_A8_PNG=1`, `NTM_A8_SCAN=1` | catalogue previews / exploration scan |
| `NTM_AUTOTILE*` | auto-tile evaluation (holes, style, weights, renders) |
| `NTM_EXPORT_OUT=1` | export tests write case zips to local/a7/zips |
| `NTM_A12_GEN`, `NTM_A12_OUT`, `NTM_A16_GEN` | patch/theme generation probes and output zips |
| `NTM_A32_OUT` | custom theme test zips and band pictures (local/a32/out) for MAME runs |
| `NTM_A14_OUT=1`, `NTM_A19_SCAN=1` | custom asset test zips / scans |
| `NTM_ARTGEN_PNG=1`, `NTM_A18=1` | generated artwork previews, identity probes |
| `NTM_E2E_MAME=1` | e2e export test also boots the result in desktop MAME |
| `NTM_MAME_WASM_DIR` | where `build:emu` finds the MAME wasm build |

## MAME harness

`tools/mame/run.sh [--zip PATH] [--system mvs|aes] [--bios NAME] [--out DIR] SCRIPT.ntmh` boots the game
headless and muted, runs a step script (inputs, waits, snapshots, RAM dumps, course select, GOTO hole)
and exits with 0 ok / 1 fail / 2 trap / 3 reset / 4 hang / 5 timeout. See `docs/mame-harness.md`.

## Emulator build

`tools/emu/build-mame-wasm.sh` builds MAME 0.285 (Neo Geo driver only) with Emscripten
(`-sNO_DISABLE_EXCEPTION_CATCHING` is required). `npm run build:emu` packages it into `dist/emu/`;
`build:emu:full` makes an inlined variant. GPL-2.0+: ship the source offer from THIRD_PARTY_NOTICES.md.
See `docs/emulator-eval.md` and `docs/emulator.md`.

## How the findings were made

Static: the ntm-decomp public metadata (addresses, names, regions) as a map, re-verified with our own
disassembly (Capstone, local only). Dynamic: MAME harness runs (RAM/VRAM dumps, snapshots, frame-by-frame
ball records) compared with our TypeScript implementations. Every format claim has a local test against
the user's ROM (e.g. all 72 holes round-trip byte-exactly; a no-op export reproduces P1 exactly).
