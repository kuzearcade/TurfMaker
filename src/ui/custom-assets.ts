/**
 * Custom (user / pack) assets in courses: which refs a course uses, embedding them in the
 * course XML so it is self-contained (sharing, the export worker), importing embedded assets
 * into the library on open, custom terrain texture slots, and drawing texture cells.
 * No game data: only the user's own pictures travel in the course file.
 */
import type { Course, Hole, EmbeddedAsset } from '../core/model/course';
import type { UserAsset } from '../core/model/asset';
import { assetToXml, assetFromXml } from '../core/xml/asset-xml';
import { assetHash } from '../core/library/hash';
import type { AssetLibrary } from '../core/library';
import { decodePng, base64ToBytes } from '../core/artgen/png';
import {
  isCustomTerrainWord, decodeCustomTerrainWord, holeTextureRefs, textureSlot, texturesUsed,
  textureGeometry, customTerrainWord, variantAt, CUSTOM_TERRAIN_KEY, MAX_TEXTURES, type TextureGeometry, type TexturePaintTarget,
} from '../core/customassets/terrain';
import type { TerrainRenderer } from './ports';
import type { RgbaImage } from '../core/gfx/image';
import { pngBase64ToRgba, rgbaToCanvas } from '../assets-ui/image-io';

export const isCustomRef = (r: string): boolean => r.startsWith('user:') || r.startsWith('pack:');

/** Embedded-asset id <-> ref. User assets keep the bare id (as the artwork panel does); pack refs keep the full ref. */
export function embeddedRef(id: string): string { return isCustomRef(id) ? id : 'user:' + id; }
export function embeddedIdForRef(ref: string): string { return ref.startsWith('user:') ? ref.slice(5) : ref; }

/** Every user/pack ref a course uses: placed objects, terrain textures, artwork overrides and custom hole themes. */
export function courseAssetRefs(c: Course): Set<string> {
  const out = new Set<string>();
  for (const h of c.holes) if (isCustomRef(h.theme)) out.add(h.theme);
  if (c.themes?.song) out.add(c.themes.song);
  for (const h of c.holes) if (h.song) out.add(h.song);
  for (const h of c.holes) for (const o of h.objects) if (isCustomRef(o.asset)) out.add(o.asset);
  for (const r of texturesUsed(c.holes)) out.add(r);
  for (const r of Object.values(c.artwork.overrides)) if (isCustomRef(r)) out.add(r);
  return out;
}

/** ref -> asset for the assets embedded in a course (asset.id set to the ref). */
export function embeddedAssetMap(c: Course): Map<string, UserAsset> {
  const m = new Map<string, UserAsset>();
  for (const e of c.embeddedAssets) {
    try { const a = assetFromXml(e.xml); m.set(embeddedRef(e.id), a); } catch { /* reported by the export */ }
  }
  return m;
}

export type AssetResolve = (ref: string) => UserAsset | undefined;

/**
 * Copy of the course whose embeddedAssets hold exactly the used refs (taken from the
 * library when available, else kept from the existing embeds). Assets that are used but
 * unknown are listed in 'missing'.
 */
export async function embedUsedAssets(c: Course, resolve: AssetResolve | undefined): Promise<{ course: Course; missing: string[] }> {
  const used = courseAssetRefs(c);
  const existing = new Map(c.embeddedAssets.map(e => [embeddedRef(e.id), e] as const));
  const embedded: EmbeddedAsset[] = [];
  const missing: string[] = [];
  for (const ref of [...used].sort()) {
    const a = resolve?.(ref);
    if (a) {
      const xml = assetToXml(a);
      embedded.push({ id: embeddedIdForRef(ref), sha256: await assetHash(a), xml });
    } else {
      const e = existing.get(ref);
      if (e) embedded.push(e); else missing.push(ref);
    }
  }
  return { course: { ...c, embeddedAssets: embedded }, missing };
}

/** Same embeds as before? (avoids needless undo steps / dirty marks) */
export function sameEmbeds(a: EmbeddedAsset[], b: EmbeddedAsset[]): boolean {
  if (a.length !== b.length) return false;
  const k = (e: EmbeddedAsset) => e.id + ':' + e.sha256;
  const s = new Set(a.map(k));
  return b.every(e => s.has(k(e)));
}

/**
 * On open: add the course's embedded object / terrain assets to the library (same id and hash:
 * kept; same id with other content: imported under a new id) and rewrite the course's refs
 * to the library ids. Pack refs whose pack is not installed become user assets. Artwork
 * overrides stay embedded (the artwork panel reads them from the course), but pictures that are
 * unreadable or reproduce game graphics are removed ('refused' lists why). Mutates the course.
 */
