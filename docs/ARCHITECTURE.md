# Architecture (short)

```
turfmast.zip (user) ──> core/zip + core/rom (validate, RomSet, P1Image, allocators)
                          │
        ┌─────────────────┼──────────────────────────────┐
   core/course        core/gfx                     core/physics, core/preview
 (hole format, RLE,   (tiles, palettes, frames,     (shot model, perspective view)
  special tables)      terrain render, surfaces)
        │                 │
   core/catalogue <───────┤        core/autotile (surface painting -> terrain words)
   (game asset ids)       │
        │                 │
   core/model + core/xml (editor model, .ntmcourse.xml / .ntmassets.xml)
        │
   src/ui (editor, ports, export dialog)   src/assets-ui + core/library (user assets)
        │                                   src/preview (playtest panel)   src/emu (MAME wasm panel)
        ▼
   core/bridge ──> core/export (slot placement) ──> core/patches (our 68000 hooks)
                        │                          core/identity + core/artgen (names, generated art)
                        │                          core/customassets (custom objects/textures)
                        ▼
                   core/patchfmt (IPS/BPS) + core/zip ──> downloads
```

Principles:
- **No game data in the repo.** Everything is derived from the user's ROM at runtime, in memory.
- **Pure core.** `src/core` has no DOM dependency and runs in Node (unit tests) and in workers.
- **Ports.** The UI talks to ROM-backed services through interfaces in `src/ui/ports.ts`
  (catalogue, terrain/object renderers, hole source, surface painter), with schematic placeholders for
  development without a ROM.
- **Export starts from the original P1** every time; unreplaced slots are proven byte-identical.
- **Single file.** `vite-plugin-singlefile` inlines everything into `dist/index.html`; workers are
  inlined too. The optional emulator is a separate, lazily loaded file set in `dist/emu/`.
