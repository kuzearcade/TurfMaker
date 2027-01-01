/**
 * ROM-backed implementations of the editor ports (src/ui/ports.ts): the game asset catalogue
 * from all four courses, real terrain tiles, object sprites, original holes and extra
 * validation. Register with setPortsFactory(romPorts) before the editor mounts.
 */
import type { RomSet } from '../core/rom/romset';
import type { P1Image } from '../core/rom/p1';
import type { Course, Hole, HoleObject, AssetRef } from '../core/model/course';
import { SpriteTiles } from '../core/gfx/sprite-tile';
import { createImage, type RgbaImage } from '../core/gfx/image';
import { readAllCourses, type CourseData } from '../core/course/directory';
import { validateHole } from '../core/course/limits';
import { readHillRing, withHillRings } from '../core/course/hills';
import { romSurfaceFn } from '../core/scene3d';
import { originalHoleToModel, modelHoleToCore, BridgeError } from '../core/bridge';
import { resolveTerrainPlaceholders, isCustomTerrainWord } from '../core/customassets/terrain';
import { objectBehaviour } from '../core/customassets/objects';
import { defaultFillWord } from '../core/preview/adapt';
import { embeddedAssetMap, type AssetResolve } from './custom-assets';
import {
  GameCatalogue, TerrainTileCache, renderTerrainRegion, CELL_PX,
  COURSE_KEYS, COURSE_LABELS, FAMILY_LABELS, parseObjectAssetId, parseTerrainAssetId, objectHandler, TREE_TYPES,
  BACKDROP_COLUMNS, BACKDROP_ROWS, type TerrainFamily, type GameObjectEntry, type TerrainEntry, type SpriteImage,
} from '../core/catalogue';
import { HwPalettes, bankPaletteRgb, readBankPalette, rgb5ToGameWord } from '../core/gfx/palette';
import { neoWordToRgb } from '../core/gfx/neocolor';
import { parseFrame, renderFrame } from '../core/gfx/frame';
import { treeMapPalette, type GroundKind } from '../core/themes-custom';
import {
  placeholderPorts, type Ports, type PortsFactory, type AssetCatalogue, type CatalogueItem, type CourseSource,
  type TerrainRenderer, type ObjectRenderer, type HoleSource, type OriginalHoleRef, type CourseValidator, type Issue,
} from './ports';
import type { SurfacePainterProvider, GroundColours } from './ports';
import { RomGroundColours } from './ground-view';
import { buildRomTileSet, createSurfacePainter, type SurfacePainter } from '../core/autotile';

// ---------------------------------------------------------------- canvas helpers

type AnyCanvas = HTMLCanvasElement | OffscreenCanvas;
function makeCanvas(w: number, h: number): AnyCanvas | undefined {
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(w, h);
  if (typeof document !== 'undefined') { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; }
  return undefined;
}
function rgbaToCanvas(img: RgbaImage): AnyCanvas | undefined {
  const c = makeCanvas(Math.max(1, img.width), Math.max(1, img.height));
  if (!c) return undefined;
  const g = c.getContext('2d') as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null;
  if (!g) return undefined;
  g.putImageData(new ImageData(new Uint8ClampedArray(img.data), img.width, img.height), 0, 0);
  return c;
}

// ---------------------------------------------------------------- catalogue

/** How many of the most used pieces of each terrain family appear in the palette (others via eyedropper). */
const PIECES_PER_FAMILY = 24;
const FAMILY_ORDER: TerrainFamily[] = ['edge', 'green-edge', 'green', 'heavy-rough-shape', 'bunker-shape', 'cart-path', 'water-feature', 'bridge-rock', 'sea-cliff', 'art'];

function sourceOf(courses: number[]): CourseSource {
  return courses.length === 1 ? COURSE_KEYS[courses[0]!]! : 'shared';
}

export class RomCatalogue implements AssetCatalogue {
  private list: CatalogueItem[] = [];
  private map = new Map<string, CatalogueItem>();
  private byWord = new Map<number, CatalogueItem>();
  readonly eraseWord: number;

