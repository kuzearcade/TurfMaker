/** Ground colours (snow, desert, dry grass) on the editor's map: which hole theme has one, and tiles per ground. */
import type { P1Image } from '../core/rom/p1';
import type { SpriteTiles } from '../core/gfx/sprite-tile';
import { TerrainTileCache } from '../core/catalogue/pixels';
import { groundMapPalettes, isThemeAsset, type GroundKind } from '../core/themes-custom';
import type { AssetResolve } from './custom-assets';
import type { GroundColours } from './ports';

export class RomGroundColours implements GroundColours {
  enabled = true;
  private byKind = new Map<GroundKind, TerrainTileCache>();
  constructor(private p1: P1Image, private sprites: SpriteTiles, private plain: TerrainTileCache, private resolve?: AssetResolve) {}
  /** themes come from the asset library, which loads after the ROM */
  setThemes(resolve: AssetResolve): void { this.resolve = resolve; }
  kindOf(theme: string): GroundKind | undefined {
    if (theme.startsWith('game:')) return undefined;
    const a = this.resolve?.(theme);
    return isThemeAsset(a) ? a.behaviour.ground : undefined;
  }
  tiles(theme: string): TerrainTileCache {
    const kind = this.enabled ? this.kindOf(theme) : undefined;
    if (!kind) return this.plain;
    let t = this.byKind.get(kind);
    if (!t) { t = new TerrainTileCache(this.p1, this.sprites, this.plain.animFrame, groundMapPalettes(this.p1, kind)); this.byKind.set(kind, t); }
    return t;
  }
}
