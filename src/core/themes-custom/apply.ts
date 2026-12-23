/**
 * Export step for custom themes: panorama -> tiles in the C-ROM working copies, cell map, palettes
 * and palette list in free program-ROM space, then the backdrop patch (./patch.ts) with the
 * per-(slot, hole) band table. Only written when an exported hole uses a custom theme.
 */
import type { P1Image } from '../rom/p1';
import type { FreeSpaceAllocator } from '../rom/alloc';
import type { UserAsset } from '../model/asset';
import type { RgbaImage } from '../gfx/image';
import { decodePng, base64ToBytes } from '../artgen/png';
import { TilePool, TileBudgetError } from '../artgen/frame-build';
import { buildTileRefIndex, spareBlankTiles, knownBlankTile } from '../identity/tiles';
import { spriteTileIsBlank } from '../gfx/sprite-tile';
import { encodePalette } from '../customassets/objects';
import { PALETTE_BASE, paletteBankFor } from '../customassets/patches-objects';
import { BACKDROP_TABLE } from '../catalogue/themes';
import { CodeBuf } from '../patches/m68k';
import { prepareBand, type PreparedBand } from './band';
import { fitPanorama } from './panorama';
import { isThemeAsset, BAND_PALETTE_SLOTS, BAND_TILES, BAND_WIDTH, BAND_HEIGHT, MAX_CUSTOM_THEMES, BAND_ROWS } from './model';
import { checkBackdropSite, buildPickRoutine, buildSiteBytes, BACKDROP_SITE, BACKDROP_TABLE_SIZE, PICK_ROUTINE_SIZE } from './patch';

export interface CustomThemeIssue { level: 'error' | 'warning'; code: string; message: string; slot?: number; hole?: number }

export interface CustomThemesReport {
  issues: CustomThemeIssue[];
  themes: { ref: string; name: string; entry: number; tiles: number; newTiles: number; palettes: number; map: number; paletteList: number }[];
  tilesUsed: number;
  tilesFree: number;
  p1Bytes: number;
  patched: boolean;
}

/** Decode a theme asset's panorama and bring it to the band size (already 512x96 for themes made in the editor). */
export function themeBand(a: UserAsset, decode: (b64: string) => RgbaImage = b => decodePng(base64ToBytes(b))): RgbaImage {
  const f = a.frames[0];
  if (!f) throw new Error('theme ' + (a.name || a.id) + ' has no panorama');
  const img = decode(f.png);
  return img.width === BAND_WIDTH && img.height === BAND_HEIGHT ? img : fitPanorama(img, { seam: 0 });
}

export function prepareThemeAsset(a: UserAsset, decode?: (b64: string) => RgbaImage): PreparedBand {
  if (!isThemeAsset(a)) throw new Error('asset ' + (a.name || a.id) + ' is not a custom theme');
  return prepareBand(themeBand(a, decode), { palettes: a.behaviour.palettes ?? 4, dither: a.dither });
}

/** Encode a band cell map: 192 x {u16 tile, u16 attribute}, column by column (attribute = palette slot << 8 | tile bits 16-19 << 4). */
export function encodeCellMap(tileNumbers: number[], tilePalette: number[]): Uint8Array {
  const c = new CodeBuf(0);
  for (let i = 0; i < BAND_TILES; i++) {
    const t = tileNumbers[i]!;
    c.w(t & 0xffff, (BAND_PALETTE_SLOTS[tilePalette[i]!]! << 8) | (((t >> 16) & 0xf) << 4));
  }
  return c.bytes();
}

/**
 * Write every custom theme used. 'backdrop' is the 128-byte (slot * 32 + hole) table already holding
 * each hole's original band (0-3, normally the visual theme table); 'custom' gives, per (slot, hole)
 * index, the custom ref to show there instead.
 */
