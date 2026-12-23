// Synthetic tests of the faithful-view machinery (68000 interpreter, LSPC drawing, colours).
// No ROM data: programs are hand-assembled here and the "ROM" is an empty buffer.
import { Cpu68k, type Bus68k } from '../src/core/preview/cpu68k';
import { ViewMachine } from '../src/core/preview/machine';
import { defaultVZoom, mameColor, drawSprites, spritesFromVram } from '../src/core/preview/lspc';
import { createImage } from '../src/core/gfx/image';
import type { P1Image } from '../src/core/rom/p1';
import type { SpriteTiles } from '../src/core/gfx/sprite-tile';

class Ram implements Bus68k {
  m = new Uint8Array(0x20000);
  r8(a: number) { return this.m[a & 0x1ffff]!; }
  r16(a: number) { return (this.m[a & 0x1ffff]! << 8) | this.m[(a + 1) & 0x1ffff]!; }
  w8(a: number, v: number) { this.m[a & 0x1ffff] = v; }
  w16(a: number, v: number) { this.m[a & 0x1ffff] = v >> 8; this.m[(a + 1) & 0x1ffff] = v & 0xff; }
}

/** Load hand-assembled words at 0x1000, end with a STOP-like sentinel (we stop at pc END). */
function run(words: number[], setup?: (c: Cpu68k) => void): Cpu68k {
  const bus = new Ram();
  words.forEach((w, i) => bus.w16(0x1000 + i * 2, w));
  const end = 0x1000 + words.length * 2;
  const cpu = new Cpu68k(bus);
  cpu.a[7] = 0x8000; cpu.pc = 0x1000;
  setup?.(cpu);
  cpu.hook = pc => pc === end;
  cpu.run(10000);
  return cpu;
}

describe('68000 interpreter', () => {
  it('moveq / addq / subq / swap / ext', () => {
    // moveq #-3,d0 ; addq.l #5,d0 ; moveq #0x7f,d1 ; swap d1 ; moveq #-1,d2 ; ext.l would keep -1 ; move.b #0x80->d3 via moveq; ext.w d3
    const c = run([0x70fd, 0x5a80, 0x727f, 0x4841, 0x76ff, 0x0243, 0x0080, 0x4883]);
    expect(c.d[0]).toBe(2);
    expect(c.d[1]! >>> 0).toBe(0x007f0000);
    expect(c.d[3]! & 0xffff).toBe(0xff80); // andi.w #$80,d3 then ext.w
  });
  it('mulu / divu / lsl / asr / rol', () => {
    // moveq #12,d0 ; mulu.w #300,d0 ; divu.w #7,d0 ; moveq #1,d1 ; lsl.w #4,d1 ; moveq #-64,d2 ; asr.l #3,d2 ; move.w #$8001,d3 ; rol.w #1,d3
    const c = run([0x700c, 0xc0fc, 300, 0x80fc, 7, 0x7201, 0xe949, 0x74c0, 0xe682, 0x363c, 0x8001, 0xe35b]);
    expect(c.d[0]! & 0xffff).toBe(Math.floor(3600 / 7));
    expect(c.d[0]! >>> 16).toBe(3600 % 7);
    expect(c.d[1]).toBe(16);
    expect(c.d[2]).toBe(-8);
    expect(c.d[3]! & 0xffff).toBe(0x0003);
  });
  it('loops with dbra, branches on flags, calls and returns', () => {
    // moveq #0,d0 ; moveq #9,d1 ; loop: addq.w #2,d0 ; dbra d1,loop ; cmpi.w #20,d0 ; bne.s +2 ; moveq #1,d2 ; bsr.s sub ; bra.s end ; sub: moveq #7,d3 ; rts ; end:
    const c = run([0x7000, 0x7209, 0x5440, 0x51c9, 0xfffc, 0x0c40, 20, 0x6602, 0x7401, 0x6104, 0x6000, 0x0006, 0x7607, 0x4e75]);
    expect(c.d[0]).toBe(20);
    expect(c.d[2]).toBe(1);
    expect(c.d[3]).toBe(7);
    expect(c.a[7]).toBe(0x8000);
  });
  it('addressing modes, movem round trip and lea', () => {
    // lea $4000,a0 ; move.l #$11223344,(a0)+ ; move.w #$5566,(a0) ; moveq #3,d4 ; moveq #4,d5 ; movem.l d4-d5,-(a7) ; moveq #0,d4 ; moveq #0,d5 ; movem.l (a7)+,d4-d5 ; move.l -4(a0),d6 ; move.w (a0),d7
    const c = run([0x41f8, 0x4000, 0x20fc, 0x1122, 0x3344, 0x30bc, 0x5566, 0x7803, 0x7a04, 0x48e7, 0x0c00, 0x7800, 0x7a00, 0x4cdf, 0x0030, 0x2c28, 0xfffc, 0x3e10]);
    expect(c.d[4]).toBe(3); expect(c.d[5]).toBe(4);
    expect(c.d[6]! >>> 0).toBe(0x11223344);
    expect(c.d[7]! & 0xffff).toBe(0x5566);
    expect(c.a[0]).toBe(0x4004);
  });
  it('sets carry and overflow like the hardware for add/sub/cmp', () => {
    // move.w #$7fff,d0 ; addq.w #1,d0 -> V set, N set ; scs d1 ; svs d2
    const c = run([0x303c, 0x7fff, 0x5240, 0x55c1, 0x59c2]);
    expect(c.d[0]! & 0xffff).toBe(0x8000);
    expect(c.d[1]! & 0xff).toBe(0);
    expect(c.d[2]! & 0xff).toBe(0xff);
  });
});

