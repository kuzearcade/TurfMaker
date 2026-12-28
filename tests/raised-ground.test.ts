import { describe, it, expect } from 'vitest';
import { moundHeight, isRaised, shownAt, standsAt, withRaisedFlags, pinsRaised, RAISED_FLAG } from '../src/core/course/height';
import { modelHoleToCore } from '../src/core/bridge/hole-bridge';
import { emptyHole, emptyCourse, type Hole } from '../src/core/model/course';
import { playHoleFromModel } from '../src/core/preview/adapt';
import { hitTest } from '../src/ui/tools-core';
import { validateCourse } from '../src/ui/validate';
import { centreOnInk } from '../src/core/identity/apply';

/** A hole with a raised green (mound under the pins), a tee on flat ground, one tree on the hill and one off it. */
function raisedHole(): Hole {
  const h = emptyHole(1, 40, 100);
  h.terrain.fill(1);
  h.tee = { x: 320, y: 1500 };
  h.pins = [{ x: 320, y: 256 }, { x: 340, y: 270 }];
  h.mounds = [{ x: 320, y: 250 }];
  h.objects = [
    { asset: 'game:usa/obj/3', type: 3, flags: 0, x: 0, y: 0 },
    { asset: 'game:usa/obj/7', type: 7, flags: 1, x: 320, y: 1500 },
    { asset: 'game:usa/obj/0', type: 0, flags: 4, x: 320, y: 256 },
    { asset: 'game:usa/obj/a', type: 10, flags: 2, x: 400, y: 260 },
    { asset: 'game:usa/obj/a', type: 10, flags: 2, x: 400, y: 900 },
  ];
  return h;
}
const raisedOf = (h: Hole) => modelHoleToCore(h).objects.filter(o => o.type !== 6).map(o => !!(o.flags & RAISED_FLAG));

describe('raised ground', () => {
  it('has full height near the mound, a slope, then nothing', () => {
    const m = [{ x: 500, y: 500 }];
    expect([0, 0x80, 0x90, 0x9f, 0xa0].map(d => moundHeight(m, 500 + d, 500))).toEqual([256, 256, 128, 8, 0]);
    expect(moundHeight([], 500, 500)).toBe(0);
  });

  it('the export sets the raised flag on the flag, green and trees of a raised green only', () => {
    expect(raisedOf(raisedHole())).toEqual([true, false, true, true, false]);
  });

  it('the export clears a stale flag once the mound is gone', () => {
    const h = raisedHole();
    h.mounds = [];
    for (const o of h.objects) o.flags |= RAISED_FLAG;
    expect(raisedOf(h)).toEqual([false, false, false, false, false]);
  });

  it('a raised tee gets the flag too, and the other flag bits stay', () => {
    const h = raisedHole();
    h.mounds = [{ x: 330, y: 1490 }];
    const core = modelHoleToCore(h);
    expect(core.objects.find(o => o.type === 7)!.flags).toBe(1 | RAISED_FLAG);
    expect(core.objects[0]!.flags).toBe(0);
  });

  it('the flag record follows most of the pins', () => {
    const m = [{ x: 100, y: 100 }], up = { x: 100, y: 100 }, down = { x: 900, y: 900 };
    expect(pinsRaised(m, [up, up, down])).toBe(true);
    expect(pinsRaised(m, [up, down, down])).toBe(false);
    expect(withRaisedFlags([{ type: 3, flags: 2, x: 0, y: 0 }, { type: 6, flags: 6, x: 100, y: 100 }], [up]).map(o => o.flags)).toEqual([10, 6]);
  });

  it('shownAt and standsAt undo each other, on and off the hill', () => {
    const m = [{ x: 320, y: 250 }];
    for (const p of [{ x: 320, y: 256 }, { x: 320, y: 900 }]) expect(standsAt(m, shownAt(m, p))).toEqual(p);
    expect(shownAt(m, { x: 320, y: 256 })).toEqual({ x: 320, y: 244 });
  });

  it('the editor finds a pin where it is shown', () => {
    const h = raisedHole();
    expect(hitTest(h, 320, 244, 3)).toEqual({ kind: 'pin', index: 0 });
    expect(hitTest(h, 320, 256, 3)).toBeNull();
  });

  it('the preview uses the same flags as the export', () => {
    const v = playHoleFromModel(raisedHole()).view.objects;
    expect(v.filter(o => o.type === 10).map(o => !!(o.flags! & RAISED_FLAG))).toEqual([true, false]);
  });

  it('warns when only some pins are on the hill', () => {
    const c = emptyCourse();
    c.holes[0] = raisedHole();
    const has = () => validateCourse(c).some(i => i.hole === 1 && /pins are on raised ground/.test(i.message));
    expect(has()).toBe(false);
    c.holes[0]!.pins.push({ x: 320, y: 700 });
    expect(has()).toBe(true);
    expect(isRaised(c.holes[0]!.mounds, 320, 700)).toBe(false);
  });
});

describe('scorecard banner', () => {
  it('is centred on the letters it replaces, whatever the height of the new text', () => {
    // letters 200x20 from (-100, -22): middle at (0, -12)
    const ink = { left: -100, top: -22, width: 200, height: 20 };
    for (const [w, h] of [[120, 18], [244, 17], [90, 26]] as const) {
      const o = centreOnInk({ width: w, height: h }, ink);
      expect(Math.abs(-o.ox + w / 2 - 0)).toBeLessThanOrEqual(0.5);
      expect(Math.abs(-o.oy + h / 2 + 12)).toBeLessThanOrEqual(0.5);
    }
  });
});