  constructor(readonly game: GameCatalogue, private tiles: TerrainTileCache, private sprites: SpriteStore, private backdrops: BackdropStore) {
    this.eraseWord = game.eraseWord;
    // course markers (managed by the editor itself)
    this.add({ id: 'game:special/tee', name: 'Tee', group: 'special', source: 'shared', special: 'tee', color: '#ffffff', thumbnail: () => this.sprites.thumb('game:usa/obj/7') });
    this.add({ id: 'game:special/pin', name: 'Pin position', group: 'special', source: 'shared', special: 'pin', color: '#ff3b3b', thumbnail: () => this.sprites.thumb('game:usa/obj/3') });
    this.add({ id: 'game:special/mound', name: 'Mound (height)', group: 'special', source: 'shared', special: 'mound', color: '#c08040' });
    // solid ground: one brush per surface
    for (const f of game.fills) {
      const item = this.terrainItem(f, f.name, 'shared');
      item.family = 'Solid ground';
      item.id = f.id;
      item.surface = f.surface;
      this.add(item);
      this.byWord.set(f.word, item);
    }
    // pieces per family
    for (const fam of FAMILY_ORDER) {
      for (const e of game.topWords(fam, PIECES_PER_FAMILY)) {
        if (this.byWord.has(e.word)) continue;
        const item = this.terrainItem(e, shortName(e), sourceOf(e.courses));
        item.family = FAMILY_LABELS[fam];
        this.add(item); this.byWord.set(e.word, item);
      }
    }
    // objects: every placeable type, listed under the course(s) that use it
    for (const o of game.objects) {
      if (!o.info.placeable) continue;
      const prefix = o.info.behaviour === 'view-marker' ? 'Hole-view marker: ' : '';
      this.add(this.objectItem(o, prefix + o.name + ' — ' + COURSE_LABELS[o.course]));
    }
    // themes
    for (const t of game.themes) this.add({ id: t.id, name: t.name, group: 'theme', source: COURSE_KEYS[t.course]!, thumbnail: () => this.backdrops.thumb(t.course) });
  }

  private add(i: CatalogueItem): void { this.list.push(i); this.map.set(i.id, i); }

  private terrainItem(e: TerrainEntry, name: string, source: CourseSource): CatalogueItem {
    let thumb: AnyCanvas | undefined | null = null;
    let color: string | undefined;
    const tiles = this.tiles;
    return {
      id: e.id, name, group: 'terrain', source, terrainWord: e.word,
      get color() { return (color ??= tiles.cssColor(e.word)); },
      thumbnail: () => {
        if (thumb === null) {
          const img = createImage(CELL_PX, CELL_PX);
          img.data.set(this.tiles.tile(e.word));
          thumb = rgbaToCanvas(img);
        }
        return thumb ?? undefined;
      },
    } as CatalogueItem;
  }

  private objectItem(o: GameObjectEntry, name: string): CatalogueItem {
    return {
      id: o.id, name, group: 'object', source: COURSE_KEYS[o.course]!, objectType: o.type, objectFlags: o.info.defaultFlags,
      color: o.info.behaviour === 'tree' ? '#1b5e20' : o.info.behaviour === 'obstacle' ? '#6d4c41' : '#7e57c2',
      thumbnail: () => this.sprites.thumb(o.id),
    };
  }

  items(): CatalogueItem[] { return this.list; }

  byId(id: AssetRef): CatalogueItem | undefined {
    const have = this.map.get(id);
    if (have) return have;
    const obj = parseObjectAssetId(id);
    if (obj) {
      const e = this.game.object(id);
      if (!e) return undefined;
      const item = this.objectItem(e, e.name + ' — ' + COURSE_LABELS[e.course]);
      this.map.set(id, item);
      return item;
    }
    const w = parseTerrainAssetId(id);
    if (w !== undefined) return this.brushForTerrain(w);
    return undefined;
  }

  brushForTerrain(word: number): CatalogueItem | undefined {
    const have = this.byWord.get(word);
    if (have) return have;
    const e = this.game.terrainWord(word);
    const item = this.terrainItem(e, shortName(e), sourceOf(e.courses));
    this.byWord.set(word, item); this.map.set(item.id, item);
    return item;
  }

  /** Average colour of a terrain word (minimap / schematic use). */
  colorOf(word: number): string { return this.tiles.cssColor(word); }
}

