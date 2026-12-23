import { P1Image, cpuToFile, fileToCpu, P1_SIZE } from '../src/core/rom/p1';

describe('P1 addressing', () => {
  it('maps cpu <-> file', () => {
    expect(cpuToFile(0)).toBe(0x100000);
    expect(cpuToFile(0x200000)).toBe(0);
    expect(fileToCpu(0x100100)).toBe(0x100);
    expect(fileToCpu(0x10)).toBe(0x200010);
  });
  it('round-trips a synthetic image with word swap', () => {
    const f = new Uint8Array(P1_SIZE);
    for (let i = 0; i < f.length; i++) f[i] = (i * 7 + (i >> 9)) & 0xff;
    // on-disk word at file 0x100100 is swapped: bytes [b0,b1] -> CPU reads b1<<8|b0
    const img = P1Image.fromFile(f);
    expect(img.u16(0x100)).toBe((f[0x100101]! << 8) | f[0x100100]!);
    expect(img.u8(0x200001)).toBe(f[0]!);
    expect(img.toFile()).toEqual(f);
  });
});
