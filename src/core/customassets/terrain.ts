/**
 * Custom terrain textures: a user texture (UserAsset kind 'terrain', behaviour 'surface') becomes
 * new hole-map words with the user's own pictures on the overhead map, while the game keeps
 * treating them as the chosen surface (fairway, rough, green, ...).
 *
 * How (no code patch): the overhead map draws word w with sprite tile 0x5000 + (w & 0x1FFF) and a
 * palette picked by tables (src/core/gfx/terrain.ts); the surface comes from the id alone
 * (src/core/gfx/surface.ts). So we pick ids that
 *   - no original hole uses (checked at runtime against the user's ROM),
 *   - give the wanted surface over the whole 16x16 cell,
 *   - are not auto-animated, have a palette from the overhead palette list that the game does
 *     not swap during flight, and (greens) carry no slope,
 *   - draw tiles that nothing else in the game displays (SAFE_TERRAIN_IDS below, plus a runtime
 *     check that no frame in the frame bank references the tile),
 * and overwrite those tiles in C1/C2 with the user's art, quantised to that id's palette.
 *
 * The behind-the-golfer 3D view builds its ground from surface classes, not from these tiles, so a
 * custom texture shows the surface's standard 3D look there. Edge pieces are not supported:
 * every id's surface mask is fixed by the id, and no unused id has the same mask as an edge word,
 * so custom fill cells meet their neighbours through the standard edge words (autotile).
 */
import type { P1Image } from '../rom/p1';
import type { UserAsset } from '../model/asset';
import type { RgbaImage } from '../gfx/image';
import type { RGB } from '../gfx/neocolor';
import { surfaceAt } from '../gfx/surface';
import { terrainSprite } from '../gfx/terrain';
import { readPaletteRequestList, OVERHEAD_PALETTE_LIST_ADDR, type HwPalettes } from '../gfx/palette';
import { writeSpriteTile, spriteTileCount } from '../gfx/sprite-tile';
import { readAllCourses, readHillRing, hillRingIds } from '../course';
import { slopeByte } from '../autotile/slope';
import { buildTileRefIndex } from '../identity/tiles';
import { decodePng, base64ToBytes } from '../artgen/png';
import { prepareImage, quantizeTo, type DitherMode } from './quantize';
import { groundMapPalettes } from '../themes-custom/ground-editormap';
import { GROUND_NAMES, type GroundKind } from '../themes-custom/ground';
import { mapDistinct, countMerged, labMatcher, meanLabError } from './colour-map';

/**
 * Ids whose tiles were never seen in sprite VRAM while playing every original hole (MAME tap on
 * the LSPC VRAM writes, tee view and shots on all 72 holes) and whose 16-tile group holds no tile
 * the game displayed outside hole maps; all are unused by the original holes and uniform in
 * surface. Our own measurement (tile/id numbers only, no ROM data); see docs/format/custom-assets.md.
 */
export const SAFE_TERRAIN_IDS: readonly (number | readonly [number, number])[] = [
  0xa0, [0xb0, 0xb1], 0xd0, 0xe0, [0xf0, 0xf1], 0x1a0, [0x1b0, 0x1b1], 0x1d0, 0x1e0, [0x1f0, 0x1f1], 0x220, 0x231, 0x260,
  [0x770, 0x77f], [0x940, 0x94f], [0xae0, 0xaff], 0xcf0, 0xcff, 0xd17, [0xd19, 0xd1a], [0xd1e, 0xd2a], [0xd2c, 0xd5d], 0xd5f,
  0xd65, 0xd69, [0xd6e, 0xd6f], 0xd86, 0xd97, [0xd99, 0xd9a], [0xd9e, 0xdaa], [0xdac, 0xdef], [0xdf8, 0xdfa], 0xdfc,
  [0xe3a, 0xe3c], [0x1080, 0x108f], [0x1210, 0x1277],
];

/** Palette slots the game replaces with shaded copies during ball flight (gfx/palette.ts notes). */
const FLIGHT_SWAPPED = new Set([0x11, 0x13, 0x14, 0x15, 0x17]);

