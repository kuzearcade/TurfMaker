// Synthetic-only tests of the preview helpers (no ROM data).
import { viewDir, dirAngle, themeIndex, playHoleFromModel, GAME_CAMERA } from '../src/core/preview';
import { emptyHole } from '../src/core/model/course';

describe('preview geometry', () => {
  it('maps 16 view steps to directions and back', () => {
    for (let k = 0; k < 16; k++) {
      const d = viewDir(k);
      expect(Math.hypot(d.x, d.y)).toBeCloseTo(1, 6);
      expect(dirAngle(d.x, d.y)).toBeCloseTo(k % 16, 6);
    }
    expect(viewDir(0).y).toBeCloseTo(-1); // 0 looks up the map
    expect(viewDir(4).x).toBeCloseTo(1);
  });
  it('places the ball where the calibrated camera puts it (about row 178 of 224)', () => {
    const c = GAME_CAMERA;
    const y = c.horizon + (c.focal * c.height) / c.behind;
    expect(y).toBeGreaterThan(160);
    expect(y).toBeLessThan(200);
  });
});

describe('model adapter', () => {
  it('converts row-major terrain to column-major and keeps tee/pins/objects', () => {
    const h = emptyHole(1, 3, 2);
    h.terrain.set([1, 2, 3, 4, 5, 6]); // rows: [1 2 3] [4 5 6]
    h.tee = { x: 10, y: 20 }; h.pins = [{ x: 5, y: 6 }];
    h.objects = [{ asset: 'game:usa/obj/4', flags: 0, x: 1, y: 2 }, { asset: 'user:abc', flags: 0, x: 3, y: 4 }];
    h.theme = 'game:theme/japan';
    const p = playHoleFromModel(h);
    expect(Array.from(p.view.map)).toEqual([1, 4, 2, 5, 3, 6]);
    expect(p.view.objects).toEqual([{ type: 4, x: 1, y: 2, flags: 0 }]);
    expect(p.tee).toEqual({ x: 10, y: 20 });
    expect(p.theme).toBe(2);
    expect(themeIndex('nope')).toBe(0);
  });
});
