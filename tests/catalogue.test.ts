import { P1Image, P1_SIZE } from '../src/core/rom/p1';
import {
  familyOf, pickFillBrushes, countWordUsage, renderTerrainRegion, readObjectGraphics, readCollisionShape, collisionFor,
  treeShapeIndex, objectTypeInfo, objectAssetId, parseObjectAssetId, terrainAssetId, parseTerrainAssetId, usedByCourses,
  type TerrainWordInfo,
} from '../src/core/catalogue';

const blank = () => P1Image.fromFile(new Uint8Array(P1_SIZE));
const info = (word: number, surfaces: [number, number][], usage: [number, number, number, number]): TerrainWordInfo =>
  ({ word, family: familyOf(word, new Map(surfaces)), surfaces: new Map(surfaces), main: surfaces[0]![0], usage });

describe('catalogue: terrain', () => {
  it('assigns families by id range and surface mix', () => {
    expect(familyOf(0x010, new Map([[0, 256]]))).toBe('fill');
    expect(familyOf(0x012, new Map([[0, 100], [1, 156]]))).toBe('edge');
    expect(familyOf(0x430, new Map([[3, 100], [0, 156]]))).toBe('green-edge');
    expect(familyOf(0x600, new Map([[3, 256]]))).toBe('green');
    expect(familyOf(0xb00, new Map([[2, 256]]))).toBe('fill');
    expect(familyOf(0xb10, new Map([[2, 9], [1, 247]]))).toBe('heavy-rough-shape');
    expect(familyOf(0xb90, new Map([[0xb, 256]]))).toBe('bunker-shape');
    expect(familyOf(0xc80, new Map([[8, 256]]))).toBe('cart-path');
    expect(familyOf(0xe12, new Map([[1, 256]]))).toBe('art');
    expect(familyOf(0x1098, new Map([[7, 256]]))).toBe('water-feature');
    expect(familyOf(0x1123, new Map([[5, 256]]))).toBe('bridge-rock');
    expect(familyOf(0x12c4, new Map([[8, 256]]))).toBe('sea-cliff');
    expect(familyOf(0x2010, new Map([[0, 256]]))).toBe('fill'); // bit 0x2000 ignored for the family
  });
  it('picks the most used solid word per surface, skipping 0x2000 variants', () => {
    const fills = pickFillBrushes([
      info(0x010, [[0, 256]], [10, 0, 0, 0]), info(0x2010, [[0, 256]], [99, 0, 0, 0]), info(0xd10, [[0, 256]], [3, 0, 0, 0]),
      info(0x390, [[5, 256]], [5, 5, 5, 5]), info(0x012, [[0, 128], [1, 128]], [500, 0, 0, 0]),
    ]);
    expect(fills.map(f => [f.surface, f.word])).toEqual([[0, 0x010], [5, 0x390]]);
  });
  it('counts usage per course', () => {
    const u = countWordUsage([[new Uint16Array([1, 1, 2])], [], [new Uint16Array([2])], []]);
    expect(u.get(1)).toEqual([2, 0, 0, 0]);
    expect(u.get(2)).toEqual([1, 0, 1, 0]);
    expect(usedByCourses(u.get(2)!)).toEqual([0, 2]);
  });
  it('assembles a row-major region from tiles', () => {
    const src = { tile: (w: number) => new Uint8ClampedArray(16 * 16 * 4).fill(w) };
    const t = new Uint16Array([1, 2, 3, 4, 5, 6]); // 3 wide, 2 high
    const buf = renderTerrainRegion(src, t, 3, 2, 1, 0, 3, 2);
    const w = 32;
    expect(buf[0]).toBe(2);                         // cell (1,0)
    expect(buf[(0 * w + 16) * 4]).toBe(3);          // cell (2,0)
    expect(buf[(16 * w + 0) * 4]).toBe(5);          // cell (1,1)
    expect(buf[(31 * w + 31) * 4]).toBe(6);         // cell (2,1)
  });
});

describe('catalogue: objects', () => {
  it('decodes frame and palette operands from handler instructions', () => {
    const p = blank();
    p.w16(0x30f6, 0x2d7c); p.w32(0x30f8, 0x8b118); p.w16(0x30fc, 0x002c); // move.l #frame,($2c,a6)
    p.w16(0x30fe, 0x724a);                                                // moveq #$4a,d1
    expect(readObjectGraphics(p, 0xa)).toEqual({ frame: 0x8b118, paletteBank: 0x4a });
    p.w16(0x2fb0, 0x323c); p.w16(0x2fb2, 0x249); p.w16(0x2fe4, 0x41f9); p.w32(0x2fe6, 0xabfee);
    expect(readObjectGraphics(p, 0xe)).toEqual({ frame: 0xabfee, paletteBank: 0x249 });
    expect(readObjectGraphics(p, 0x5)).toEqual({}); // wrong opcode -> nothing
  });
  it('reads collision bands and follows the course tree type', () => {
    const p = blank();
    p.w32(0x8662 + 8, 0x9000);                // shape index 8 -> 0x9000
    p.w32(0x9000, 0); p.w32(0x9004, 0x80000); p.w32(0x9008, 0x4000); p.w32(0x900c, 1);
    p.w32(0x9010, 0xffffffff);
    expect(readCollisionShape(p, 8)).toEqual([{ zLow: 0, zHigh: 8, radius: 0.25, response: 1 }]);
    p.w16(0x5a194 + 2 * 1, 5);                // course 1 tree type 5 -> shape 8
    expect(collisionFor(p, 0xa, 1)).toHaveLength(1);   // a USA palm in the Germany slot collides like a conifer
    expect(collisionFor(p, 0x1, 1)).toEqual([]);       // markers never collide
    expect(treeShapeIndex(7)).toBeUndefined();
  });
  it('knows which types must not spawn actors', () => {
    for (const t of [0, 1, 2, 6, 0xb, 0xd]) expect(objectTypeInfo(t).mustHideActor).toBe(true);
    for (const t of [3, 4, 5, 7, 0xa, 0xc, 0xe]) expect(objectTypeInfo(t).mustHideActor).toBe(false);
    expect(objectTypeInfo(0x42).behaviour).toBe('unknown');
  });
  it('ids round-trip', () => {
    expect(objectAssetId(3, 0xe)).toBe('game:australia/obj/e');
    expect(parseObjectAssetId('game:japan/obj/c')).toEqual({ course: 2, type: 0xc });
    expect(parseObjectAssetId('game:mars/obj/1')).toBeUndefined();
    expect(parseTerrainAssetId(terrainAssetId(0x12af))).toBe(0x12af);
  });
});