// ---- editor placeholder words ---------------------------------------------------------------
/**
 * In the editor model a custom texture cell is a placeholder word: bit 15 set, bit 14 clear,
 * bits 9-12 = the texture's surface code, bits 6-8 = texture slot n (0..7, per hole), bits 0-5 =
 * variant (which 16x16 tile of a texture larger than one cell), bit 13 = the game's own cell flag
 * (kept). hole.extra['custom.terrain.<n>'] names the asset. Autotile treats a placeholder as the
 * standard fill of its surface (TileSet.index); the export bridge turns placeholders into real ids
 * (modelHoleToCore option customTerrain).
 */
export const CUSTOM_TERRAIN_FLAG = 0x8000;
export const CUSTOM_TERRAIN_KEY = 'custom.terrain.';
export const MAX_TEXTURES = 8;
export const MAX_VARIANTS = 64;

export function customTerrainWord(n: number, surface: number, variant = 0, gameFlags = 0): number {
  if (n < 0 || n >= MAX_TEXTURES || variant < 0 || variant >= MAX_VARIANTS || surface < 0 || surface > 15) throw new RangeError('custom terrain value out of range');
  return CUSTOM_TERRAIN_FLAG | (gameFlags & 0x2000) | (surface << 9) | (n << 6) | variant;
}
export function isCustomTerrainWord(w: number): boolean { return (w & 0xc000) === CUSTOM_TERRAIN_FLAG; }
/** surface of a placeholder word, undefined for a real terrain word */
export function placeholderSurface(w: number): number | undefined {
  return isCustomTerrainWord(w) ? (w >> 9) & 0xf : undefined;
}

/** Rough colour per surface, for code that must draw a placeholder without its picture. */
export const SURFACE_RGB: Record<number, readonly [number, number, number]> = {
  0: [63, 155, 63], 1: [44, 106, 44], 2: [30, 74, 30], 3: [116, 216, 116], 5: [27, 42, 27], 6: [58, 111, 216], 7: [36, 72, 154], 8: [158, 158, 158], 0xb: [227, 209, 140],
};

/**
 * Copy of a row-major model terrain with every placeholder replaced: by toWord(ref, variant,
 * surface) when it gives a word (a planned real id, or the plain fill of the surface), else by
 * 'fallback(surface)'. The game's cell flag (bit 13) is kept. Returns the input when it has none.
 */
export function resolveTerrainPlaceholders(terrain: Uint16Array, extra: Record<string, string> | undefined,
  toWord: (ref: string | undefined, variant: number, surface: number) => number | undefined): Uint16Array {
  let out: Uint16Array | undefined;
  let refs: Map<number, string> | undefined;
  for (let i = 0; i < terrain.length; i++) {
    const w = terrain[i]!;
    if (!isCustomTerrainWord(w)) continue;
    out ??= terrain.slice(); refs ??= holeTextureRefs(extra);
    const d = decodeCustomTerrainWord(w);
    const r = toWord(refs.get(d.n), d.variant, d.surface);
    out[i] = r === undefined ? 0 : ((r & 0x1fff) | d.gameFlags);
  }
  return out ?? terrain;
}

export function decodeCustomTerrainWord(w: number): { n: number; surface: number; variant: number; gameFlags: number } {
  return { n: (w >> 6) & 7, surface: (w >> 9) & 15, variant: w & 0x3f, gameFlags: w & 0x2000 };
}
/** Texture slot -> asset ref from a hole's extra map. */
export function holeTextureRefs(extra: Record<string, string> | undefined): Map<number, string> {
  const out = new Map<number, string>();
  if (extra) for (const [k, v] of Object.entries(extra)) if (k.startsWith(CUSTOM_TERRAIN_KEY)) {
    const n = Number(k.slice(CUSTOM_TERRAIN_KEY.length));
    if (Number.isInteger(n) && n >= 0 && n < MAX_TEXTURES) out.set(n, v);
  }
  return out;
}
/** Slot of an asset in a hole, adding it to hole.extra when missing (undefined when all 8 slots are taken). */
export function textureSlot(hole: { extra?: Record<string, string> }, ref: string): number | undefined {
  const refs = holeTextureRefs(hole.extra);
  for (const [n, r] of refs) if (r === ref) return n;
  for (let n = 0; n < MAX_TEXTURES; n++) if (!refs.has(n)) { (hole.extra ??= {})[CUSTOM_TERRAIN_KEY + n] = ref; return n; }
  return undefined;
}

