# Turf Maker — working rules

Browser course editor for Neo Turf Masters (MAME set "turfmast"). Full plan: docs/PLAN.md.

## Hard rules (legal)
- NEVER commit or emit into src/, tests/ (non-local), docs/, tools/ or dist/ any ROM bytes, extracted graphics,
  palettes, data tables, disassembly listings, or copies of decomp sources. Addresses, offsets, sizes, SHA-256 pins
  and prose descriptions in our own words are fine.
- All game data is read at runtime from the user's turfmast.zip.
- Scratch RE output (disassembly, RAM dumps, screenshots, extracted PNGs) goes in local/ (gitignored) only.
- Run "npm run audit" before declaring work done.

## Layout
- src/core/      pure TS library (no DOM): zip, rom addressing, parsers/encoders, gfx codecs
- src/ui/        editor UI
- tests/         vitest unit tests with SYNTHETIC fixtures only (no ROM needed, run in CI)
- tests/local/   tests that need the real ROM: read path from env NTM_ROM (default mame_roms/turfmast.zip), skip if absent
- docs/format/   format specs written in our own words
- tools/mame/    MAME Lua harnesses (dev only); tools/audit.mjs leak audit
- local/         gitignored scratch

## Facts
- MAME must ALWAYS run headless and muted: -video none -sound none (plus -window -nothrottle as needed); never open a visible window or play audio. Screenshots via Lua snapshot/-snapshot_directory still work with -video none.
- ROMs: mame_roms/turfmast.zip (9 files, 200-*), BIOS mame_roms/neogeo.zip. MAME 0.285 at /usr/games/mame (rompath mame_roms).
- Node: ~/.local/opt/node/bin (prepend to PATH). Run "npm test", "npm run build".
- P1 (200-p1.p1, 2 MiB): file [0,0x100000) = banked bank at CPU 0x200000; file [0x100000,0x200000) = CPU 0x000000;
  each 16-bit word byte-swapped on disk.
- Decomp research notes (MIT docs/metadata, no ROM data): research/ntm-decomp-main/docs and config/.