function shortName(e: TerrainEntry): string {
  const s = [...e.info.surfaces.entries()].sort((a, b) => b[1] - a[1]).map(([k]) => k);
  const names: Record<number, string> = { 0: 'fairway', 1: 'rough', 2: 'heavy rough', 3: 'green', 4: 'tee', 5: 'off course', 6: 'water hazard', 7: 'water', 8: 'hard ground', 0xb: 'bunker' };
  return s.slice(0, 2).map(k => names[k] ?? 's' + k).join(' / ') + ' 0x' + e.word.toString(16);
}

// ---------------------------------------------------------------- sprites and backdrops

class SpriteStore {
  private cache = new Map<string, { sprite?: SpriteImage; child?: SpriteImage; canvas?: AnyCanvas; childCanvas?: AnyCanvas } | null>();
  constructor(private p1: P1Image, private tiles: SpriteTiles, private game: GameCatalogue) {}
  /** ground: the game's trees in the colours of the flight view; other objects do not change */
  get(id: string, ground?: GroundKind) {
    const key = ground ? ground + ' ' + id : id;
    let v = this.cache.get(key);
    if (v !== undefined) return v;
    v = null;
    const e = this.game.object(id);
    const g = e?.graphics;
    if (g?.frame !== undefined && g.paletteBank !== undefined) {
      try {
        const own = ground && treeMapPalette(ground, e!.type, readBankPalette(this.p1, g.paletteBank));
        const colours = own ? own.map(c => neoWordToRgb(rgb5ToGameWord(this.p1, c))) : bankPaletteRgb(this.p1, g.paletteBank);
        const draw = (frame: number) => renderFrame(parseFrame(this.p1, frame), this.tiles, colours);
        const sprite = draw(g.frame);
        const child = g.childFrame !== undefined && e!.type !== 7 && e!.type !== 3 ? draw(g.childFrame) : undefined;
        v = { sprite, child, canvas: rgbaToCanvas(sprite.image), childCanvas: child ? rgbaToCanvas(child.image) : undefined };
      } catch { v = null; }
    }
    this.cache.set(key, v);
    return v;
  }
  thumb(id: string): AnyCanvas | undefined { return this.get(id)?.canvas; }
}

class BackdropStore {
  private cache = new Map<number, AnyCanvas | undefined>();
  constructor(private p1: P1Image, private tiles: SpriteTiles, private game: GameCatalogue) {}
  /** Course backdrop (32 x 6 cells of {tile, attribute}, column by column) drawn with its palette list. */
  image(course: number): RgbaImage {
    const t = this.game.themes[course]!.info;
    const pals = new HwPalettes().load(this.p1, t.palettes);
    const img = createImage(BACKDROP_COLUMNS * 16, BACKDROP_ROWS * 16, [0, 0, 0]);
    for (let i = 0; i < BACKDROP_COLUMNS * BACKDROP_ROWS; i++) {
      const tile = this.p1.u16(t.backdropMap + i * 4), attr = this.p1.u16(t.backdropMap + i * 4 + 2);
      const n = tile | (((attr >> 4) & 0xf) << 16);
      if (n >= this.tiles.count) continue;
      const px = this.tiles.get(n), pal = pals.rgb(attr >> 8);
      const ox = Math.floor(i / BACKDROP_ROWS) * 16, oy = (i % BACKDROP_ROWS) * 16;
      for (let k = 0; k < 256; k++) {
        const v = px[k]!; if (!v) continue;
        const c = pal[v]!, o = ((oy + (k >> 4)) * img.width + ox + (k & 15)) * 4;
        img.data[o] = c[0]; img.data[o + 1] = c[1]; img.data[o + 2] = c[2]; img.data[o + 3] = 255;
      }
    }
    return img;
  }
  thumb(course: number): AnyCanvas | undefined {
    if (!this.cache.has(course)) this.cache.set(course, rgbaToCanvas(this.image(course)));
    return this.cache.get(course);
  }
}

// ---------------------------------------------------------------- renderers