// ---- texture geometry ------------------------------------------------------------------------
/**
 * Texture layout. The fill picture decides it: a 16x16 fill is a single tile; a larger fill
 * (e.g. 32x32, 64x64) is a repeating pattern of cols x rows tiles, each placed on its own
 * terrain id and laid out by map position (variantAt) so the pattern tiles across cells.
 * Edge pieces of a piece sheet are always stored as separate 16x16 frames, so a piece sheet
 * never has a fill larger than 16x16.
 */
export interface TextureGeometry { cols: number; rows: number; variants: number }
export type TextureLayout = 'single' | 'pattern' | 'sheet';
/** Layout of a stored terrain asset (see TextureGeometry). */
export function textureLayout(a: Pick<UserAsset, 'pieces'>, fill: { width: number; height: number } | undefined): TextureLayout {
  if (fill && (fill.width > 16 || fill.height > 16)) return 'pattern';
  return a.pieces && Object.keys(a.pieces).some(k => k !== 'fill') ? 'sheet' : 'single';
}
/** largest repeating pattern, in pixels per side (8 x 8 tiles = 64 ids) */
export const MAX_PATTERN_PX = 128;
export function textureGeometry(img: { width: number; height: number }): TextureGeometry {
  const cols = Math.max(1, Math.min(8, Math.floor(img.width / 16))), rows = Math.max(1, Math.min(8, Math.floor(img.height / 16)));
  return { cols, rows, variants: cols * rows };
}
/** Variant for a cell so that a cols x rows texture repeats seamlessly across the map. */
export function variantAt(g: TextureGeometry, x: number, y: number): number {
  return ((y % g.rows + g.rows) % g.rows) * g.cols + ((x % g.cols + g.cols) % g.cols);
}

// ---- candidate ids ---------------------------------------------------------------------------
export interface TerrainCandidate { id: number; surface: number; palette: number; tile: number }

function* safeIds(): Generator<number> {
  for (const r of SAFE_TERRAIN_IDS) {
    if (typeof r === 'number') yield r;
    else for (let i = r[0]; i <= r[1]; i++) yield i;
  }
}

function uniformSurface(p1: P1Image, id: number): number | undefined {
  const s0 = surfaceAt(p1, id, 0, 0);
  for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) if (surfaceAt(p1, id, x, y) !== s0) return undefined;
  return s0;
}

/**
 * Ids usable for custom textures in this ROM: the safe list re-checked against the user's ROM
 * (unused by every original hole, uniform surface, palette, no animation, no slope, no frame
 * reference). 'extraUsed' adds words used by the holes being exported (custom holes).
 */
export function terrainCandidates(p1: P1Image, c1: Uint8Array | undefined, extraUsed: Iterable<number> = []): TerrainCandidate[] {
  const used = new Set<number>();
  for (const c of readAllCourses(p1)) for (const h of c.holes) for (const w of h.map) used.add(w & 0x1fff);
  for (const id of hillRingIds(readHillRing(p1))) used.add(id); // the export lays them around hills
  for (const w of extraUsed) if (!isCustomTerrainWord(w)) used.add(w & 0x1fff);
  const loaded = new Set(readPaletteRequestList(p1, OVERHEAD_PALETTE_LIST_ADDR).map(r => r.slot));
  const refs = buildTileRefIndex(p1);
  const nTiles = c1 ? spriteTileCount(c1) : Infinity;
  const out: TerrainCandidate[] = [];
  for (const id of safeIds()) {
    if (used.has(id)) continue;
    const sp = terrainSprite(p1, id);
    if (sp.anim || sp.hflip || sp.vflip) continue;
    if (!loaded.has(sp.palette) || FLIGHT_SWAPPED.has(sp.palette)) continue;
    if (sp.tile >= nTiles || refs.users.has(sp.tile)) continue;
    const s = uniformSurface(p1, id);
    if (s === undefined) continue;
    if (id >= 0x500 && id < 0xb00) {
      let flat = true;
      for (let q = 0; q < 4; q++) if (slopeByte(p1, id, q) & 3) { flat = false; break; }
      if (!flat) continue;
    }
    out.push({ id, surface: s, palette: sp.palette, tile: sp.tile });
  }
  return out;
}