export async function importEmbeddedAssets(c: Course, lib: AssetLibrary): Promise<{ added: number; remapped: Record<string, string>; refused: string[] }> {
  const refused = refuseBadArtwork(c, lib);
  const remapped: Record<string, string> = {};
  const artworkRefs = new Set(Object.values(c.artwork.overrides));
  const toImport: { ref: string; asset: UserAsset }[] = [];
  for (const [ref, a] of embeddedAssetMap(c)) {
    if (artworkRefs.has(ref) || a.kind === 'artwork') continue;
    const have = lib.resolve(ref);
    if (have && await assetHash(have) === await assetHash(a)) continue;
    const id = ref.startsWith('user:') ? ref.slice(5) : lib.freeId(a.id || 'asset');
    toImport.push({ ref, asset: { ...a, id } });
  }
  if (!toImport.length) return { added: 0, remapped, refused };
  const res = await lib.importAssets(toImport.map(t => t.asset));
  for (const t of toImport) {
    const finalId = res.renamed[t.asset.id] ?? t.asset.id;
    const nref = 'user:' + finalId;
    if (nref !== t.ref) remapped[t.ref] = nref;
  }
  if (Object.keys(remapped).length) remapCourseRefs(c, remapped);
  return { added: res.added.length, remapped, refused };
}

/** Drop artwork replacements that cannot be decoded or that contain game graphics; returns one message each. */
function refuseBadArtwork(c: Course, lib: AssetLibrary): string[] {
  const out: string[] = [];
  const embeds = new Map(c.embeddedAssets.map(e => [embeddedRef(e.id), e] as const));
  for (const [key, ref] of Object.entries(c.artwork.overrides)) {
    const e = embeds.get(ref); if (!e) continue; // missing pictures are reported by the export
    let bad: string | undefined;
    try { const f = assetFromXml(e.xml).frames[0]; bad = f ? lib.checkPicture(decodePng(base64ToBytes(f.png))) : 'no picture'; }
    catch (err) { bad = 'unreadable (' + (err as Error).message + ')'; }
    if (!bad) continue;
    delete c.artwork.overrides[key];
    if (!Object.values(c.artwork.overrides).includes(ref)) c.embeddedAssets = c.embeddedAssets.filter(x => x !== e);
    out.push(key + ': ' + bad);
  }
  return out;
}

export function remapCourseRefs(c: Course, map: Record<string, string>): void {
  if (c.themes?.song && map[c.themes.song]) c.themes = { ...c.themes, song: map[c.themes.song]! };
  for (const h of c.holes) {
    for (const o of h.objects) { const n = map[o.asset]; if (n) o.asset = n; }
    if (map[h.theme]) h.theme = map[h.theme]!;
    if (h.song && map[h.song]) h.song = map[h.song]!;
    if (h.extra) for (const [k, v] of Object.entries(h.extra)) if (k.startsWith(CUSTOM_TERRAIN_KEY) && map[v]) h.extra[k] = map[v]!;
  }
  c.embeddedAssets = c.embeddedAssets.map(e => { const n = map[embeddedRef(e.id)]; return n ? { ...e, id: embeddedIdForRef(n) } : e; });
}

/**
 * Texture slot of a ref in a hole (adds it to hole.extra). When all 8 slots are taken, slots
 * no cell uses any more are freed first. undefined = the hole really uses 8 other textures.
 */
export function ensureTextureSlot(h: Hole, ref: string): number | undefined {
  const n = textureSlot(h, ref);
  if (n !== undefined) return n;
  const inUse = new Set<number>();
  for (const w of h.terrain) if (isCustomTerrainWord(w)) inUse.add(decodeCustomTerrainWord(w).n);
  for (const [k] of holeTextureRefs(h.extra)) if (!inUse.has(k)) delete h.extra![CUSTOM_TERRAIN_KEY + k];
  return textureSlot(h, ref);
}
export { MAX_TEXTURES };

/**
 * "Automatic edges" off: write texture cells directly. Every listed cell becomes the texture
 * (its surface turns into the texture's surface, like painting a single plain fill piece);
 * the game's own cell flag (bit 13) is kept. Slot n must already be reserved (ensureTextureSlot).
 */
export function paintTextureCells(h: Hole, cells: Iterable<readonly [number, number]>, tex: TexturePaintTarget, n: number, write: (k: number, v: number) => void): void {
  for (const [x, y] of cells) {
    if (x < 0 || y < 0 || x >= h.width || y >= h.height) continue;
    const k = y * h.width + x;
    write(k, customTerrainWord(n, tex.surface, variantAt(tex.geometry, x, y), (h.terrain[k] ?? 0) & 0x2000));
  }
}

/** word identity for flood fills: cells of one texture slot count as one value whatever their variant */
const floodKey = (w: number): number => isCustomTerrainWord(w) ? 0x10000 + decodeCustomTerrainWord(w).n : w & ~0x2000;

/** 4-connected cells around (sx, sy) with the same terrain (same word, or same texture slot) */
export function sameTerrainRegion(h: Hole, sx: number, sy: number, limit = 1 << 22): [number, number][] {
  if (sx < 0 || sy < 0 || sx >= h.width || sy >= h.height) return [];
  const key = floodKey(h.terrain[sy * h.width + sx] ?? 0);
  const seen = new Uint8Array(h.width * h.height);
  const out: [number, number][] = [];
  const stack = [sy * h.width + sx]; seen[stack[0]!] = 1;
  while (stack.length && out.length < limit) {
    const k = stack.pop()!; const x = k % h.width, y = (k - x) / h.width;
    out.push([x, y]);
    for (const [nx, ny] of [[x - 1, y], [x + 1, y], [x, y - 1], [x, y + 1]] as const) {
      if (nx < 0 || ny < 0 || nx >= h.width || ny >= h.height) continue;
      const j = ny * h.width + nx;
      if (!seen[j] && floodKey(h.terrain[j] ?? 0) === key) { seen[j] = 1; stack.push(j); }
    }
  }
  return out;
}

