/** Development-only sample course (placeholder terrain words) for screenshots and manual testing. */
import { emptyCourse, type Course } from '../core/model/course';

export function demoCourse(): Course {
  const c = emptyCourse();
  c.meta.name = 'Demo course'; c.meta.shortName = 'DEMO'; c.meta.label = 'DEV';
  for (const h of c.holes) {
    const W = h.width, H = h.height;
    h.terrain.fill(2); // rough
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const cx = W / 2 + Math.sin(y / 18) * 5;
      const k = y * W + x;
      if (x < 2 || x >= W - 2) h.terrain[k] = 8;
      else if (Math.abs(x - cx) < 6 && y > 12 && y < H - 22) h.terrain[k] = 1;
      if (Math.hypot(x - cx, y - (H - 14)) < 6) h.terrain[k] = 5;
      if (Math.hypot(x - cx - 7, y - (H - 20)) < 2.5) h.terrain[k] = 4;
      if (y > 50 && y < 60 && x > 3 && x < 10) h.terrain[k] = 7;
      if (y > H - 8 && y < H - 4 && Math.abs(x - W / 2) < 3) h.terrain[k] = 10;
    }
    for (let y = 2; y < 8; y++) for (let x = Math.floor(W / 2) - 3; x < Math.floor(W / 2) + 3; x++) h.terrain[y * W + x] = 10;
    h.tee = { x: (W / 2) * 16, y: 5 * 16 };
    h.pins = [{ x: (W / 2 + Math.sin((H - 14) / 18) * 5) * 16, y: (H - 14) * 16 }];
    h.objects = [
      { asset: 'game:usa/object/type-4', type: 4, flags: 0, x: 4 * 16, y: 30 * 16 },
      { asset: 'game:usa/object/type-4', type: 4, flags: 0, x: (W - 5) * 16, y: 70 * 16 },
      { asset: 'game:australia/object/type-12', type: 12, flags: 0, x: 26 * 16, y: 95 * 16 },
    ];
  }
  return c;
}
