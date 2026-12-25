# Asset library and asset packs (`.ntmassets.xml`)

User-made assets (custom objects, terrain textures) live in a browser-local **asset library**.
They are shared as **asset packs**. Neither ever holds game data. See [custom-assets.md](custom-assets.md)
for how an asset is turned into ROM data when a course is exported.

## References

| Ref | Meaning |
|---|---|
| `user:<id>` | an asset in the user's own library |
| `pack:<packId>/<assetId>` | an asset inside an installed pack |

An id matches `[A-Za-z0-9][A-Za-z0-9._-]{0,63}`. New assets get a slug of their name (`Mushroom sign` becomes `mushroom-sign`). If that id is taken, `-2`, `-3` and so on is appended. Ids never change once given.

A pack ref still resolves when its pack is disabled, so existing courses keep working. A disabled pack only drops out of the palette.

## File format

One XML root covers both a single asset and a pack:

```xml
<assetPack xmlns="https://turfmaker.invalid/ns/assets/1" formatVersion="1"
           id="my-garden" name="My garden" version="1" author="me" licence="CC0-1.0">
  <description>…</description>
  <asset id="mushroom-sign" name="Mushroom sign" author="me" licence="CC0-1.0" kind="object" dither="none">
    <behaviour kind="obstacle" gameType="4"/>      <!-- obstacle | decoration (gameType 4, 5 or 10) | surface (surface=code) -->
    <anchor x="20" y="47"/>                        <!-- ground point, in picture pixels -->
    <collision x="-6" y="-8" w="13" h="8"/>        <!-- relative to the anchor; optional -->
    <frame duration="1">…PNG, base64…</frame>
  </asset>
</assetPack>
```

- **Writer:** `src/core/xml/asset-xml.ts`. Its output is deterministic, so the same asset always gives the same bytes and the same hash.
- **Single-asset export:** a pack with id `single-<assetId>`.
- **Stored pictures:** the PNG is stored *after* cropping, key-colour removal, colour reduction (at most 15 colours plus transparent) and dithering. What you see in the editor preview is what gets exported.
- **Music:** `kind="music"` with a base64 MIDI file in `<midi>` instead of frames and `<behaviour kind="music" loop="no" tempo="110"><part index="0" instrument="celesta" volume="80" octave="1"/></behaviour>` (all settings optional). See [music.md](music.md).
- **Themes (skies):** `kind="backdrop"`, `<behaviour kind="theme" base="0" music="3" palettes="4" ground="snow"/>`; `music`, `palettes` and `ground` (`snow`, `desert`, `dry`, `moonlit`) are optional. See [custom-themes.md](custom-themes.md).
- **Terrain textures:** `kind="terrain"`, `<behaviour kind="surface" surface="N"/>`. There is one 16x16 frame per piece, plus a `<piece name="fill" frame="0"/>` map.
  - Piece names: `fill`, `edge-n|s|e|w`, `corner-nw|ne|sw|se` and `inner-nw|ne|sw|se`.
  - Only `fill` is required.
  - In the editor, the source sheet is a 3x5 grid of 16x16 cells:

    ```
    corner-nw edge-n corner-ne
    edge-w    fill   edge-e
    corner-sw edge-s corner-se
    inner-nw  inner-ne
    inner-sw  inner-se
    ```

  - Empty (fully transparent) cells are left out.

## Licences

The editor offers `CC0-1.0`, `CC-BY-4.0`, `CC-BY-SA-4.0`, `MIT` and `LicenseRef-Own` (own terms, all rights reserved). Any other SPDX id survives an import and export unchanged.

## Hashes and conflicts

- **Asset hash:** `sha256(assetToXml(asset))`, as lowercase hex.
- **Pack hash:** the sha256 of the pack's XML text as installed.
- **Importing assets into My assets:**
  - same id and same hash: skipped;
  - same id and a different hash: the incoming asset is renamed to `id-2` (or the next free id) and the rename is reported;
  - otherwise: added.
- **Adding a pack:**
  - identical text: unchanged;
  - same id with a different `version`: replaces the installed pack and keeps its enabled flag;
  - same id and version with different content: installed under a new id (`id-2`), which is reported.

## Storage

IndexedDB database `ntm-asset-library`, version 1, with object stores `assets`, `packs` and `settings`. Nothing leaves the browser. If IndexedDB is unavailable (private mode), the library falls back to memory for the session.