// ---- planning ---------------------------------------------------------------------------------
export interface TerrainTextureIssue { level: 'error' | 'warning'; code: string; message: string; asset?: string }

export interface PlannedTexture {
  asset: string;
  surface: number;
  palette: number;
  geometry: TextureGeometry;
  /** real terrain id per variant */
  ids: number[];
  /** indexed pixels (1..15) per variant, 256 each */
  pixels: Uint8Array[];
  /** mean squared colour error of the quantisation (CIE delta E squared; lower is better) */
  error: number;
  /** clearly different picture colours that share one game colour (0 = all kept apart) */
  merged?: number;
  /** clearly different colours in the picture */
  sourceColours?: number;
  /** ground (snow, ...) whose recoloured palettes the pixels were matched to; undefined = the game's own */
  ground?: GroundKind;
}

export interface CustomTerrainPlan {
  textures: Map<string, PlannedTexture>;
  issues: TerrainTextureIssue[];
  /** candidates left per surface after this plan */
  remaining: Record<number, number>;
}

export interface PlanTerrainOptions {
  decode?: (b64: string) => RgbaImage;
  /** words used by the exported custom holes (kept out of the candidate list) */
  extraUsed?: Iterable<number>;
  /** per asset id: the ground of the holes that use the texture (textureGrounds); missing = the game's own colours */
  grounds?: ReadonlyMap<string, TextureGround>;
}

/**
 * Ground of every hole that uses a texture: one kind (the export recolours the map palettes on those holes, so
 * the texture is matched to the recoloured ones), or 'mixed' when the holes do not agree (no match suits all).
 */
export type TextureGround = GroundKind | 'mixed';

const SURFACE_LABEL: Record<number, string> = { 0: 'fairway', 1: 'rough', 2: 'heavy rough', 3: 'green', 5: 'out of bounds', 6: 'water hazard', 7: 'water (out of play)', 8: 'hard surface', 0xb: 'bunker' };

function cellImage(img: RgbaImage, cx: number, cy: number): RgbaImage {
  const data = new Uint8ClampedArray(16 * 16 * 4);
  for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) {
    const sx = (cx * 16 + x) % img.width, sy = (cy * 16 + y) % img.height;
    const s = (sy * img.width + sx) * 4, d = (y * 16 + x) * 4;
    data[d] = img.data[s]!; data[d + 1] = img.data[s + 1]!; data[d + 2] = img.data[s + 2]!; data[d + 3] = 255;
  }
  return { width: 16, height: 16, data };
}

/** squared delta E a merged colour costs in the palette score (as if every pixel were off by delta E 20) */
export const MERGE_PENALTY = 400;

export interface PaletteFit { palette: number; pixels: Uint8Array[]; error: number; merged: number; sourceColours: number; score: number }

/** the texture's cols x rows cells as one picture (wrapping smaller / odd-sized pictures) */
function patternImage(img: RgbaImage, g: TextureGeometry): RgbaImage {
  const w = g.cols * 16, h = g.rows * 16, data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const s = ((y % img.height) * img.width + (x % img.width)) * 4, d = (y * w + x) * 4;
    data[d] = img.data[s]!; data[d + 1] = img.data[s + 1]!; data[d + 2] = img.data[s + 2]!; data[d + 3] = 255;
  }
  return { width: w, height: h, data };
}

/**
 * Map a texture onto one fixed game palette. Without dithering, distinct picture colours are
 * kept on distinct palette entries where a reasonably close free entry exists (colour-map.ts);
 * with dithering, nearest-colour dithering per cell. Score = error + merged colours x penalty.
 */
