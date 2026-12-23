/**
 * Custom asset UI (Phase 2c) and library wiring. Mount points for the editor:
 *
 *   const library = await createLibrary(rom);                 // IndexedDB + game-graphics guard + bundled packs
 *   ports.catalogue = withLibrary(ports.catalogue, library);   // Custom / Packs palette items
 *   ports.objects = withLibraryObjects(ports.objects, library);// draw placed custom objects
 *   openAssetLibrary({ library, p1: rom.originalP1() });       // File menu → "Asset library…"
 *   // export: planExport(..., { customAssets: library.customAssetMap(refsUsed) })
 *   //         modelHoleToCore(hole, { customObject: library.customObjectResolver() })
 */
import type { RomSet } from '../core/rom/romset';
import { AssetLibrary, IndexedDbKV, MemoryKV, RomTileIndex, installBundledPacks, type KV } from '../core/library';

export { openAssetEditor, type AssetEditorOptions } from './editor-dialog';
export { mountAssetLibrary, openAssetLibrary, type LibraryPanelOptions, type LibraryPanelHandle } from './library-panel';
export { withLibrary, withLibraryObjects, libraryCatalogueItems, ThumbnailCache } from './catalogue';

export interface CreateLibraryOptions {
  /** storage (default IndexedDB "ntm-asset-library", falling back to memory when unavailable) */
  kv?: KV;
  /** install packs/*.ntmassets.xml bundled into the build (default true) */
  bundled?: boolean;
}

/**
 * Library for the editor. The game-graphics guard index is built lazily from the user's C1/C2
 * the first time an image is checked (about 1 s) and kept in memory only.
 */
export async function createLibrary(rom: RomSet | null, o: CreateLibraryOptions = {}): Promise<AssetLibrary> {
  let kv = o.kv;
  if (!kv) {
    try { kv = typeof indexedDB !== 'undefined' ? new IndexedDbKV() : new MemoryKV(); await kv.all('settings'); }
    catch { kv = new MemoryKV(); }
  }
  let index: RomTileIndex | undefined;
  const lib = new AssetLibrary(kv, {
    guard: () => {
      if (!rom) return undefined;
      if (!index) index = RomTileIndex.build(rom.original('200-c1.c1'), rom.original('200-c2.c2'));
      return index;
    },
  });
  await lib.load();
  if (o.bundled !== false) await installBundledPacks(lib);
  return lib;
}
