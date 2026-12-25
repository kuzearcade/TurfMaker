/**
 * Interfaces between the editor UI and the game-data back ends (course format, graphics,
 * catalogue). The UI only talks to these. Placeholder implementations draw a plain colour
 * schematic from terrain word values so the editor works before the real decoders land.
 *
 * To plug in real implementations call setPortsFactory() before the editor mounts
 * (see src/main.ts), e.g. a factory that builds a catalogue and tile renderer from the RomSet.
 */
import type { Course, Hole, HoleObject, AssetRef } from '../core/model/course';
import type { RomSet } from '../core/rom/romset';
import type { SurfacePainter } from '../core/autotile/editor-adapter';
import type { TerrainTileCache } from '../core/catalogue/pixels';
import type { GroundKind } from '../core/themes-custom/ground';
import type { UserAsset } from '../core/model/asset';
import type { RgbaImage } from '../core/gfx/image';

export type CourseSource = 'usa' | 'germany' | 'japan' | 'australia' | 'shared' | 'custom' | 'pack';
export type CatalogueGroup = 'terrain' | 'object' | 'special' | 'theme';
export type SpecialKind = 'tee' | 'pin' | 'mound';

export interface CatalogueItem {
  id: AssetRef;
  name: string;
  group: CatalogueGroup;
  source: CourseSource;
  /** terrain brushes: the terrain word painted */
  terrainWord?: number;
  /** objects: game object type and default flags */
  objectType?: number;
  objectFlags?: number;
  special?: SpecialKind;
  /** solid-ground brushes: game surface code painted through auto-tiling (0 fairway, 1 rough, 2 heavy rough, 3 green, 5 OB, 6 water hazard, 7 sea, 8 hard surface, 0xB bunker) */
  surface?: number;
  /** terrain brushes: palette section (e.g. "Solid ground", "Bunker shapes"); absent = "Solid ground" */
  family?: string;
  /** schematic colour (CSS) used by placeholder renderers and swatches */
  color?: string;
  /** optional thumbnail for the palette */
  thumbnail?: () => CanvasImageSource | undefined;
  placeholder?: boolean;
  /** from a pack that ships with the editor: listed under "Third Party Content" */
  thirdParty?: boolean;
}

export interface AssetCatalogue {
  items(): CatalogueItem[];
  byId(id: AssetRef): CatalogueItem | undefined;
  /** best brush for a terrain word (eyedropper) */
  brushForTerrain(word: number): CatalogueItem | undefined;
  /** value written by the eraser */
  readonly eraseWord: number;
  /** change notifications (user assets imported, packs loaded) */
  onChange?(fn: () => void): void;
}

/** Draws terrain cells at native resolution: cellSize pixels per cell. */
export interface TerrainRenderer {
  readonly cellSize: number;
  /** draw cells [x0,x1) x [y0,y1) of hole with cell (x0,y0) at pixel (dx,dy) */
  drawCells(ctx: CanvasRenderingContext2D, hole: Hole, x0: number, y0: number, x1: number, y1: number, dx: number, dy: number): void;
}

/** Ground colours of the holes' themes on the map (snow, desert, dry grass, moonlit snow). */
export interface GroundColours {
  /** view option; off = the game's green everywhere */
  enabled: boolean;
  /** ground of a hole theme, whatever the view option says */
  kindOf(theme: string): GroundKind | undefined;
  /** tiles to draw a hole with this theme (cached per ground) */
  tiles(theme: string): TerrainTileCache;
  /** a custom texture as the game shows it on a hole with this theme; undefined = draw the picture itself (no ground colour) */
  texture(theme: string, ref: string, asset: UserAsset, picture: RgbaImage): RgbaImage | undefined;
}

/** Draws an object centred at screen (sx, sy); scale = screen pixels per map unit. */
export interface ObjectRenderer {
  /** ground = recolour the game's trees for this ground */
  draw(ctx: CanvasRenderingContext2D, obj: HoleObject, sx: number, sy: number, scale: number, selected: boolean, ground?: GroundKind): void;
  /** hit-test radius in map units */
  hitRadius(obj: HoleObject): number;
}

export interface OriginalHoleRef { course: number; hole: number; label: string }
/** Original holes read from the user's ROM (Phase 1, fork A2). */
export interface HoleSource {
  list(): OriginalHoleRef[];
  load(course: number, hole: number): Hole;
}

export type IssueSeverity = 'error' | 'warning';
export interface Issue { severity: IssueSeverity; hole?: number; message: string; at?: { x: number; y: number } }
export interface CourseValidator { validate(course: Course): Issue[] }

export interface Ports {
  catalogue: AssetCatalogue;
  terrain: TerrainRenderer;
  objects: ObjectRenderer;
  holes: HoleSource;
  validator?: CourseValidator; // extra rules on top of the built-in ones
  /** optional auto-tiling (src/core/autotile); built lazily, so get() is undefined until ready */
  surfacePainter?: SurfacePainterProvider;
  textures?: TextureInfo;
  /** ground colours; needs the ROM and, for the themes, the asset library */
  ground?: GroundColours;
}

export interface SurfacePainterProvider {
  get(): SurfacePainter | undefined;
  readonly ready: Promise<SurfacePainter | undefined>;
  /** the auto-tiling tile set (custom terrain textures need it to tell plain fills apart) */
  tileset?(): { index(word: number): number; surfA: Uint8Array; surfB: Uint8Array } | undefined;
}

/** Custom terrain textures (user / pack assets): texture geometry for the texture brush. */
export interface TextureInfo { geometry(ref: string): { cols: number; rows: number; variants: number } | undefined }

// ---------------------------------------------------------------- placeholders