export class RomTerrainRenderer implements TerrainRenderer {
  readonly cellSize = CELL_PX;
  private scratch?: AnyCanvas;
  /** hills: lays the shaded ring around mounds as the export does */
  constructor(private tiles: TerrainTileCache, private ground?: GroundColours, private hills?: (hole: Hole) => Uint16Array) {}
  drawCells(ctx: CanvasRenderingContext2D, hole: Hole, x0: number, y0: number, x1: number, y1: number, dx: number, dy: number): void {
    x0 = Math.max(0, x0); y0 = Math.max(0, y0); x1 = Math.min(hole.width, x1); y1 = Math.min(hole.height, y1);
    if (x1 <= x0 || y1 <= y0) return;
    const w = (x1 - x0) * CELL_PX, h = (y1 - y0) * CELL_PX;
    const data = new ImageData(w, h);
    renderTerrainRegion(this.ground?.tiles(hole.theme) ?? this.tiles, this.hills?.(hole) ?? hole.terrain, hole.width, hole.height, x0, y0, x1, y1, data.data);
    paintVoidCells(hole, x0, y0, x1, y1, data.data, w);
    const m = ctx.getTransform?.();
    const identity = !m || (m.a === 1 && m.b === 0 && m.c === 0 && m.d === 1 && m.e === 0 && m.f === 0);
    if (identity) { ctx.putImageData(data, dx, dy); return; }
    // transformed context: go through a scratch canvas so the transform applies
    if (!this.scratch || this.scratch.width < w || this.scratch.height < h) this.scratch = makeCanvas(w, h);
    const s = this.scratch; if (!s) return;
    const g = s.getContext('2d') as CanvasRenderingContext2D | null; if (!g) return;
    g.putImageData(data, 0, 0);
    ctx.drawImage(s as CanvasImageSource, 0, 0, w, h, dx, dy, w, h);
  }
}

/**
 * Word 0 is the void ring around every map: the game never shows it and its tile is a
 * placeholder, so draw it as flat dark ground instead. Water-crossing cells (0x12AF) also
 * have a placeholder tile and are drawn as dark water.
 */
function paintVoidCells(hole: Hole, x0: number, y0: number, x1: number, y1: number, px: Uint8ClampedArray, stride: number): void {
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
    const w = hole.terrain[y * hole.width + x]!;
    // 0x12AF = sunken water-crossing ground: its tile is a placeholder, draw dark water
    const crossing = (w & 0x1fff) === 0x12af;
    if (w !== 0 && !crossing) continue;
    const [r, g, b] = crossing ? [22, 38, 74] : [18, 22, 26];
    for (let yy = 0; yy < CELL_PX; yy++) {
      let o = (((y - y0) * CELL_PX + yy) * stride + (x - x0) * CELL_PX) * 4;
      for (let xx = 0; xx < CELL_PX; xx++, o += 4) { px[o] = r; px[o + 1] = g; px[o + 2] = b; px[o + 3] = 255; }
    }
  }
}

/** Types whose records the editor manages through tee/pins/mounds (drawn as small markers only). */
const MANAGED_TYPES = new Set([3, 6, 7]);

