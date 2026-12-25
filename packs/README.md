# Bundled asset packs

Asset packs placed here as `*.ntmassets.xml` (with an optional `*.sig.json` signature) are inlined into the
single-file build and shown in the editor as **Third Party Content** (src/core/library/bundled.ts, src/ui/third-party.ts).

| Pack | Contents |
|---|---|
| `third-party-skies` | 16 skies by other artists, CC0 |
| `third-party-objects` | 44 trees, plants, rocks and props by other artists, CC0 |
| `third-party-christmas` | 4 skies, 32 objects and 5 ground textures for Christmas courses, CC0; the few of our own say "Turf Maker" |
| `third-party-music` | 6 Christmas carols as MIDI files for the game's sound chip, CC0 (see docs/music.md) |

Rules:

- Our own original art, or work its author released under **CC0 1.0**. Nothing with share-alike, non-commercial or unclear terms.
- Read the licence on the author's own page before adding anything.
- Every asset carries its `author`, `licence` and `source` (https link; our own work has the author "Turf Maker" and no link), and is listed in THIRD_PARTY_NOTICES.md with the
  changes made, and in Help → Credits and docs/credits.md. A unit test checks the notices.
- Music: the tune must be in the public domain and the MIDI file itself CC0; add who made the file.
- Every picture must pass the game graphics guard (`checkImageAgainstRom`, needs a ROM). The editor skips that check for
  bundled packs to start faster, so run it before committing; the local ROM tests do.
- No game data; `npm run audit` scans this folder like the rest of the repository.
- Change the pack's `version` whenever its content changes, so installed copies are replaced. Never change an asset id.

See docs/format/asset-packs.md.