const PLACEHOLDER_TERRAIN: [string, number, string][] = [
  ['Fairway', 1, '#3f9b3f'], ['Rough', 2, '#2c6a2c'], ['Deep rough', 3, '#1e4a1e'], ['Bunker / sand', 4, '#e3d18c'],
  ['Green', 5, '#74d874'], ['Fringe', 6, '#5bbb5b'], ['Water', 7, '#3a6fd8'], ['Out of bounds', 8, '#5a5a5a'],
  ['Cart path / sidewalk', 9, '#c4c0b6'], ['Tee box', 10, '#93e493'], ['Cliff', 11, '#8a6a4a'], ['Sand dunes', 12, '#cdb36a'],
];
const PLACEHOLDER_OBJECTS: [string, number, CourseSource, string][] = [
  ['Tree', 4, 'usa', '#1b5e20'], ['Bush', 5, 'germany', '#33691e'], ['Tall tree', 0xa, 'japan', '#004d40'],
  ['Palm', 0xc, 'australia', '#827717'], ['Rock pillar', 0xe, 'usa', '#6d4c41'],
];
const COURSES: [CourseSource, string][] = [['usa', 'USA'], ['germany', 'Germany'], ['japan', 'Japan'], ['australia', 'Australia']];

export class PlaceholderCatalogue implements AssetCatalogue {
  private list: CatalogueItem[];
  private map = new Map<string, CatalogueItem>();
  readonly eraseWord = 0;
  constructor() {
    this.list = [
      ...PLACEHOLDER_TERRAIN.map(([name, w, color]): CatalogueItem => ({ id: 'game:terrain/placeholder-' + w, name, group: 'terrain', source: 'shared', terrainWord: w, color, placeholder: true })),
      ...PLACEHOLDER_OBJECTS.map(([name, t, source, color]): CatalogueItem => ({ id: 'game:' + source + '/object/type-' + t, name, group: 'object', source, objectType: t, objectFlags: 0, color, placeholder: true })),
      { id: 'game:special/tee', name: 'Tee', group: 'special', source: 'shared', special: 'tee', color: '#ffffff' },
      { id: 'game:special/pin', name: 'Pin position', group: 'special', source: 'shared', special: 'pin', color: '#ff3b3b' },
      { id: 'game:special/mound', name: 'Mound (height)', group: 'special', source: 'shared', special: 'mound', color: '#c08040' },
      ...COURSES.map(([s, n]): CatalogueItem => ({ id: 'game:theme/' + s, name: n + ' theme', group: 'theme', source: s })),
    ];
    for (const i of this.list) this.map.set(i.id, i);
  }
  items(): CatalogueItem[] { return this.list; }
  byId(id: string): CatalogueItem | undefined { return this.map.get(id); }
  brushForTerrain(word: number): CatalogueItem | undefined { return this.list.find(i => i.terrainWord === word); }
}

/** Stable colour for any terrain word: catalogue colour if known, else a hashed hue. */
export function schematicColor(word: number, catalogue?: AssetCatalogue): string {
  if (word === 0) return '#202426';
  const c = catalogue?.brushForTerrain(word)?.color;
  if (c) return c;
  const hue = (word * 47) % 360;
  return 'hsl(' + hue + ' 45% ' + (35 + (word >> 8) % 4 * 8) + '%)';
}

export class SchematicTerrainRenderer implements TerrainRenderer {
  readonly cellSize = 4;
  private colors = new Map<number, string>();
  constructor(private catalogue?: AssetCatalogue) {}
  private color(w: number): string {
    let c = this.colors.get(w);
    if (!c) { c = schematicColor(w, this.catalogue); this.colors.set(w, c); }
    return c;
  }
  drawCells(ctx: CanvasRenderingContext2D, hole: Hole, x0: number, y0: number, x1: number, y1: number, dx: number, dy: number): void {
    const s = this.cellSize;
    for (let y = y0; y < y1; y++) {
      // draw runs of equal cells as one rect
      let x = x0;
      while (x < x1) {
        const w = hole.terrain[y * hole.width + x] ?? 0;
        let e = x + 1;
        while (e < x1 && hole.terrain[y * hole.width + e] === w) e++;
        ctx.fillStyle = this.color(w);
        ctx.fillRect(dx + (x - x0) * s, dy + (y - y0) * s, (e - x) * s, s);
        x = e;
      }
    }
  }
}

export class SchematicObjectRenderer implements ObjectRenderer {
  constructor(private catalogue: AssetCatalogue) {}
  draw(ctx: CanvasRenderingContext2D, obj: HoleObject, sx: number, sy: number, scale: number, selected: boolean): void {
    const item = this.catalogue.byId(obj.asset);
    const r = Math.max(3, 12 * scale);
    ctx.beginPath();
    ctx.arc(sx, sy, r, 0, Math.PI * 2);
    ctx.fillStyle = item?.color ?? '#9c27b0';
    ctx.fill();
    ctx.lineWidth = selected ? 3 : 1;
    ctx.strokeStyle = selected ? '#ffeb3b' : '#000';
    ctx.stroke();
  }
  hitRadius(): number { return 14; }
}

export class EmptyHoleSource implements HoleSource {
  list(): OriginalHoleRef[] { return []; }
  load(): Hole { throw new Error('original holes are not available yet'); }
}

export type PortsFactory = (rom: RomSet | null) => Ports;

export const placeholderPorts: PortsFactory = () => {
  const catalogue = new PlaceholderCatalogue();
  return { catalogue, terrain: new SchematicTerrainRenderer(catalogue), objects: new SchematicObjectRenderer(catalogue), holes: new EmptyHoleSource() };
};

let factory: PortsFactory = placeholderPorts;
/** Register the real back ends (call before mounting the editor). */
export function setPortsFactory(f: PortsFactory): void { factory = f; }
export function createPorts(rom: RomSet | null): Ports { return factory(rom); }
