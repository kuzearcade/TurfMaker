/**
 * A minimal Neo Geo main-board model around Cpu68k: the user's P-ROM, 64 KiB work RAM, the
 * LSPC VRAM ports and palette RAM. It runs selected game routines (the behind-the-golfer view
 * builders) and captures what they write to VRAM, palette RAM and the sprite tables.
 *
 * Nothing here contains game data: the ROM image comes from the user's zip at runtime.
 */
import { Cpu68k, CpuError, type Bus68k } from './cpu68k';
import type { P1Image } from '../rom/p1';

/** Return address used to detect the end of a call. */
const SENTINEL = 0x0ffff0;

export interface MachineStubs {
  /** PCs that return immediately (like an RTS) when reached; value = optional callback */
  [pc: number]: ((m: ViewMachine) => void) | null;
}

export class ViewMachine implements Bus68k {
  readonly ram = new Uint8Array(0x10000);
  readonly vram = new Uint16Array(0x10000);
  readonly pal = new Uint16Array(0x1000);
  vramAddr = 0;
  vramMod = 1;
  lspcMode = 0;
  timer = 0;
  /** VRAM writes as (address, value), in order, since the last clear */
  vramLog: number[] = [];
  logVram = false;
  readonly cpu: Cpu68k;
  readonly stubs = new Map<number, ((m: ViewMachine) => void) | null>();
  /** spawn requests seen at the actor-spawn helper (A1 values) */
  spawned: number[] = [];

  constructor(readonly rom: P1Image) {
    this.cpu = new Cpu68k(this);
  }

  // ---- bus
  r8(a: number): number {
    if (a < 0x100000) return this.rom.bytes[a]!;
    if (a < 0x200000) return this.ram[a & 0xffff]!;
    if (a < 0x300000) return this.rom.bytes[a - 0x100000]!;
    const w = this.r16(a & ~1);
    return (a & 1) ? w & 0xff : w >> 8;
  }
  r16(a: number): number {
    if (a < 0x100000) { const b = this.rom.bytes; return (b[a]! << 8) | b[a + 1]!; }
    if (a < 0x200000) { const o = a & 0xffff; return (this.ram[o]! << 8) | this.ram[o + 1]!; }
    if (a < 0x300000) { const b = this.rom.bytes, o = a - 0x100000; return (b[o]! << 8) | b[o + 1]!; }
    if (a >= 0x3c0000 && a < 0x3e0000) {
      switch (a & 0xe) {
        case 0: case 2: return this.vram[this.vramAddr]!;
        case 4: return this.vramMod;
        case 6: return 0; // raster line / mode (NTSC, line 0)
      }
      return 0;
    }
    if (a >= 0x400000 && a < 0x402000) return this.pal[(a >> 1) & 0xfff]!;
    return 0xffff;
  }
  w8(a: number, v: number): void {
    if (a >= 0x100000 && a < 0x200000) { this.ram[a & 0xffff] = v; return; }
    if (a >= 0x3c0000) { this.w16(a & ~1, (v << 8) | v); }
  }
  w16(a: number, v: number): void {
    if (a >= 0x100000 && a < 0x200000) { const o = a & 0xffff; this.ram[o] = v >> 8; this.ram[o + 1] = v & 0xff; return; }
    if (a >= 0x3c0000 && a < 0x3e0000) {
      switch (a & 0xe) {
        case 0: this.vramAddr = v; return;
        case 2:
          this.vram[this.vramAddr] = v;
          if (this.logVram) this.vramLog.push(this.vramAddr, v);
          this.vramAddr = (this.vramAddr & 0x8000) | ((this.vramAddr + this.vramMod) & 0x7fff);
          return;
        case 4: this.vramMod = v; return;
        case 6: this.lspcMode = v; return;
        case 8: this.timer = (this.timer & 0xffff) | (v << 16); return;
        case 0xa: this.timer = (this.timer & 0xffff0000) | v; return;
      }
      return;
    }
    if (a >= 0x400000 && a < 0x402000) { this.pal[(a >> 1) & 0xfff] = v; return; }
  }

  // ---- RAM helpers (CPU addresses 0x10xxxx)
  rw(a: number): number { return this.r16(a); }
  rl(a: number): number { return ((this.r16(a) << 16) | this.r16(a + 2)) >>> 0; }
  ww(a: number, v: number): void { this.w16(a, v & 0xffff); }
  wl(a: number, v: number): void { this.w16(a, (v >>> 16) & 0xffff); this.w16(a + 2, v & 0xffff); }
  wb(a: number, v: number): void { this.w8(a, v & 0xff); }

  /** Run the routine at pc until it returns. Registers not given keep their values. */
  call(pc: number, regs: { d?: number[]; a?: number[] } = {}, budget = 20_000_000): void {
    const cpu = this.cpu;
    regs.d?.forEach((v, i) => { cpu.d[i] = v; });
    regs.a?.forEach((v, i) => { if (i < 7) cpu.a[i] = v; });
    if (!cpu.a[7] || cpu.a[7] < 0x100000) cpu.a[7] = 0x10f300;
    cpu.push32(SENTINEL);
    cpu.pc = pc;
    const stubs = this.stubs;
    cpu.hook = (p) => {
      if (p === SENTINEL) return true;
      if (p >= 0xc00000) { cpu.pc = cpu.pop32(); return false; } // BIOS call: ignore
      const s = stubs.get(p);
      if (s !== undefined) { if (s) s(this); cpu.pc = cpu.pop32(); }
      return false;
    };
    cpu.onTrap = (n) => { throw new CpuError('game assertion (trap #' + n + ')', cpu.pc); };
    let left = budget;
    while (true) {
      const ran = cpu.run(left);
      left -= ran;
      if (cpu.pc === SENTINEL) return;
    }
  }
}
