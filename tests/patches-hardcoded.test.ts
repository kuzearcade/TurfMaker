import { P1Image, P1_SIZE } from '../src/core/rom/p1';
import { Asm, D, A, abs, disp, idx, imm } from '../src/core/patches/asm';
import { canopy, hardcoded as hc } from '../src/core/patches';
import { addCanopySites, addHoleFlagSites } from './patches-synth';

const hex = (b: Uint8Array) => Array.from(b, x => x.toString(16).padStart(2, '0')).join('');

describe('68000 assembler', () => {
  it('encodes the forms the patches use', () => {
    const a = new Asm(0x1000);
    a.lslw(6, 0).lslw(8, 0).move('w', abs(0x10d4b8), D(0)).move('b', D(0), disp(10, 1)).lea(abs(0x10ece8), 0)
      .btsti(1, idx(0, 0, 1)).movemWToAbs(0x60, 0x3c0000).push(1 << 1).pop(1 << 1).mulu(D(3), 0).divu(D(2), 0)
      .sub('w', D(1), 3).addi('w', 0x8201, D(5)).move('l', disp(0x40, 6), A(0)).cmpi('w', 3, abs(0x1000d4)).moveq(-1, 2).move('w', imm(0x2f00), D(4));
    expect(hex(a.assemble().bytes)).toBe([
      'ed48', 'e148', '30390010d4b8', '1340000a', '41f90010ece8', '083000011000', '48b90060003c0000', '48e74000', '4cdf0002',
      'c0c3', '80c2', '9641', '06458201', '206e0040', '0c790003001000d4', '74ff', '383c2f00'].join(''));
  });
  it('resolves forward and backward branches', () => {
    const a = new Asm(0x2000);
    a.label('top').nop().bcc('ne', 'end').dbra(1, 'top').label('end').rts();
    expect(hex(a.assemble().bytes)).toBe('4e71' + '66000006' + '51c9fff8' + '4e75');
  });
});

describe('canopy patch', () => {
  it('builds data, routines and four site calls', () => {
    const c = canopy.buildCanopyHook(0xcb000);
    expect(c.sites.map(s => s.addr)).toEqual([0x584de, 0x2f1c, 0x3154, 0x80aaa]);
    expect(c.sites.slice(0, 3).every(s => s.bytes[1] === 0xb9)).toBe(true);
    expect(c.sites[3]!.bytes[1]).toBe(0xf9);   // jmp: the task ends in the routine
    for (const n of ['build', 'arm', 'insert', 'refresh']) expect(c.labels.get(n)).toBeGreaterThan(0xcb000);
    expect(c.bytes.length).toBe(canopy.canopyCodeSize());
    // type table: {type, bank, panel}
    const p = P1Image.fromFile(new Uint8Array(P1_SIZE)); p.write(0xcb000, c.bytes);
    expect([p.u16(0xcb000), p.u16(0xcb002), p.u32(0xcb004)]).toEqual([4, 0x30, 0x8ac30]);
    expect([p.u16(0xcb018), p.u16(0xcb01a)]).toEqual([0x2f, 0x30]);
    expect(p.u16(0xcb018 + 18)).toBe(0x3b);
  });
  it('checks the sites', () => {
    const p = P1Image.fromFile(new Uint8Array(P1_SIZE));
    expect(() => canopy.checkCanopySites(p)).toThrow();
    addCanopySites(p);
    expect(() => canopy.checkCanopySites(p)).not.toThrow();
  });
  it('keeps its state inside the free RAM gap', () => {
    expect(canopy.CANOPY_STATE + canopy.CANOPY_STATE_SIZE).toBeLessThanOrEqual(0x100100);
  });
});

describe('hole flags patch', () => {
  const synth = () => { const p = P1Image.fromFile(new Uint8Array(P1_SIZE)); addHoleFlagSites(p, [0x0004, 0x0312], [0x000c, 0x0303]); return p; };
  it('reads the original flags from the key list and the compares', () => {
    const f = hc.originalHoleFlags(synth());
    expect(f[hc.flagIndex(0, 4)]).toBe(hc.HOLE_FLAG_WIND_ALT);
    expect(f[hc.flagIndex(3, 18)]).toBe(hc.HOLE_FLAG_WIND_ALT);
    expect(f[hc.flagIndex(0, 12)]).toBe(hc.HOLE_FLAG_DISTANCE);
    expect(f[hc.flagIndex(3, 3)]).toBe(hc.HOLE_FLAG_DISTANCE);
    expect(f.filter(x => x).length).toBe(4);
    expect(() => hc.checkHoleFlagSites(synth())).not.toThrow();
  });
  it('builds the table and the two site rewrites', () => {
    const t = new Uint8Array(128); t[33] = 3;
    const c = hc.buildHoleFlagsCode(0xcb000, t);
    expect(c.bytes[33]).toBe(3);
    const [w, d] = c.sites;
    expect(w!.addr).toBe(0x555ea); expect(hex(w!.bytes).slice(0, 4)).toBe('4eb9');
    expect(hex(w!.bytes).slice(12)).toBe('6400002a6010'); // bcc.w 0x5561c / bra.s 0x55606
    expect(d!.addr).toBe(0x61c08); expect(hex(d!.bytes).slice(0, 4)).toBe('4ef9');
  });
  it('wind rule matches map height', () => {
    expect(hc.windAltForHeight(159)).toBe(false);
    expect(hc.windAltForHeight(160)).toBe(true);
  });
});

describe('intro voices and hole-picture offsets', () => {
  it('silent hook skips a zero sound word', () => {
    const c = hc.buildSilentVoiceHook(0xcb100);
    expect(hex(c.bytes)).toBe('4a40' + '6706' + '4ef9000804de' + '4e75');
    expect(c.sites.map(s => s.addr)).toEqual(hc.INTRO_PLAY_SITES);
  });
  it('reads and rewrites dx records in place', () => {
    const p = P1Image.fromFile(new Uint8Array(P1_SIZE));
    p.w16(hc.HOLE_PICTURE_DX, 0x0001); p.w16(hc.HOLE_PICTURE_DX + 2, 0xfffd); p.w16(hc.HOLE_PICTURE_DX + 4, 0xffff);
    expect(hc.readHolePictureDx(p, 0, 1)).toBe(-3);
    hc.writeHolePictureDx(p, 0, 1, 4);
    expect(hc.readHolePictureDx(p, 0, 1)).toBe(4);
    expect(hc.readHolePictureDx(p, 1, 1)).toBe(0);
    expect(() => hc.writeHolePictureDx(p, 1, 1, 0)).toThrow();
  });
});