## Guard against game graphics

Before an asset is saved, each picture is cut into 16x16 tiles on all 256 grid offsets.

- **Tile key:** colour indices are renumbered by first appearance (transparent stays 0). This makes the key independent of the palette.
- **Comparison:** each key is checked against an index of every sprite tile in the user's own C1/C2 ROMs. The index is built in memory at runtime, takes about 1 s, and is never stored.
- **Skipped tiles:** tiles with fewer than 48 opaque pixels or fewer than 3 colours are ignored.
- **Refusal:** the picture is refused if 2 or more tiles match, or if 1 tile matches when only 1 or 2 tiles were checked.

This stops screenshots and sprite rips from being re-shared as "custom" assets.

Limitations:
- Pictures that were scaled, filtered or recoloured beyond a palette swap are not detected.
- Game palettes that contain the same RGB value twice can merge colours, so a few game frames slip through.

The guard is a safeguard, not a licence check. The editor's footer asks users to import only their own work.

When no ROM is loaded (tests, the lab page), the guard is skipped.

## Signatures (Phase 2d, verify only)

A pack may come with a detached signature `{keyId, signature}` (base64 Ed25519), stored next to it as `<file>.sig.json`.

The signed message is the UTF-8 manifest text:

```
ntm-asset-pack-manifest 1
id <pack id>
version <version>
licence <licence>
author <author>
asset <sha256> <asset id>      (one line per asset, sorted by id)
```

Each line ends with `\n`.

Status values:

| Status | Meaning |
|---|---|
| `unsigned` | no signature came with the pack |
| `valid` | the signature checks out against a trusted key |
| `invalid` | the signature does not match |
| `unknown-key` | the key id is not in `TRUSTED_PACK_KEYS` |
| `unsupported` | WebCrypto has no Ed25519 |

`TRUSTED_PACK_KEYS` (`src/core/library/signature.ts`) is **empty**. The app only verifies and never signs. The status is shown as a badge, and unsigned packs work normally.

## Bundled packs

At build time, `packs/*.ntmassets.xml` (and an optional `*.sig.json`) are inlined into the page through `import.meta.glob`. They are installed on first run, marked `bundled`, and enabled.

The folder holds the four Third Party Content packs (CC0 skies, objects, a Christmas set and Christmas music). Their assets have an optional `source` attribute on `<asset>`: the https page the picture came from. Rules for adding a pack are in `packs/README.md`: original or CC0 art, author, licence and source on every asset, and the guard must pass.

## Loading packs from a URL

`loadPackFromUrl(lib, url)` exists but is turned off by default (`settings.allowPackUrls = false`). Even when it is on:
- it requires https;
- it caps the size at 32 MiB;
- the page CSP (`connect-src 'none'`) blocks the request until a later phase changes the CSP on purpose.

The editor makes no network requests.

## Wiring (for `src/ui` / `main.ts`)

```ts
import { createLibrary, withLibrary, withLibraryObjects, openAssetLibrary, openAssetEditor } from './assets-ui';

const library = await createLibrary(rom);                         // after the ROM is loaded (null is fine: no guard)
const catalogue = withLibrary(baseCatalogue, library);            // adds Custom/Packs items: source 'custom' | 'pack'
const objects = withLibraryObjects(baseObjectRenderer, library);  // draws placed user:/pack: objects from their picture
menu.add('Asset library…', () => openAssetLibrary({ library, p1 }));
menu.add('New custom object…', () => openAssetEditor({ library, p1 }));

// Export:
const custom = library.customAssetMap(refsUsedByCourse);          // ReadonlyMap<ref, UserAsset> → ExportOptions.customAssets
const resolver = library.customObjectResolver();                  // → bridge customObject option
```

- **Catalogue items:**
  - `id` is the ref.
  - Object items carry `objectType` (4, 5 or 0xA) and `objectFlags` (0x80 for decorations).
  - Terrain items carry `surface` and `family` ("Custom textures" or "Pack: <name>").
  - Every item has a lazy `thumbnail()` canvas.
- **Placed objects:** they keep the ref in `HoleObject.asset`.
- **Library changes:** they fire `catalogue.onChange` listeners, so the palette refreshes.
- **`mountAssetLibrary(container, {library})`:** embeds the same panel without a dialog, for example in a side tab.
