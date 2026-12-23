/**
 * A27: texture placeholders reach neither the playtest map nor the physics (they become the fill
 * word of their surface, or a planned id); custom objects collide as their base type unless they
 * are decorations. Synthetic data only (no ROM).
 */
import { describe, it, expect } from 'vitest';
import { emptyHole } from '../src/core/model/course';
import { customTerrainWord, isCustomTerrainWord, CUSTOM_TERRAIN_KEY } from '../src/core/customassets/terrain';
import { playHoleFromModel, resolvedTerrain, SURFACE_FILL_WORDS } from '../src/core/preview/adapt';
import { needsPatchedImage } from '../src/ui/preview-image';

const hole = (fill: number) => { const h = emptyHole(1, 8, 6); h.terrain.fill(fill); return h; };

function texturedHole() {
  const h = hole(0x110);
  h.extra = { [CUSTOM_TERRAIN_KEY + '0']: 'user:stripes', [CUSTOM_TERRAIN_KEY + '1']: 'user:dots' };
  h.terrain[9] = customTerrainWord(0, 0, 3);            // fairway texture
  h.terrain[10] = customTerrainWord(1, 3, 0, 0x2000);   // green texture with the game's cell flag
  return h;
}

describe('texture placeholders in the playtest', () => {
  it('become the fill word of their surface, keeping the cell flag', () => {
    const h = texturedHole();
    const t = resolvedTerrain(h);
    expect(t[9]).toBe(SURFACE_FILL_WORDS[0]);
    expect(t[10]).toBe(SURFACE_FILL_WORDS[3]! | 0x2000);
    expect(t[0]).toBe(0x110);
    expect(resolvedTerrain({ terrain: h.terrain.map(w => isCustomTerrainWord(w) ? 0x110 : w), extra: {} })).not.toBe(t);
  });
  it('use a given fill word, or a planned id when one is known', () => {
    const h = texturedHole();
    expect(resolvedTerrain(h, s => (s === 0 ? 0x011 : undefined))[9]).toBe(0x011);
    expect(resolvedTerrain(h, undefined, (ref, v) => (ref === 'user:stripes' ? 0x700 + v : undefined))[9]).toBe(0x703);
  });
  it('never reach the play map (column-major) used by the view and physics', () => {
    const play = playHoleFromModel(texturedHole());
    expect(Array.from(play.view.map).some(isCustomTerrainWord)).toBe(false);
    expect(Array.from(play.view.map)).toContain(SURFACE_FILL_WORDS[3]! | 0x2000);
  });
});

describe('custom objects in the playtest', () => {
  it('collide as their base type; decorations get the no-collision flag; unknown ones are left out', () => {
    const h = hole(0x10);
    h.objects.push({ asset: 'user:rock', x: 40, y: 40, flags: 0 }, { asset: 'user:sign', x: 60, y: 40, flags: 0 }, { asset: 'user:gone', x: 80, y: 40, flags: 0 });
    const beh: Record<string, { gameType: number; decoration: boolean }> = { 'user:rock': { gameType: 4, decoration: false }, 'user:sign': { gameType: 5, decoration: true } };
    const play = playHoleFromModel(h, undefined, { customObject: id => beh[id] });
    expect(play.view.objects).toEqual([{ type: 4, x: 40, y: 40, flags: 0 }, { type: 5, x: 60, y: 40, flags: 0x80 }]);
    expect(needsPatchedImage(h)).toBe(true);
    expect(needsPatchedImage(hole(0x10))).toBe(false);
    expect(needsPatchedImage(texturedHole())).toBe(true);
  });
});
