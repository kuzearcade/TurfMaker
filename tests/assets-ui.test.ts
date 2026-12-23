import { rectFromPoints, opaqueBounds, hexColour, defaultAnchor, defaultCollision, checkDraft, behaviourValue, OBJECT_BEHAVIOURS, TERRAIN_PIECES } from '../src/assets-ui/model';
import type { UserAsset } from '../src/core/model/asset';

describe('asset editor helpers', () => {
  it('rect from drag points is normalised and clamped', () => {
    expect(rectFromPoints(10, 20, 2, 5, 16, 16)).toEqual({ x: 2, y: 5, w: 8, h: 11 });
    expect(rectFromPoints(-5, -5, 3.2, 3.7, 100, 100)).toEqual({ x: 0, y: 0, w: 4, h: 4 });
  });
  it('opaque bounds ignore transparent colour', () => {
    const w = 4, h = 4, d = new Uint8ClampedArray(w * h * 4);
    const set = (x: number, y: number, r: number) => { const o = (y * w + x) * 4; d[o] = r; d[o + 3] = 255; };
    set(1, 1, 255); set(2, 3, 10); set(0, 0, 0xff); // magenta-ish key below
    d[3] = 255; d[0] = 255; d[1] = 0; d[2] = 255;
    expect(opaqueBounds(d, w, h, '#ff00ff')).toEqual({ x: 1, y: 1, w: 2, h: 3 });
    expect(opaqueBounds(new Uint8ClampedArray(64), 4, 4)).toBeUndefined();
  });
  it('misc', () => {
    expect(hexColour(255, 0, 16)).toBe('#ff0010');
    expect(defaultAnchor(32, 48)).toEqual({ x: 16, y: 47 });
    expect(defaultCollision(30, 60).y).toBeLessThan(0);
    for (const b of OBJECT_BEHAVIOURS) expect(behaviourValue(b.behaviour)).toBe(b.value);
    expect(new Set(TERRAIN_PIECES.map(p => p.name)).size).toBe(TERRAIN_PIECES.length);
  });
  it('draft checks', () => {
    const a: UserAsset = { id: '', name: '', author: '', licence: 'CC0-1.0', kind: 'object', behaviour: { kind: 'obstacle', gameType: 4 },
      anchor: { x: 0, y: 0 }, dither: 'none', frames: [] };
    expect(checkDraft(a, undefined).errors.length).toBe(2);
    expect(checkDraft({ ...a, name: 'x' }, { width: 300, height: 10 }).errors[0]).toMatch(/at most 256/);
    expect(checkDraft({ ...a, name: 'x', kind: 'terrain', behaviour: { kind: 'surface', surface: 0 } }, { width: 16, height: 16 }).errors[0]).toMatch(/fill/);
  });
});