describe('view machine bus', () => {
  it('auto-increments the VRAM address by the modulo, as the video chip does', () => {
    const m = new ViewMachine({ bytes: new Uint8Array(0x100000) } as unknown as P1Image);
    m.w16(0x3c0004, 1); m.w16(0x3c0000, 0x8200);
    m.w16(0x3c0002, 0x1234); m.w16(0x3c0002, 0x5678);
    expect(m.vram[0x8200]).toBe(0x1234);
    expect(m.vram[0x8201]).toBe(0x5678);
    m.w16(0x3c0004, 0x20); m.w16(0x3c0000, 0x0040);
    m.w16(0x3c0002, 1); m.w16(0x3c0002, 2);
    expect(m.vram[0x40]).toBe(1); expect(m.vram[0x60]).toBe(2);
    m.w16(0x400010, 0x7fff);
    expect(m.pal[8]).toBe(0x7fff);
  });
});

describe('vertical shrink line selection', () => {
  it('shows z+1 lines, nested as z grows, all lines at full size', () => {
    let prev = new Set<number>();
    for (let z = 0; z < 256; z++) {
      const cur = new Set<number>();
      for (let l = 0; l <= z; l++) cur.add(defaultVZoom(z, l));
      expect(cur.size).toBe(z + 1);
      for (const s of prev) expect(cur.has(s)).toBe(true);
      prev = cur;
      expect(defaultVZoom(z, z + 1 > 255 ? 255 : z + 1)).toBe(z === 255 ? 255 : 0xff);
    }
    for (let l = 0; l < 256; l++) expect(defaultVZoom(255, l)).toBe(l);
  });
});

describe('MAME-like colour conversion', () => {
  it('maps the extremes and keeps channels separate', () => {
    expect(mameColor(0x0000)).toEqual([0, 0, 0]);
    expect(mameColor(0x7fff)).toEqual([255, 255, 255]);
    expect(mameColor(0x0f00)[1]).toBe(0);
    expect(mameColor(0x0f00)[0]).toBeGreaterThan(100);
    expect(mameColor(0xffff)[0]).toBeLessThan(255);
  });
});

describe('LSPC sprite drawing', () => {
  it('draws one 16x16 tile where SCB3/SCB4 put it', () => {
    const tile = new Uint8Array(256).fill(3);
    const tiles = { count: 2, get: (n: number) => (n === 1 ? tile : new Uint8Array(256)) } as unknown as SpriteTiles;
    const vram = new Uint16Array(0x10000);
    const s = 5;
    vram[s * 64] = 1; vram[s * 64 + 1] = 0x0200;      // tile 1, palette 2
    vram[0x8000 + s] = 0x0fff;                          // no shrink
    vram[0x8200 + s] = ((0x200 - (16 + 40)) << 7) | 1;  // screen row 40, one tile tall
    vram[0x8400 + s] = 100 << 7;                        // x 100
    const img = createImage(320, 224, [0, 0, 0]);
    drawSprites(img, spritesFromVram(vram), tiles, (p, i) => (p === 2 && i === 3 ? [10, 20, 30] : undefined));
    const px = (x: number, y: number) => Array.from(img.data.slice((y * 320 + x) * 4, (y * 320 + x) * 4 + 3));
    expect(px(100, 40)).toEqual([10, 20, 30]);
    expect(px(115, 55)).toEqual([10, 20, 30]);
    expect(px(116, 40)).toEqual([0, 0, 0]);
    expect(px(100, 56)).toEqual([0, 0, 0]);
  });
});