export function fitPalette(img: RgbaImage, g: TextureGeometry, pal: readonly RGB[], dither: DitherMode): Omit<PaletteFit, 'palette'> {
  const whole = patternImage(img, g);
  const W = whole.width;
  const pixels: Uint8Array[] = [];
  let error: number, merged: number, sourceColours: number;
  if (dither === 'none') {
    const m = mapDistinct(whole, pal);
    error = m.error; merged = m.merged; sourceColours = m.sourceColours;
    for (let v = 0; v < g.variants; v++) {
      const cx = v % g.cols, cy = Math.floor(v / g.cols), px = new Uint8Array(256);
      for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) px[y * 16 + x] = m.px[(cy * 16 + y) * W + cx * 16 + x]!;
      pixels.push(px);
    }
  } else {
    const all = new Uint8Array(W * whole.height);
    const match = labMatcher(pal);
    for (let v = 0; v < g.variants; v++) {
      const cell = cellImage(whole, v % g.cols, Math.floor(v / g.cols));
      const q = quantizeTo(cell, pal, dither, 20, match);
      pixels.push(q.px);
      const cx = v % g.cols, cy = Math.floor(v / g.cols);
      for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) all[(cy * 16 + y) * W + cx * 16 + x] = q.px[y * 16 + x]!;
    }
    error = meanLabError(whole, all, pal);
    ({ merged, sourceColours } = countMerged(whole, all, pal));
  }
  return { pixels, error, merged, sourceColours, score: error + merged * MERGE_PENALTY };
}

/**
 * Asset-editor preview: how a texture picture will look in the game for a surface, with the
 * palette the exporter would pick (best fit among the palettes of the free ids of that surface;
 * without c1 the tile-count check is skipped). The real export may pick another palette when
 * other textures already took those ids. ground = match it to the palettes of
 * this ground colour; shown = the ground it is seen on, when that differs (a texture used on several grounds).
 */
const previewCands = new WeakMap<P1Image, TerrainCandidate[]>();
export function previewTextureColours(p1: P1Image, img: RgbaImage, surface: number, dither: DitherMode, c1?: Uint8Array, ground?: GroundKind, shown: GroundKind | undefined = ground): { image: RgbaImage; merged: number; sourceColours: number; palette: number } | undefined {
  const g = textureGeometry(img);
  const pals = groundMapPalettes(p1, ground);
  let cands = c1 ? undefined : previewCands.get(p1);
  if (!cands) { cands = terrainCandidates(p1, c1); if (!c1) previewCands.set(p1, cands); }
  const palettes = [...new Set(cands.filter(c => c.surface === surface).map(c => c.palette))];
  let best: PaletteFit | undefined;
  const prepared = prepareImage(img, {});
  for (const palette of palettes) {
    const f = fitPalette(prepared, g, pals.rgb(palette), dither);
    if (!best || f.score < best.score) best = { ...f, palette };
  }
  if (!best) return undefined;
  const pal = (shown === ground ? pals : groundMapPalettes(p1, shown)).rgb(best.palette);
  const w = g.cols * 16, h = g.rows * 16, data = new Uint8ClampedArray(w * h * 4);
  best.pixels.forEach((px, v) => {
    const cx = v % g.cols, cy = Math.floor(v / g.cols);
    for (let i = 0; i < 256; i++) {
      const c = pal[px[i]!]!, d = ((cy * 16 + (i >> 4)) * w + cx * 16 + (i & 15)) * 4;
      data[d] = c[0]; data[d + 1] = c[1]; data[d + 2] = c[2]; data[d + 3] = 255;
    }
  });
  return { image: { width: w, height: h, data }, merged: best.merged, sourceColours: best.sourceColours, palette: best.palette };
}

/**
 * Choose ids, palette and indexed pixels for each terrain asset. Deterministic for a given ROM and
 * asset list (assets are planned in the given order).
 */
