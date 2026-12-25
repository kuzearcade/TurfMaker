/**
 * Turns the user's library and enabled packs into editor catalogue items (Custom / Packs tabs),
 * draws their thumbnails and the placed objects, and wraps an existing catalogue/object renderer.
 */
import type { AssetCatalogue, CatalogueItem, ObjectRenderer } from '../ui/ports';
import type { HoleObject } from '../core/model/course';
import type { AssetLibrary, ResolvedAsset } from '../core/library';
import { pngBase64ToRgba, rgbaToCanvas } from './image-io';

const SURFACE_COLOURS: Record<number, string> = { 0: '#3f9b3f', 1: '#2c6a2c', 2: '#1e4a1e', 3: '#74d874', 5: '#333', 6: '#3a6fd8', 7: '#24489a', 8: '#9e9e9e', 0xb: '#e3d18c' };

/** Cached canvases of each asset's first frame, keyed by ref + sha. */
export class ThumbnailCache {
  private m = new Map<string, HTMLCanvasElement | null>();
  get(r: ResolvedAsset, frame = 0): HTMLCanvasElement | undefined {
    const f = r.asset.frames[frame] ?? r.asset.frames[0];
    if (!f) return undefined;
    const key = r.ref + '#' + frame + '#' + f.png.length + ':' + f.png.slice(-24);
    let c = this.m.get(key);
    if (c === undefined) {
      try { c = rgbaToCanvas(pngBase64ToRgba(f.png)); } catch { c = null; }
      this.m.set(key, c);
    }
    return c ?? undefined;
  }
}

export function libraryCatalogueItems(lib: AssetLibrary, thumbs = new ThumbnailCache()): CatalogueItem[] {
  return lib.enabledAssets().filter(r => r.asset.kind !== 'music').map((r): CatalogueItem => {
    const a = r.asset;
    const base = { id: r.ref, name: a.name || a.id, source: r.source, ...(r.bundled ? { thirdParty: true } : {}), thumbnail: () => thumbs.get(r, a.pieces?.['fill'] ?? 0) } as const;
    if (a.kind === 'backdrop' && a.behaviour.kind === 'theme') {
      // custom round theme (src/core/themes-custom): listed with the game themes in the hole inspector
      return { ...base, group: 'theme', color: '#5c6bc0' };
    }
    if (a.kind === 'terrain' && a.behaviour.kind === 'surface') {
      return { ...base, group: 'terrain', surface: a.behaviour.surface, family: r.source === 'pack' ? 'Pack: ' + (r.packName ?? '') : 'Custom textures', color: SURFACE_COLOURS[a.behaviour.surface] ?? '#888' };
    }
    const b = a.behaviour;
    const type = b.kind === 'obstacle' || b.kind === 'decoration' ? b.gameType : 0x0a;
    return { ...base, group: 'object', objectType: type, objectFlags: b.kind === 'decoration' ? 0x80 : 0, color: '#8e24aa' };
  });
}

/** Catalogue = base catalogue + library/pack items; notifies on library changes. */
export function withLibrary(base: AssetCatalogue, lib: AssetLibrary): AssetCatalogue & { refresh(): void } {
  const thumbs = new ThumbnailCache();
  let extra: CatalogueItem[] = [];
  let byId = new Map<string, CatalogueItem>();
  const listeners = new Set<() => void>();
  const rebuild = () => { extra = libraryCatalogueItems(lib, thumbs); byId = new Map(extra.map(i => [i.id, i])); };
  rebuild();
  lib.onChange(() => { rebuild(); for (const f of listeners) f(); });
  base.onChange?.(() => { for (const f of listeners) f(); });
  return {
    items: () => [...base.items(), ...extra],
    byId: id => byId.get(id) ?? base.byId(id),
    brushForTerrain: w => base.brushForTerrain(w),
    get eraseWord() { return base.eraseWord; },
    onChange: fn => { listeners.add(fn); },
    refresh: () => { rebuild(); for (const f of listeners) f(); },
  };
}

/** Object renderer that draws user/pack objects from their picture (1 picture pixel = 1 map unit), else delegates. */
export function withLibraryObjects(base: ObjectRenderer, lib: AssetLibrary): ObjectRenderer {
  const thumbs = new ThumbnailCache();
  const resolve = (obj: HoleObject): ResolvedAsset | undefined => {
    const ref = (obj as HoleObject & { custom?: string }).custom ?? obj.asset;
    if (!ref.startsWith('user:') && !ref.startsWith('pack:')) return undefined;
    const asset = lib.resolve(ref);
    return asset ? { ref, asset, source: ref.startsWith('user:') ? 'custom' : 'pack' } : undefined;
  };
  return {
    draw(ctx, obj, sx, sy, scale, selected, ground) {
      const r = resolve(obj);
      const c = r && thumbs.get(r);
      if (!r || !c) { base.draw(ctx, obj, sx, sy, scale, selected, ground); return; }
      const w = c.width * scale, hh = c.height * scale;
      const x = sx - r.asset.anchor.x * scale, y = sy - r.asset.anchor.y * scale;
      const prev = ctx.imageSmoothingEnabled; ctx.imageSmoothingEnabled = false;
      ctx.drawImage(c, x, y, w, hh);
      ctx.imageSmoothingEnabled = prev;
      if (selected) { ctx.strokeStyle = '#ffeb3b'; ctx.lineWidth = 2; ctx.strokeRect(x, y, w, hh); }
    },
    hitRadius(obj) {
      const r = resolve(obj);
      if (!r) return base.hitRadius(obj);
      const c = thumbs.get(r);
      return c ? Math.max(8, Math.max(c.width, c.height) / 2) : base.hitRadius(obj);
    },
  };
}