/** GroundColours.texture: a texture's picture in the colours of a hole theme's ground. */
export type TextureLook = (theme: string, ref: string, asset: UserAsset, picture: RgbaImage) => RgbaImage | undefined;

/** Cached full-size canvas + geometry of a texture asset's fill picture. */
export class TextureImages {
  private m = new Map<string, { canvas: HTMLCanvasElement; geometry: TextureGeometry; image: RgbaImage } | null>();
  private looks = new WeakMap<RgbaImage, HTMLCanvasElement>();
  constructor(private resolve: AssetResolve) {}
  /** picture for a hole with this theme: recoloured by 'look' (ground colours) or as it is */
  onHole(ref: string, theme: string, look: TextureLook | undefined): { canvas: HTMLCanvasElement; geometry: TextureGeometry } | undefined {
    const t = this.get(ref), a = t && look && this.resolve(ref), img = a && look(theme, ref, a, t.image);
    if (!t || !img) return t;
    let canvas = this.looks.get(img);
    if (!canvas) this.looks.set(img, canvas = rgbaToCanvas(img));
    return { canvas, geometry: t.geometry };
  }
  get(ref: string): { canvas: HTMLCanvasElement; geometry: TextureGeometry; image: RgbaImage } | undefined {
    const a = this.resolve(ref);
    const f = a && (a.frames[a.pieces?.['fill'] ?? 0] ?? a.frames[0]);
    if (!f) return undefined;
    const key = ref + '#' + f.png.length + ':' + f.png.slice(-24);
    let v = this.m.get(key);
    if (v === undefined) {
      try { const img = pngBase64ToRgba(f.png); v = { canvas: rgbaToCanvas(img), geometry: textureGeometry(img), image: img }; } catch { v = null; }
      this.m.set(key, v);
    }
    return v ?? undefined;
  }
}

const SURFACE_COLOURS: Record<number, string> = { 0: '#3f9b3f', 1: '#2c6a2c', 2: '#1e4a1e', 3: '#74d874', 5: '#1b2a1b', 6: '#3a6fd8', 7: '#24489a', 8: '#9e9e9e', 0xb: '#e3d18c' };

/**
 * Terrain renderer that draws custom texture placeholder cells from the texture picture and
 * hands everything else to the base renderer (which sees the surface's plain fill word there).
 */
export function withCustomTerrain(base: TerrainRenderer, resolve: AssetResolve, fillWord: (surface: number) => number | undefined, look?: TextureLook): TerrainRenderer {
  const images = new TextureImages(resolve);
  return {
    get cellSize() { return base.cellSize; },
    drawCells(ctx, hole, x0, y0, x1, y1, dx, dy) {
      let any = false;
      for (let y = y0; y < y1 && !any; y++) for (let x = x0; x < x1; x++) if (isCustomTerrainWord(hole.terrain[y * hole.width + x] ?? 0)) { any = true; break; }
      if (!any) { base.drawCells(ctx, hole, x0, y0, x1, y1, dx, dy); return; }
      const terrain = hole.terrain.slice();
      for (let i = 0; i < terrain.length; i++) {
        const w = terrain[i]!;
        if (isCustomTerrainWord(w)) terrain[i] = (fillWord(decodeCustomTerrainWord(w).surface) ?? 0) | (w & 0x2000);
      }
      base.drawCells(ctx, { ...hole, terrain }, x0, y0, x1, y1, dx, dy);
      const refs = holeTextureRefs(hole.extra);
      const drawn = new Map([...refs].map(([n, ref]) => [n, images.onHole(ref, hole.theme, look)] as const));
      const s = base.cellSize;
      const prev = ctx.imageSmoothingEnabled; ctx.imageSmoothingEnabled = false;
      for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
        const w = hole.terrain[y * hole.width + x] ?? 0;
        if (!isCustomTerrainWord(w)) continue;
        const d = decodeCustomTerrainWord(w);
        const t = drawn.get(d.n);
        const px = dx + (x - x0) * s, py = dy + (y - y0) * s;
        if (!t) {
          ctx.fillStyle = SURFACE_COLOURS[d.surface] ?? '#888'; ctx.fillRect(px, py, s, s);
          ctx.strokeStyle = '#ff00ff'; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(px, py); ctx.lineTo(px + s, py + s); ctx.stroke();
          continue;
        }
        const v = d.variant % t.geometry.variants;
        ctx.drawImage(t.canvas, (v % t.geometry.cols) * 16, Math.floor(v / t.geometry.cols) * 16, 16, 16, px, py, s, s);
      }
      ctx.imageSmoothingEnabled = prev;
    },
  };
}
