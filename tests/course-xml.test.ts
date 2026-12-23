import { emptyCourse } from '../src/core/model/course';
import { courseToXml, courseFromXml, CourseXmlError } from '../src/core/xml/course-xml';
import { encodeTerrain, decodeTerrain } from '../src/core/xml/terrain-text';

function sample() {
  const c = emptyCourse('2026-12-23T00:00:00.000Z');
  c.meta.name = 'Pine & <Dunes> "Links"'; c.meta.description = 'line1\nline2'; c.meta.preferredSlot = 2;
  const h = c.holes[0]!;
  for (let i = 0; i < h.terrain.length; i++) h.terrain[i] = (i % 97 < 50) ? 0x123 : 0xabcd;
  h.objects.push({ asset: 'game:usa/tree/3', type: 4, flags: 1, x: 100, y: 2000 }, { asset: 'user:abc', flags: 0, x: -5, y: 7 });
  h.pins.push({ x: 10, y: 20 }); h.mounds.push({ x: 1, y: 2 }); h.extra = { future: 'x' };
  c.artwork.overrides['selectCard'] = 'user:card1';
  c.assetHashes['user:abc'] = 'a'.repeat(64);
  return c;
}

describe('course XML', () => {
  it('round-trips deterministically', () => {
    const x1 = courseToXml(sample());
    const c2 = courseFromXml(x1);
    expect(courseToXml(c2)).toBe(x1);
    expect(c2.meta.name).toBe('Pine & <Dunes> "Links"');
    expect(c2.meta.description).toBe('line1\nline2');
    expect(c2.holes[0]!.objects[1]!.type).toBeUndefined();
    expect(Array.from(c2.holes[0]!.terrain)).toEqual(Array.from(sample().holes[0]!.terrain));
  });
  it('rejects DOCTYPE / entities', () => {
    const x = courseToXml(sample()).replace('<course', '<!DOCTYPE x [<!ENTITY e "boom">]><course');
    expect(() => courseFromXml(x)).toThrow(CourseXmlError);
  });
  it('rejects bad terrain length and wrong hole count', () => {
    const x = courseToXml(sample());
    expect(() => courseFromXml(x.replace(/<terrain encoding="rle-hex">[^<]*/, '<terrain encoding="rle-hex">0*5'))).toThrow(/shorter/);
    expect(() => courseFromXml(x.replace(/    <hole number="18"[\s\S]*?<\/hole>\n/, ''))).toThrow(/18 holes/);
  });
  it('rejects newer format versions', () => {
    expect(() => courseFromXml(courseToXml(sample()).replace('formatVersion="1"', 'formatVersion="9"'))).toThrow(/newer/);
  });
  it('terrain text codec', () => {
    const t = new Uint16Array([1, 1, 1, 2, 0xffff, 0xffff]);
    expect(encodeTerrain(t)).toBe('1*3 2 ffff*2');
    expect(Array.from(decodeTerrain('1*3 2 ffff*2', 6))).toEqual(Array.from(t));
    expect(() => decodeTerrain('1*7', 6)).toThrow();
  });
});