export function applyCustomThemes(base: P1Image, image: P1Image, c1: Uint8Array, c2: Uint8Array,
  backdrop: Uint8Array, custom: Map<number, string>, assets: ReadonlyMap<string, UserAsset>, pool: FreeSpaceAllocator,
  opts: { decode?: (b64: string) => RgbaImage } = {}): CustomThemesReport {
  const rep: CustomThemesReport = { issues: [], themes: [], tilesUsed: 0, tilesFree: 0, p1Bytes: 0, patched: false };
  if (!custom.size) return rep;
  if (backdrop.length !== BACKDROP_TABLE_SIZE) throw new Error('backdrop table must be 128 bytes');
  try { checkBackdropSite(base); } catch (e) { rep.issues.push({ level: 'error', code: 'theme-custom-site', message: (e as Error).message }); return rep; }
  const refs = [...new Set(custom.values())].sort();
  if (refs.length > MAX_CUSTOM_THEMES) { rep.issues.push({ level: 'error', code: 'theme-custom-count', message: 'an export can hold at most ' + MAX_CUSTOM_THEMES + ' custom themes (' + refs.length + ' used)' }); return rep; }
  const alloc = (size: number, align: number, label: string, min = 0): number | undefined => {
    const tried: number[] = [];
    let a: number | undefined;
    for (;;) { a = pool.tryAlloc(size, align, label); if (a === undefined || a >= min) break; tried.push(a); }
    for (const t of tried) pool.release(t);
    if (a !== undefined) rep.p1Bytes += size;
    return a;
  };
  const idx = buildTileRefIndex(base);
  const spare = spareBlankTiles(c1, c2, idx).filter(t => spriteTileIsBlank(c1, c2, t));
  // the band never stores an all-transparent tile, so the pool's blank tile is only a formality
  let blank = 0; try { blank = knownBlankTile(c1, c2, idx); } catch { /* synthetic ROMs have no frames */ }
  const tilePool = new TilePool(c1, c2, spare, blank);
  const entries: { map: number; list: number }[] = [];
  for (let c = 0; c < 4; c++) entries.push({ map: base.u32(BACKDROP_TABLE + 8 * c), list: base.u32(BACKDROP_TABLE + 8 * c + 4) });
  const entryOf = new Map<string, number>();
  for (const ref of refs) {
    const a = assets.get(ref);
    const name = a?.name || ref;
    if (!a) { rep.issues.push({ level: 'error', code: 'theme-custom-missing', message: 'custom theme "' + ref + '" is used but not supplied' }); continue; }
    let band: PreparedBand;
    try { band = prepareThemeAsset(a, opts.decode); } catch (e) { rep.issues.push({ level: 'error', code: 'theme-custom-asset', message: (e as Error).message }); continue; }
    const before = tilePool.written.length;
    // each tile is stored once per (pixels, palette) pair; the pool merges identical pixel data, and a
    // palette lives in the attribute, so identical pixels with other palettes still share the tile
    let numbers: number[];
    try { numbers = band.tiles.map(px => tilePool.place(px)); }
    catch (e) { rep.issues.push({ level: 'error', code: 'theme-custom-tiles', message: 'theme "' + name + '": ' + (e instanceof TileBudgetError ? 'not enough free sprite tiles left for its panorama (' + e.message + '); use fewer custom themes, objects or textures, or a simpler picture' : (e as Error).message) }); continue; }
    const mapBytes = encodeCellMap(numbers, band.tilePalette);
    const map = alloc(mapBytes.length, 2, 'theme map ' + name);
    const np = band.palettes.length;
    const block = alloc(np * 64 + 64, 16, 'theme palettes ' + name, PALETTE_BASE);
    const listBytes = (() => { const c = new CodeBuf(0); return c; })();
    if (map === undefined || block === undefined) { rep.issues.push({ level: 'error', code: 'theme-custom-space', message: 'no program ROM space for theme "' + name + '"' }); continue; }
    const palAddr = block + ((PALETTE_BASE - block) % 64 + 64) % 64;
    band.palettes.forEach((p, k) => image.write(palAddr + 64 * k, encodePalette(p)));
    band.palettes.forEach((_, k) => listBytes.w(BAND_PALETTE_SLOTS[k]!, paletteBankFor(palAddr + 64 * k)));
    listBytes.w(0xffff);
    const lb = listBytes.bytes();
    const list = alloc(lb.length, 2, 'theme palette list ' + name);
    if (list === undefined) { rep.issues.push({ level: 'error', code: 'theme-custom-space', message: 'no program ROM space for theme "' + name + '"' }); continue; }
    image.write(map, mapBytes);
    image.write(list, lb);
    const entry = entries.length;
    entries.push({ map, list });
    entryOf.set(ref, entry);
    rep.themes.push({ ref, name, entry, tiles: band.distinctTiles, newTiles: tilePool.written.length - before, palettes: np, map, paletteList: list });
  }
  rep.tilesUsed = tilePool.written.length; rep.tilesFree = tilePool.remaining;
  if (rep.issues.some(i => i.level === 'error')) return rep;
  const table = backdrop.slice();
  for (const [i, ref] of custom) table[i] = entryOf.get(ref)!;
  // rows: a hole 0 or 19..31 lookup behaves like hole 1 (as the visual table does)
  for (let s = 0; s < 4; s++) {
    const h1 = table[s * 32 + 1]!;
    table[s * 32] = h1;
    for (let h = 19; h < 32; h++) table[s * 32 + h] = h1;
  }
  const ec = new CodeBuf(0);
  for (const e of entries) ec.l(e.map).l(e.list);
  const eb = ec.bytes();
  const tAddr = alloc(BACKDROP_TABLE_SIZE, 2, 'theme band table');
  const eAddr = alloc(eb.length, 2, 'theme band entries');
  const pAddr = alloc(PICK_ROUTINE_SIZE, 2, 'theme band routine');
  if (tAddr === undefined || eAddr === undefined || pAddr === undefined) { rep.issues.push({ level: 'error', code: 'theme-custom-space', message: 'no program ROM space for the custom theme patch' }); return rep; }
  image.write(tAddr, table);
  image.write(eAddr, eb);
  image.write(pAddr, buildPickRoutine(pAddr, tAddr, eAddr));
  image.write(BACKDROP_SITE, buildSiteBytes(pAddr));
  rep.patched = true;
  return rep;
}

/** Rough budget of one theme before an export: distinct tiles (sprite ROM) and program ROM bytes. */
export function themeBudget(band: PreparedBand): { tiles: number; p1Bytes: number } {
  return { tiles: band.distinctTiles, p1Bytes: BAND_TILES * 4 + band.palettes.length * 64 + 64 + band.palettes.length * 4 + 2 + 8 };
}
void BAND_ROWS;
