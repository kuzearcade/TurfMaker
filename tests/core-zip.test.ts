import { readZipSync, writeZip, crc32, ZipError } from '../src/core/zip/zip';

const te = new TextEncoder();
describe('zip', () => {
  it('crc32 matches the standard check value', () => {
    expect(crc32(te.encode('123456789'))).toBe(0xcbf43926);
  });
  it('round-trips entries, order and dates', () => {
    const big = new Uint8Array(100000).map((_, i) => (i * 31) & 0xff);
    const d = new Date(1996, 11, 24, 23, 32, 0);
    const z = writeZip([
      { name: 'b.txt', data: te.encode('hello'), date: d },
      { name: 'a.bin', data: big, date: d, method: 0 },
      { name: 'c/zero', data: new Uint8Array(5000) },
    ]);
    const r = readZipSync(z);
    expect(r.entries.map((e) => e.name)).toEqual(['b.txt', 'a.bin', 'c/zero']);
    expect(r.entries[1]!.data).toEqual(big);
    expect(r.entries[1]!.method).toBe(0);
    expect(r.entries[2]!.method).toBe(8);
    expect(r.entries[0]!.date.getTime()).toBe(d.getTime());
  });
  it('rejects garbage and duplicates', () => {
    expect(() => readZipSync(new Uint8Array(100))).toThrow(ZipError);
    expect(() => writeZip([{ name: 'x', data: new Uint8Array(1) }, { name: 'x', data: new Uint8Array(1) }])).toThrow(ZipError);
  });
  it('detects corruption via CRC', () => {
    const z = writeZip([{ name: 'x', data: te.encode('abcdefgh'), method: 0 }]);
    z[30 + 1 + 2] = z[30 + 1 + 2]! ^ 0xff; // flip a data byte (local header 30 + name 1)
    expect(() => readZipSync(z)).toThrow(/CRC/);
  });
});