export function planCustomTerrain(p1: P1Image, c1: Uint8Array, assets: readonly UserAsset[], opts: PlanTerrainOptions = {}): CustomTerrainPlan {
  const decode = opts.decode ?? ((b: string) => decodePng(base64ToBytes(b)));
  const issues: TerrainTextureIssue[] = [];
  const textures = new Map<string, PlannedTexture>();
  const free = terrainCandidates(p1, c1, opts.extraUsed);
  const palettesFor = new Map<GroundKind | undefined, HwPalettes>();
  const taken = new Set<number>();
  for (const a of assets) {
    const ref = a.id;
    if (a.kind !== 'terrain' || a.behaviour.kind !== 'surface') { issues.push({ level: 'error', code: 'terrain-kind', message: 'asset "' + a.name + '" is not a terrain texture', asset: ref }); continue; }
    const surface = a.behaviour.surface;
    if (a.pieces && Object.keys(a.pieces).some(k => k !== 'fill'))
      issues.push({ level: 'warning', code: 'terrain-pieces', message: 'texture "' + a.name + '": edge pieces are not supported; edges use the game\'s standard edge tiles', asset: ref });
    const frame = a.frames[a.pieces?.['fill'] ?? 0] ?? a.frames[0];
    if (!frame) { issues.push({ level: 'error', code: 'terrain-empty', message: 'texture "' + a.name + '" has no picture', asset: ref }); continue; }
    let img: RgbaImage;
    try { img = prepareImage(decode(frame.png), {}); } catch (e) { issues.push({ level: 'error', code: 'terrain-png', message: 'texture "' + a.name + '": ' + (e as Error).message, asset: ref }); continue; }
    if (img.width % 16 || img.height % 16) issues.push({ level: 'warning', code: 'terrain-size', message: 'texture "' + a.name + '" is ' + img.width + 'x' + img.height + '; it is cut to whole 16x16 cells', asset: ref });
    const geometry = textureGeometry(img);
    const g = opts.grounds?.get(ref), ground = g === 'mixed' ? undefined : g;
    if (g === 'mixed') issues.push({ level: 'warning', code: 'terrain-ground', asset: ref,
      message: 'texture "' + a.name + '" is used on holes with different ground colours; it is matched to the normal grass colours and will look wrong on the recoloured ground. Use a copy of the texture for each ground' });
    let pals = palettesFor.get(ground);
    if (!pals) palettesFor.set(ground, pals = groundMapPalettes(p1, ground));
    const byPal = new Map<number, TerrainCandidate[]>();
    for (const c of free) if (c.surface === surface && !taken.has(c.id)) { let l = byPal.get(c.palette); if (!l) byPal.set(c.palette, l = []); l.push(c); }
    let best: PaletteFit & { cands: TerrainCandidate[] } | undefined;
    for (const [palette, cands] of byPal) {
      if (cands.length < geometry.variants) continue;
      const fit = fitPalette(img, geometry, pals.rgb(palette), (a.dither as DitherMode) ?? 'none');
      if (!best || fit.score < best.score) best = { ...fit, palette, cands };
    }
    if (!best) {
      const have = [...byPal.values()].reduce((m, l) => Math.max(m, l.length), 0);
      issues.push({ level: 'error', code: 'terrain-full', asset: ref,
        message: 'no room for texture "' + a.name + '" (' + (SURFACE_LABEL[surface] ?? 'surface ' + surface) + ', ' + geometry.variants + ' tile(s) needed, ' + have + ' free)' });
      continue;
    }
    const ids = best.cands.slice(0, geometry.variants).map(c => c.id);
    for (const id of ids) taken.add(id);
    textures.set(ref, { asset: ref, surface, palette: best.palette, geometry, ids, pixels: best.pixels, error: best.error, merged: best.merged, sourceColours: best.sourceColours, ...(ground ? { ground } : {}) });
    if (best.merged > 0) issues.push({ level: 'warning', code: 'terrain-colours', asset: ref,
      message: 'texture "' + a.name + '": ' + best.merged + ' of its ' + best.sourceColours + ' colours share a game colour with another one (the game\'s ' + (SURFACE_LABEL[surface] ?? 'surface') + ' colours' + (ground ? ' on ' + GROUND_NAMES[ground].toLowerCase() : '') + ' are fixed); use colours closer to that surface' });
  }
  const remaining: Record<number, number> = {};
  for (const c of free) if (!taken.has(c.id)) remaining[c.surface] = (remaining[c.surface] ?? 0) + 1;
  return { textures, issues, remaining };
}

/** Write the planned tiles into copies of C1/C2. Returns the number of tiles written. */
export function applyCustomTerrain(c1: Uint8Array, c2: Uint8Array, plan: CustomTerrainPlan): number {
  let n = 0;
  for (const t of plan.textures.values()) t.ids.forEach((id, v) => { writeSpriteTile(c1, c2, 0x5000 + id, t.pixels[v]!); n++; });
  return n;
}

/** Hardware-accurate preview of a planned texture (cols*16 x rows*16 RGBA). */
export function previewCustomTerrain(p1: P1Image, t: PlannedTexture): RgbaImage {
  const pal = groundMapPalettes(p1, t.ground).rgb(t.palette);
  const w = t.geometry.cols * 16, h = t.geometry.rows * 16;
  const data = new Uint8ClampedArray(w * h * 4);
  t.pixels.forEach((px, v) => {
    const ox = (v % t.geometry.cols) * 16, oy = Math.floor(v / t.geometry.cols) * 16;
    for (let i = 0; i < 256; i++) { const c = pal[px[i]!]!, d = ((oy + (i >> 4)) * w + ox + (i & 15)) * 4; data[d] = c[0]; data[d + 1] = c[1]; data[d + 2] = c[2]; data[d + 3] = 255; }
  });
  return { width: w, height: h, data };
}

