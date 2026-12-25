/** Ground colours (snow, desert, dry grass, moonlit snow) on the editor's map: which hole theme has one, and tiles per ground. */
import type { P1Image } from '../core/rom/p1';
import type { SpriteTiles } from '../core/gfx/sprite-tile';
import { TerrainTileCache } from '../core/catalogue/pixels';
import { groundMapPalettes, themeGround, type GroundKind } from '../core/themes-custom';
import { previewTextureColours, textureGrounds } from '../core/customassets/terrain';
import type { DitherMode } from '../core/customassets/quantize';
import type { RgbaImage } from '../core/gfx/image';
import type { Course } from '../core/model/course';
import type { UserAsset } from '../core/model/asset';
import type { AssetResolve } from './custom-assets';
import type { GroundColours } from './ports';

export class RomGroundColours implements GroundColours {
  enabled = true;
  private byKind = new Map<GroundKind, TerrainTileCache>();
  constructor(private p1: P1Image, private sprites: SpriteTiles, private plain: TerrainTileCache, private resolve?: AssetResolve) {}
  /** themes come from the asset library, which loads after the ROM */
  setThemes(resolve: AssetResolve): void { this.resolve = resolve; }
  /** the open course: which grounds a texture is used on decides its colours, as in the export */
  setCourse(course: () => Pick<Course, 'holes'> | undefined): void { this.course = course; }
  private course: () => Pick<Course, 'holes'> | undefined = () => undefined;
  private textures = new WeakMap<UserAsset, Map<string, RgbaImage | undefined>>();
  kindOf(theme: string): GroundKind | undefined {
    return this.resolve && themeGround(theme, this.resolve);
  }
  tiles(theme: string): TerrainTileCache {
    const kind = this.enabled ? this.kindOf(theme) : undefined;
    if (!kind) return this.plain;
    let t = this.byKind.get(kind);
    if (!t) { t = new TerrainTileCache(this.p1, this.sprites, this.plain.animFrame, groundMapPalettes(this.p1, kind)); this.byKind.set(kind, t); }
    return t;
  }
  texture(theme: string, ref: string, asset: UserAsset, picture: RgbaImage): RgbaImage | undefined {
    const shown = this.enabled ? this.kindOf(theme) : undefined;
    if (!shown || asset.behaviour.kind !== 'surface') return undefined;
    const mixed = textureGrounds(this.course()?.holes ?? [], h => this.kindOf(h.theme)).get(ref) === 'mixed';
    let made = this.textures.get(asset);
    if (!made) this.textures.set(asset, made = new Map());
    const key = shown + (mixed ? ' mixed' : '');
    if (!made.has(key)) made.set(key, previewTextureColours(this.p1, picture, asset.behaviour.surface, (asset.dither as DitherMode) ?? 'none', undefined, mixed ? undefined : shown, shown)?.image);
    return made.get(key);
  }
}