export class RomObjectRenderer implements ObjectRenderer {
  constructor(private sprites: SpriteStore, private game: GameCatalogue) {}
  draw(ctx: CanvasRenderingContext2D, obj: HoleObject, sx: number, sy: number, scale: number, selected: boolean, ground?: GroundKind): void {
    const type = obj.type ?? parseObjectAssetId(obj.asset)?.type;
    const s = type !== undefined && !MANAGED_TYPES.has(type) && !(obj.flags & 4) ? this.sprites.get(obj.asset, ground) : null;
    if (s?.sprite && s.canvas) {
      const prev = ctx.imageSmoothingEnabled;
      ctx.imageSmoothingEnabled = false;
      if (s.child && s.childCanvas) {
        const b = s.child.bounds;
        ctx.drawImage(s.childCanvas as CanvasImageSource, sx + b.left * scale, sy + b.top * scale, (b.right - b.left) * scale, (b.bottom - b.top) * scale);
      }
      const b = s.sprite.bounds;
      const x = sx + b.left * scale, y = sy + b.top * scale, w = (b.right - b.left) * scale, h = (b.bottom - b.top) * scale;
      ctx.drawImage(s.canvas as CanvasImageSource, x, y, w, h);
      ctx.imageSmoothingEnabled = prev;
      if (selected) { ctx.lineWidth = 2; ctx.strokeStyle = '#ffeb3b'; ctx.strokeRect(x - 1, y - 1, w + 2, h + 2); }
      return;
    }
    // records without a sprite: small diamond with the type number
    const r = Math.max(4, 5 * Math.min(scale * 4, 2));
    ctx.beginPath();
    ctx.moveTo(sx, sy - r); ctx.lineTo(sx + r, sy); ctx.lineTo(sx, sy + r); ctx.lineTo(sx - r, sy); ctx.closePath();
    ctx.fillStyle = MANAGED_TYPES.has(type ?? -1) ? 'rgba(255,255,255,0.35)' : 'rgba(126,87,194,0.85)';
    ctx.fill();
    ctx.lineWidth = selected ? 3 : 1; ctx.strokeStyle = selected ? '#ffeb3b' : '#000'; ctx.stroke();
    if (r >= 6 && type !== undefined) { ctx.fillStyle = '#fff'; ctx.font = Math.round(r) + 'px sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(type.toString(16), sx, sy); }
  }
  hitRadius(obj: HoleObject): number {
    const s = this.sprites.get(obj.asset);
    if (!s?.sprite || (obj.flags & 4)) return 6;
    const b = s.sprite.bounds;
    return Math.max(6, Math.max(b.right - b.left, b.bottom - b.top) / 2);
  }
}

// ---------------------------------------------------------------- holes and validation

export class RomHoleSource implements HoleSource {
  constructor(private courses: CourseData[]) {}
  list(): OriginalHoleRef[] {
    const out: OriginalHoleRef[] = [];
    this.courses.forEach((c, ci) => c.holes.forEach((h, hi) => out.push({ course: ci, hole: hi + 1, label: COURSE_LABELS[ci] + ' — hole ' + (hi + 1) + ' (par ' + h.par + ')' })));
    return out;
  }
  load(course: number, hole: number): Hole {
    const h = this.courses[course]?.holes[hole - 1];
    if (!h) throw new Error('no such original hole: course ' + course + ' hole ' + hole);
    return originalHoleToModel(h, hole, course);
  }
}

/** Placeholders resolveTerrainPlaceholders could not resolve (it writes 0) go back to the placeholder. */
function keepUnresolved(orig: Uint16Array, resolved: Uint16Array): Uint16Array {
  const out = resolved.slice();
  for (let i = 0; i < orig.length; i++) if (isCustomTerrainWord(orig[i]!) && (out[i]! & 0x1fff) === 0) out[i] = orig[i]!;
  return out;
}

/** Game-engine rules on top of the editor's own checks (uses the ROM format limits). */
export class RomValidator implements CourseValidator {
  private libraryResolve: AssetResolve | undefined;
  private fillWord: (surface: number) => number | undefined = defaultFillWord;
  constructor(private p1: P1Image, private game: GameCatalogue) {}
  /**
   * Custom assets: the user's library (main.ts, once it is open) on top of the course file's own
   * embedded assets, and the plain fill word per surface used to check texture cells (an export
   * gives them free terrain ids with the same surface).
   */
  setCustomAssets(resolve: AssetResolve | undefined, fillWord?: (surface: number) => number | undefined): void {
    this.libraryResolve = resolve;
    if (fillWord) this.fillWord = fillWord;
  }
  validate(course: Course): Issue[] {
    const out: Issue[] = [];
    const emb = course.embeddedAssets.length ? embeddedAssetMap(course) : undefined;
    const resolve = (ref: string) => emb?.get(ref) ?? this.libraryResolve?.(ref);
    const customObject = (ref: string) => {
      const a = resolve(ref);
      if (!a || a.kind !== 'object') return undefined;
      try { return objectBehaviour(a); } catch { return undefined; }
    };
    for (const h of course.holes) {
      for (const o of h.objects) {
        const type = o.type ?? parseObjectAssetId(o.asset)?.type;
        if (type === undefined) continue;
        if (!(o.flags & 4) && objectHandler(this.p1, type) === undefined) {
          out.push({ severity: 'error', hole: h.number, message: 'Object type 0x' + type.toString(16) + ' has no in-game actor; it must have flag bit 2 set or the game crashes.', at: { x: o.x, y: o.y } });
        }
      }
      const treeTypes = new Set(h.objects.map(o => o.type ?? parseObjectAssetId(o.asset)?.type).filter((t): t is number => t !== undefined && (TREE_TYPES as readonly number[]).includes(t)));
      if (treeTypes.size > 1) out.push({ severity: 'warning', hole: h.number, message: 'This hole mixes tree types from different courses. Each tree keeps its look, but all of them collide like the export slot\'s own tree.' });
      let core;
      // texture cells whose asset resolves are checked as their surface's fill; the others stay
      // placeholders, so the bridge reports the missing asset as the export would
      const terrain = resolveTerrainPlaceholders(h.terrain, h.extra, (ref, _v, surface) =>
        ref !== undefined && resolve(ref)?.kind === 'terrain' ? this.fillWord(surface) ?? defaultFillWord(surface) : undefined);
      const checked = terrain === h.terrain ? h : { ...h, terrain: keepUnresolved(h.terrain, terrain) };
      try { core = modelHoleToCore(checked, { customObject, greenRoom: true }); } catch (e) {
        const probs = e instanceof BridgeError ? e.problems : [(e as Error).message];
        for (const p of probs) out.push({ severity: 'error', hole: h.number, message: p });
        continue;
      }
      for (const i of validateHole(core)) out.push({ severity: i.level, hole: h.number, message: i.message });
    }
    return out;
  }
}

// ---------------------------------------------------------------- factory

export interface RomBackends {
  game: GameCatalogue;
  tiles: TerrainTileCache;
  ground: RomGroundColours;
  sprites: SpriteStore;
  backdrops: BackdropStore;
  courses: CourseData[];
}

export function buildRomBackends(rom: RomSet): RomBackends {
  const p1 = rom.originalP1();
  const spriteTiles = new SpriteTiles(rom.original('200-c1.c1'), rom.original('200-c2.c2'));
  const game = new GameCatalogue(p1);
  const tiles = new TerrainTileCache(p1, spriteTiles);
  return {
    game,
    tiles,
    ground: new RomGroundColours(p1, spriteTiles, tiles),
    sprites: new SpriteStore(p1, spriteTiles, game),
    backdrops: new BackdropStore(p1, spriteTiles, game),
    courses: readAllCourses(p1),
  };
}

/**
 * Auto-tiling data is learned from the user's ROM (about 0.3 s), so it is built after the
 * editor's first paint; until then terrain brushes paint raw words.
 */
export function lazySurfacePainter(rom: RomSet, delayMs = 250): SurfacePainterProvider {
  let painter: SurfacePainter | undefined;
  let tileset: ReturnType<typeof buildRomTileSet>['tileset'] | undefined;
  const ready = new Promise<SurfacePainter | undefined>(resolve => {
    setTimeout(() => {
      try {
        const t = buildRomTileSet(rom.originalP1(), rom.original('200-c1.c1'), rom.original('200-c2.c2'));
        painter = createSurfacePainter(t.tileset, t.info);
        tileset = t.tileset;
      } catch (e) { console.error('auto-tiling unavailable', e); }
      resolve(painter);
    }, delayMs);
  });
  return { get: () => painter, ready, tileset: () => tileset };
}

/** Ports backed by the user's ROM; falls back to the schematic placeholders without one. */
export const romPorts: PortsFactory = rom => {
  if (!rom) return placeholderPorts(null);
  try {
    const b = buildRomBackends(rom);
    const catalogue = new RomCatalogue(b.game, b.tiles, b.sprites, b.backdrops);
    const p1 = rom.originalP1(), surface = romSurfaceFn(p1);
    return {
      catalogue,
      terrain: new RomTerrainRenderer(b.tiles, b.ground, h => h.mounds.length ? withHillRings(h.terrain, h.width, h.height, h.mounds, readHillRing(p1), surface) : h.terrain),
      ground: b.ground,
      objects: new RomObjectRenderer(b.sprites, b.game),
      holes: new RomHoleSource(b.courses),
      validator: new RomValidator(rom.originalP1(), b.game),
      surfacePainter: lazySurfacePainter(rom),
    } satisfies Ports;
  } catch (e) {
    console.error('could not build ROM-backed ports, using placeholders', e);
    return placeholderPorts(rom);
  }
};