/**
 * Resolver for the export bridge: placeholder word + hole texture refs -> real word (keeps the
 * game flag bit). Returns undefined for an unknown texture.
 */
export function terrainResolver(plan: CustomTerrainPlan): (assetRef: string, variant: number) => number | undefined {
  return (ref, variant) => {
    const t = plan.textures.get(ref);
    if (!t) return undefined;
    return t.ids[variant % t.ids.length];
  };
}

type TexturedHole = { terrain: Uint16Array; extra?: Record<string, string> };
function holeTextures(h: TexturedHole): Set<string> {
  const refs = holeTextureRefs(h.extra), seen = new Set<number>(), out = new Set<string>();
  for (const w of h.terrain) if (isCustomTerrainWord(w)) seen.add(decodeCustomTerrainWord(w).n);
  for (const n of seen) { const r = refs.get(n); if (r) out.add(r); }
  return out;
}

/** Asset refs of every custom texture used by a set of editor holes (for planCustomTerrain). */
export function texturesUsed(holes: readonly TexturedHole[]): Set<string> {
  const out = new Set<string>();
  for (const h of holes) for (const r of holeTextures(h)) out.add(r);
  return out;
}

/** Grounds of the textures the holes use (PlanTerrainOptions.grounds); textures on normal grass only are left out. */
export function textureGrounds<H extends TexturedHole>(holes: readonly H[], groundOf: (hole: H) => GroundKind | undefined): Map<string, TextureGround> {
  const all = new Map<string, Set<GroundKind | undefined>>();
  for (const h of holes) {
    const refs = holeTextures(h);
    if (refs.size) { const g = groundOf(h); for (const r of refs) { let s = all.get(r); if (!s) all.set(r, s = new Set()); s.add(g); } }
  }
  const out = new Map<string, TextureGround>();
  for (const [r, s] of all) { const g = s.size > 1 ? 'mixed' : [...s][0]; if (g) out.set(r, g); }
  return out;
}

// ---- painting -------------------------------------------------------------------------------------
export interface TexturePaintTarget { ref: string; surface: number; geometry: TextureGeometry }

/**
 * Turn the cells of a region that are (after a surface paint) a uniform fill of the texture's
 * surface into texture placeholders. Typical use with the autotile SurfacePainter:
 *   sp.dab(hole, cx, cy, r, tex.surface, write); stampTexture(ts, hole, box, tex, write); sp.invalidate(hole, box)
 * so the outline gets the game's standard edge words and the inside the custom look.
 * 'inside' (optional) limits the cells (e.g. the brush circle). Returns the cells written.
 */
export function stampTexture(
  ts: { index(word: number): number; surfA: Uint8Array; surfB: Uint8Array },
  hole: { width: number; height: number; terrain: Uint16Array; extra?: Record<string, string> },
  box: { x0: number; y0: number; x1: number; y1: number },
  tex: TexturePaintTarget,
  write: (index: number, word: number) => void,
  inside: (x: number, y: number) => boolean = () => true,
): number {
  const n = textureSlot(hole, tex.ref);
  if (n === undefined) throw new Error('a hole can use at most ' + MAX_TEXTURES + ' custom textures');
  let count = 0;
  for (let y = Math.max(0, box.y0); y < Math.min(hole.height, box.y1); y++) for (let x = Math.max(0, box.x0); x < Math.min(hole.width, box.x1); x++) {
    if (!inside(x, y)) continue;
    const k = y * hole.width + x, w = hole.terrain[k]!;
    const i = ts.index(w);
    if (i < 0 || ts.surfA[i] !== tex.surface || ts.surfB[i] !== tex.surface) continue;
    const nw = customTerrainWord(n, tex.surface, variantAt(tex.geometry, x, y), w & 0x2000);
    if (nw !== w) { write(k, nw); count++; }
  }
  return count;
}
