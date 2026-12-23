import { sha256Hex, validateTurfmast, TURFMAST_FILES, TURFMAST_SIZES } from '../src/core/rom/validate';
import { FreeSpaceAllocator, AllocError } from '../src/core/rom/alloc';
import { readTileRaw, writeTileRaw, tileCount, isBlankTile, readTileHalves } from '../src/core/rom/cpair';
import { RomSet } from '../src/core/rom/romset';
import { writeZip, readZipSync } from '../src/core/zip/zip';

describe('sha256 + validation', () => {
  it('hashes', async () => {
    expect(await sha256Hex(new TextEncoder().encode('abc'))).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  });
  it('reports missing, wrong size and mismatch (synthetic set)', async () => {
    const files: Record<string, Uint8Array> = {};
    for (const n of TURFMAST_FILES) files['TurfMast/' + n.toUpperCase()] = new Uint8Array(TURFMAST_SIZES[n]);
    delete files['TurfMast/200-V4.V4'];
    files['TurfMast/200-S1.S1'] = new Uint8Array(10);
    files['readme.txt'] = new Uint8Array(1);
    const r = await validateTurfmast(files);
    expect(r.ok).toBe(false);
    expect(r.modified).toBe(false);
    expect(r.missingFiles.sort()).toEqual(['200-s1.s1', '200-v4.v4']);
    expect(r.files.find((f) => f.name === '200-p1.p1')!.status).toBe('mismatch');
    expect(r.files.find((f) => f.name === '200-p1.p1')!.foundAs).toBe('TurfMast/200-P1.P1');
    expect(r.extra).toEqual(['readme.txt']);
  });
  it('flags a complete but altered set as modified', async () => {
    const files: Record<string, Uint8Array> = {};
    for (const n of TURFMAST_FILES) files[n] = new Uint8Array(TURFMAST_SIZES[n]);
    const r = await validateTurfmast(files);
    expect(r.modified).toBe(true);
    expect(r.changedFiles.length).toBe(9);
  });
});

describe('FreeSpaceAllocator', () => {
  it('allocates aligned first-fit, reserves, releases and reports', () => {
    const a = new FreeSpaceAllocator([{ start: 0x101, end: 0x110 }, { start: 0x200, end: 0x300 }, { start: 0x108, end: 0x120 }]);
    expect(a.report().total).toBe(0x1f + 0x100);
    expect(a.alloc(4, 4, 'x')).toBe(0x104);
    expect(a.alloc(0x20, 0x10, 'y')).toBe(0x200);
    a.reserve(0x280, 0x10, 'fixed');
    expect(() => a.reserve(0x285, 4)).toThrow(AllocError);
    expect(() => a.alloc(0x1000)).toThrow(AllocError);
    expect(a.tryAlloc(0x1000)).toBeUndefined();
    a.release(0x200);
    expect(a.alloc(0x20, 0x10)).toBe(0x200);
    const rep = a.report();
    expect(rep.allocations.map((x) => x.start)).toEqual([0x104, 0x200, 0x280]);
    expect(rep.used).toBe(4 + 0x20 + 0x10);
    a.addRange({ start: 0x400, end: 0x500 });
    expect(a.report().total).toBe(0x1f + 0x200);
    expect(() => a.addRange({ start: 0x280, end: 0x290 })).toThrow(AllocError);
  });
});

describe('C1/C2 pair', () => {
  it('reads and writes interleaved tile bytes', () => {
    const c1 = new Uint8Array(64 * 4), c2 = new Uint8Array(64 * 4);
    expect(tileCount(c1, c2)).toBe(4);
    expect(isBlankTile(c1, c2, 2)).toBe(true);
    const raw = new Uint8Array(128).map((_, i) => i + 1);
    writeTileRaw(c1, c2, 2, raw);
    expect(c1[128]).toBe(1); expect(c2[128]).toBe(2); expect(c1[129]).toBe(3);
    expect(readTileRaw(c1, c2, 2)).toEqual(raw);
    expect(readTileHalves(c1, c2, 2).c2[0]).toBe(2);
    expect(isBlankTile(c1, c2, 2)).toBe(false);
    expect(() => readTileRaw(c1, c2, 4)).toThrow(RangeError);
  });
});

describe('RomSet', () => {
  it('exports with only changed files replaced, keeping order and dates', async () => {
    const d = new Date(1996, 11, 24, 23, 32, 0);
    const entries = TURFMAST_FILES.map((n, i) => ({ name: n, data: new Uint8Array(TURFMAST_SIZES[n]).fill(i), date: d }));
    const rs = await RomSet.fromZip(writeZip(entries, { level: 1 }));
    expect(rs.changedFiles()).toEqual([]);
    rs.p1(); rs.c1; // touching without edits is not a change
    expect(rs.changedFiles()).toEqual([]);
    rs.p1().w16(0x1000, 0xbeef);
    rs.c2[5] = 0x55;
    expect(rs.changedFiles()).toEqual(['200-c2.c2', '200-p1.p1']);
    const out = readZipSync(rs.exportZip({ level: 1 }));
    expect(out.entries.map((e) => e.name)).toEqual([...TURFMAST_FILES]);
    const p1 = out.entries.find((e) => e.name === '200-p1.p1')!;
    // CPU 0x1000 -> file 0x101000, word swapped on disk
    expect(p1.data[0x101000]).toBe(0xef); expect(p1.data[0x101001]).toBe(0xbe);
    expect(out.entries.find((e) => e.name === '200-m1.m1')!.date.getTime()).toBe(d.getTime());
    expect(rs.original('200-c2.c2')[5]).toBe(1);
    rs.reset();
    expect(rs.changedFiles()).toEqual([]);
  });
});
