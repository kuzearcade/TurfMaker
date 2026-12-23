/**
 * A compact 68000 interpreter (our own code, written from the 68000 programmer's reference).
 *
 * The preview uses it to run the game's own view-building routines from the user's P-ROM at
 * runtime, so the behind-the-golfer ground is built exactly as the game builds it. No game code
 * or data is part of this file; the bus supplies the user's ROM bytes.
 */

export interface Bus68k {
  r8(a: number): number;
  r16(a: number): number;
  w8(a: number, v: number): void;
  w16(a: number, v: number): void;
}

export class CpuError extends Error {
  constructor(msg: string, readonly pc: number) { super(msg + ' at 0x' + pc.toString(16)); }
}

const MASK = [0, 0xff, 0xffff, 0, 0xffffffff];
const MSB = [0, 0x80, 0x8000, 0, 0x80000000];

function sx8(v: number): number { return (v << 24) >> 24; }
function sx16(v: number): number { return (v << 16) >> 16; }

export class Cpu68k {
  readonly d = new Int32Array(8);
  readonly a = new Int32Array(8);
  pc = 0;
  x = false; n = false; z = false; v = false; c = false;
  sbit = true; ipl = 7; trace = false;
  /** instructions executed */
  count = 0;
  /** called before each instruction; return true to stop (e.g. a breakpoint) */
  hook?: (pc: number) => boolean;
  /** called for TRAP #n; default throws */
  onTrap?: (n: number) => void;

  // effective-address location (avoids allocations)
  private lk = 0; private lv = 0;

  constructor(readonly bus: Bus68k) {}

  get sr(): number {
    return (this.trace ? 0x8000 : 0) | (this.sbit ? 0x2000 : 0) | ((this.ipl & 7) << 8) | this.ccr;
  }
  set sr(v: number) { this.trace = (v & 0x8000) !== 0; this.sbit = (v & 0x2000) !== 0; this.ipl = (v >> 8) & 7; this.ccr = v; }
  get ccr(): number { return (this.x ? 16 : 0) | (this.n ? 8 : 0) | (this.z ? 4 : 0) | (this.v ? 2 : 0) | (this.c ? 1 : 0); }
  set ccr(v: number) { this.x = (v & 16) !== 0; this.n = (v & 8) !== 0; this.z = (v & 4) !== 0; this.v = (v & 2) !== 0; this.c = (v & 1) !== 0; }

  // ---- memory helpers
  r8(a: number): number { return this.bus.r8(a & 0xffffff) & 0xff; }
  r16(a: number): number { return this.bus.r16(a & 0xfffffe) & 0xffff; }
  r32(a: number): number { return ((this.r16(a) << 16) | this.r16(a + 2)) >>> 0; }
  w8(a: number, v: number): void { this.bus.w8(a & 0xffffff, v & 0xff); }
  w16(a: number, v: number): void { this.bus.w16(a & 0xfffffe, v & 0xffff); }
  w32(a: number, v: number): void { this.w16(a, v >>> 16); this.w16(a + 2, v); }
  rd(a: number, sz: number): number { return sz === 1 ? this.r8(a) : sz === 2 ? this.r16(a) : this.r32(a); }
  wr(a: number, sz: number, v: number): void { if (sz === 1) this.w8(a, v); else if (sz === 2) this.w16(a, v); else this.w32(a, v); }
  f16(): number { const v = this.r16(this.pc); this.pc = (this.pc + 2) >>> 0; return v; }
  f32(): number { const v = this.r32(this.pc); this.pc = (this.pc + 4) >>> 0; return v; }
  push32(v: number): void { this.a[7] = this.a[7]! - 4; this.w32(this.a[7]!, v); }
  pop32(): number { const v = this.r32(this.a[7]!); this.a[7] = this.a[7]! + 4; return v; }
  push16(v: number): void { this.a[7] = this.a[7]! - 2; this.w16(this.a[7]!, v); }
  pop16(): number { const v = this.r16(this.a[7]!); this.a[7] = this.a[7]! + 2; return v; }

  // ---- effective addresses
  private index(base: number): number {
    const ext = this.f16();
    const r = (ext >> 12) & 7;
    let xv = (ext & 0x8000) ? this.a[r]! : this.d[r]!;
    if (!(ext & 0x800)) xv = sx16(xv & 0xffff);
    return (base + sx8(ext & 0xff) + xv) | 0;
  }
  /** address of a memory EA (modes 2-7 except immediate) */
  eaAddr(mode: number, reg: number, sz: number): number {
    switch (mode) {
      case 2: return this.a[reg]!;
      case 3: { const ad = this.a[reg]!; this.a[reg] = ad + (sz === 1 && reg === 7 ? 2 : sz); return ad; }
      case 4: { this.a[reg] = this.a[reg]! - (sz === 1 && reg === 7 ? 2 : sz); return this.a[reg]!; }
      case 5: { const ad = this.a[reg]!; return (ad + sx16(this.f16())) | 0; }
      case 6: return this.index(this.a[reg]!);
      case 7:
        switch (reg) {
          case 0: return sx16(this.f16());
          case 1: return this.f32() | 0;
          case 2: { const base = this.pc; return (base + sx16(this.f16())) | 0; }
          case 3: { const base = this.pc; return this.index(base); }
        }
    }
    throw new CpuError('bad EA ' + mode + '/' + reg, this.pc);
  }
  /** resolve an EA into (lk, lv): 0 Dn, 1 An, 2 memory, 3 immediate value */
  resolve(mode: number, reg: number, sz: number): void {
    if (mode === 0) { this.lk = 0; this.lv = reg; return; }
    if (mode === 1) { this.lk = 1; this.lv = reg; return; }
    if (mode === 7 && reg === 4) {
      this.lk = 3;
      this.lv = sz === 1 ? this.f16() & 0xff : sz === 2 ? this.f16() : this.f32();
      return;
    }
    this.lk = 2; this.lv = this.eaAddr(mode, reg, sz);
  }
  readLoc(sz: number): number {
    switch (this.lk) {
      case 0: return (this.d[this.lv]! & MASK[sz]!) >>> 0;
      case 1: return (this.a[this.lv]! & MASK[sz]!) >>> 0;
      case 2: return this.rd(this.lv, sz);
      default: return this.lv >>> 0;
    }
  }
  writeLoc(sz: number, v: number): void {
    switch (this.lk) {
      case 0: {
        const r = this.lv;
        if (sz === 4) this.d[r] = v; else if (sz === 2) this.d[r] = (this.d[r]! & ~0xffff) | (v & 0xffff); else this.d[r] = (this.d[r]! & ~0xff) | (v & 0xff);
        return;
      }
      case 1: this.a[this.lv] = sz === 2 ? sx16(v & 0xffff) : v; return;
      case 2: this.wr(this.lv, sz, v); return;
    }
    throw new CpuError('write to immediate', this.pc);
  }
  readEA(mode: number, reg: number, sz: number): number { this.resolve(mode, reg, sz); return this.readLoc(sz); }

  // ---- flags
  private nz(v: number, sz: number): void { const m = MASK[sz]!; v = (v & m) >>> 0; this.n = (v & MSB[sz]!) !== 0; this.z = v === 0; }
  private logic(v: number, sz: number): void { this.nz(v, sz); this.v = false; this.c = false; }
  private add(d: number, s: number, sz: number, x: number): number {
    const m = MASK[sz]!; d = (d & m) >>> 0; s = (s & m) >>> 0;
    const full = d + s + x;
    const r = sz === 4 ? full >>> 0 : full & m;
    const msb = MSB[sz]!;
    this.c = full > m; this.x = this.c;
    this.v = ((~(d ^ s) & (r ^ d)) & msb) !== 0;
    this.n = (r & msb) !== 0;
    return r;
  }
  private sub(d: number, s: number, sz: number, x: number): number {
    const m = MASK[sz]!; d = (d & m) >>> 0; s = (s & m) >>> 0;
    const full = d - s - x;
    const r = sz === 4 ? full >>> 0 : (full & m) >>> 0;
    const msb = MSB[sz]!;
    this.c = full < 0; this.x = this.c;
    this.v = (((d ^ s) & (r ^ d)) & msb) !== 0;
    this.n = (r & msb) !== 0;
    return r;
  }
  private cmp(d: number, s: number, sz: number): void {
    const x = this.x; const r = this.sub(d, s, sz, 0); this.z = r === 0; this.x = x;
  }
  cond(cc: number): boolean {
    switch (cc) {
      case 0: return true; case 1: return false;
      case 2: return !this.c && !this.z; case 3: return this.c || this.z;
      case 4: return !this.c; case 5: return this.c;
      case 6: return !this.z; case 7: return this.z;
      case 8: return !this.v; case 9: return this.v;
      case 10: return !this.n; case 11: return this.n;
      case 12: return this.n === this.v; case 13: return this.n !== this.v;
      case 14: return !this.z && this.n === this.v; default: return this.z || this.n !== this.v;
    }
  }
  private setReg(r: number, sz: number, v: number): void {
    if (sz === 4) this.d[r] = v; else if (sz === 2) this.d[r] = (this.d[r]! & ~0xffff) | (v & 0xffff); else this.d[r] = (this.d[r]! & ~0xff) | (v & 0xff);
  }

  /** run until hook returns true or max instructions */
  run(max = 50_000_000): number {
    let k = 0;
    while (k < max) {
      if (this.hook && this.hook(this.pc)) return k;
      this.step(); k++;
    }
    throw new CpuError('instruction budget exceeded', this.pc);
  }

  step(): void {
    const pc0 = this.pc;
    const op = this.f16();
    this.count++;
    const mode = (op >> 3) & 7, reg = op & 7;
    switch (op >> 12) {
      case 0x0: return this.g0(op, mode, reg, pc0);
      case 0x1: case 0x2: case 0x3: {
        const sz = (op >> 12) === 1 ? 1 : (op >> 12) === 3 ? 2 : 4;
        const s = this.readEA(mode, reg, sz);
        const dm = (op >> 6) & 7, dr = (op >> 9) & 7;
        if (dm === 1) { this.a[dr] = sz === 2 ? sx16(s) : s; return; }
        this.resolve(dm, dr, sz); this.writeLoc(sz, s); this.logic(s, sz); return;
      }
      case 0x4: return this.g4(op, mode, reg, pc0);
      case 0x5: {
        const szc = (op >> 6) & 3;
        if (szc === 3) {
          const cc = (op >> 8) & 15;
          if (mode === 1) { // DBcc
            const disp = sx16(this.f16());
            if (!this.cond(cc)) {
              const cnt = ((this.d[reg]! & 0xffff) - 1) & 0xffff;
              this.d[reg] = (this.d[reg]! & ~0xffff) | cnt;
              if (cnt !== 0xffff) this.pc = (pc0 + 2 + disp) >>> 0;
            }
            return;
          }
          this.resolve(mode, reg, 1); this.writeLoc(1, this.cond(cc) ? 0xff : 0); return; // Scc
        }
        const sz = [1, 2, 4][szc]!;
        let q = (op >> 9) & 7; if (q === 0) q = 8;
        if (mode === 1) { this.a[reg] = (op & 0x100) ? this.a[reg]! - q : this.a[reg]! + q; return; }
        this.resolve(mode, reg, sz);
        const dv = this.readLoc(sz);
        const r = (op & 0x100) ? this.sub(dv, q, sz, 0) : this.add(dv, q, sz, 0);
        this.z = r === 0; this.writeLoc(sz, r); return;
      }
      case 0x6: {
        const cc = (op >> 8) & 15;
        let disp = sx8(op & 0xff);
        if ((op & 0xff) === 0) disp = sx16(this.f16());
        const target = (pc0 + 2 + disp) >>> 0;
        if (cc === 1) { this.push32(this.pc); this.pc = target; return; } // BSR
        if (this.cond(cc)) this.pc = target;
        return;
      }
      case 0x7: { const v = sx8(op & 0xff); this.d[(op >> 9) & 7] = v; this.logic(v, 4); return; }
      case 0x8: case 0xc: return this.g8c(op, mode, reg, pc0);
      case 0x9: case 0xd: return this.g9d(op, mode, reg);
      case 0xb: return this.gb(op, mode, reg);
      case 0xe: return this.ge(op, mode, reg);
    }
    throw new CpuError('illegal opcode 0x' + op.toString(16), pc0);
  }

  private g0(op: number, mode: number, reg: number, pc0: number): void {
    if (op & 0x100 || (op & 0xf00) === 0x800) { // bit ops
      if ((op & 0x138) === 0x108) throw new CpuError('MOVEP unsupported', pc0);
      const bit = (op & 0x100) ? this.d[(op >> 9) & 7]! : this.f16() & 0xff;
      const kind = (op >> 6) & 3;
      if (mode === 0) {
        const b = bit & 31; const v = this.d[reg]!;
        this.z = ((v >>> b) & 1) === 0;
        if (kind === 1) this.d[reg] = v ^ (1 << b); else if (kind === 2) this.d[reg] = v & ~(1 << b); else if (kind === 3) this.d[reg] = v | (1 << b);
        return;
      }
      const b = bit & 7;
      this.resolve(mode, reg, 1); const v = this.readLoc(1);
      this.z = ((v >> b) & 1) === 0;
      if (kind === 1) this.writeLoc(1, v ^ (1 << b)); else if (kind === 2) this.writeLoc(1, v & ~(1 << b)); else if (kind === 3) this.writeLoc(1, v | (1 << b));
      return;
    }
    const kind = (op >> 9) & 7; const szc = (op >> 6) & 3;
    if (szc === 3) throw new CpuError('illegal 0x' + op.toString(16), pc0);
    const sz = [1, 2, 4][szc]!;
    // to CCR / SR
    if (mode === 7 && reg === 4 && (kind === 0 || kind === 1 || kind === 5)) {
      const imm = this.f16();
      if (sz === 1) { const c = this.ccr; this.ccr = kind === 0 ? c | imm : kind === 1 ? c & imm : c ^ imm; }
      else { const s = this.sr; this.sr = kind === 0 ? s | imm : kind === 1 ? s & imm : s ^ imm; }
      return;
    }
    const imm = sz === 4 ? this.f32() : sz === 2 ? this.f16() : this.f16() & 0xff;
    this.resolve(mode, reg, sz);
    const dv = this.readLoc(sz);
    let r: number;
    switch (kind) {
      case 0: r = (dv | imm) >>> 0; this.logic(r, sz); break;
      case 1: r = (dv & imm) >>> 0; this.logic(r, sz); break;
      case 2: r = this.sub(dv, imm, sz, 0); this.z = r === 0; break;
      case 3: r = this.add(dv, imm, sz, 0); this.z = r === 0; break;
      case 5: r = (dv ^ imm) >>> 0; this.logic(r, sz); break;
      case 6: this.cmp(dv, imm, sz); return;
      default: throw new CpuError('illegal 0x' + op.toString(16), pc0);
    }
    this.writeLoc(sz, r);
  }

  private g4(op: number, mode: number, reg: number, pc0: number): void {
    if ((op & 0x1c0) === 0x1c0) { // LEA
      this.a[(op >> 9) & 7] = this.eaAddr(mode, reg, 4); return;
    }
    if ((op & 0x1c0) === 0x180) { // CHK.W
      const bound = sx16(this.readEA(mode, reg, 2)); const v = sx16(this.d[(op >> 9) & 7]! & 0xffff);
      if (v < 0 || v > bound) throw new CpuError('CHK exception', pc0);
      return;
    }
    switch (op) {
      case 0x4e71: return; // NOP
      case 0x4e75: this.pc = this.pop32(); return; // RTS
      case 0x4e73: { this.sr = this.pop16(); this.pc = this.pop32(); return; } // RTE
      case 0x4e77: { this.ccr = this.pop16(); this.pc = this.pop32(); return; } // RTR
      case 0x4e76: if (this.v) throw new CpuError('TRAPV', pc0); return;
      case 0x4e70: return; // RESET
      case 0x4e72: this.f16(); return; // STOP (ignored)
    }
    const hi = op & 0xffc0;
    if ((op & 0xfff0) === 0x4e40) { const n = op & 15; if (this.onTrap) { this.onTrap(n); return; } throw new CpuError('TRAP #' + n, pc0); }
    if ((op & 0xfff8) === 0x4e50) { // LINK
      const disp = sx16(this.f16()); this.push32(this.a[reg]!); this.a[reg] = this.a[7]!; this.a[7] = this.a[7]! + disp; return;
    }
    if ((op & 0xfff8) === 0x4e58) { this.a[7] = this.a[reg]!; this.a[reg] = this.pop32() | 0; return; } // UNLK
    if ((op & 0xfff0) === 0x4e60) return; // MOVE USP (ignored)
    if (hi === 0x4e80) { const t = this.eaAddr(mode, reg, 4); this.push32(this.pc); this.pc = t >>> 0; return; } // JSR
    if (hi === 0x4ec0) { this.pc = this.eaAddr(mode, reg, 4) >>> 0; return; } // JMP
    if (hi === 0x4840) {
      if (mode === 0) { const v = this.d[reg]! >>> 0; const r = ((v >>> 16) | (v << 16)) >>> 0; this.d[reg] = r; this.logic(r, 4); return; } // SWAP
      this.push32(this.eaAddr(mode, reg, 4)); return; // PEA
    }
    if ((op & 0xfeb8) === 0x4880) { // EXT
      if (op & 0x40) { const r = sx16(this.d[reg]! & 0xffff); this.d[reg] = r; this.logic(r, 4); }
      else { const r = sx8(this.d[reg]! & 0xff) & 0xffff; this.setReg(reg, 2, r); this.logic(r, 2); }
      return;
    }
    if ((op & 0xfb80) === 0x4880) { // MOVEM
      const mask = this.f16(); const sz = (op & 0x40) ? 4 : 2;
      if (op & 0x400) { // mem -> regs
        let ad = mode === 3 ? this.a[reg]! : this.eaAddr(mode, reg, sz);
        for (let i = 0; i < 16; i++) if (mask & (1 << i)) {
          const v = sz === 4 ? this.r32(ad) | 0 : sx16(this.r16(ad));
          if (i < 8) this.d[i] = v; else this.a[i - 8] = v;
          ad += sz;
        }
        if (mode === 3) this.a[reg] = ad;
        return;
      }
      if (mode === 4) { // predecrement: mask bit 0 = A7
        let ad = this.a[reg]!;
        for (let i = 0; i < 16; i++) if (mask & (1 << i)) {
          const r = 15 - i; ad -= sz;
          const v = r < 8 ? this.d[r]! : this.a[r - 8]!;
          this.wr(ad, sz, v);
        }
        this.a[reg] = ad; return;
      }
      let ad = this.eaAddr(mode, reg, sz);
      for (let i = 0; i < 16; i++) if (mask & (1 << i)) { this.wr(ad, sz, i < 8 ? this.d[i]! : this.a[i - 8]!); ad += sz; }
      return;
    }
    if (hi === 0x40c0) { this.resolve(mode, reg, 2); this.writeLoc(2, this.sr); return; } // MOVE from SR
    if (hi === 0x44c0) { this.ccr = this.readEA(mode, reg, 2); return; } // MOVE to CCR
    if (hi === 0x46c0) { this.sr = this.readEA(mode, reg, 2); return; } // MOVE to SR
    if (hi === 0x4ac0) { // TAS
      this.resolve(mode, reg, 1); const v = this.readLoc(1); this.logic(v, 1); this.writeLoc(1, v | 0x80); return;
    }
    const szc = (op >> 6) & 3; const sz = [1, 2, 4][szc]!;
    switch (op & 0xff00) {
      case 0x4000: { this.resolve(mode, reg, sz); const v = this.readLoc(sz); const z = this.z; const r = this.sub(0, v, sz, this.x ? 1 : 0); this.z = z && r === 0; this.writeLoc(sz, r); return; } // NEGX
      case 0x4200: { this.resolve(mode, reg, sz); this.writeLoc(sz, 0); this.n = false; this.z = true; this.v = false; this.c = false; return; } // CLR
      case 0x4400: { this.resolve(mode, reg, sz); const v = this.readLoc(sz); const r = this.sub(0, v, sz, 0); this.z = r === 0; this.writeLoc(sz, r); return; } // NEG
      case 0x4600: { this.resolve(mode, reg, sz); const r = (~this.readLoc(sz) & MASK[sz]!) >>> 0; this.logic(r, sz); this.writeLoc(sz, r); return; } // NOT
      case 0x4a00: { const v = this.readEA(mode, reg, sz); this.logic(v, sz); return; } // TST
    }
    throw new CpuError('unimplemented 0x' + op.toString(16), pc0);
  }

  private g8c(op: number, mode: number, reg: number, pc0: number): void {
    const dr = (op >> 9) & 7; const isAnd = (op >> 12) === 0xc;
    const opm = (op >> 6) & 7;
    if (opm === 3 || opm === 7) { // DIVU/DIVS or MULU/MULS
      const s = this.readEA(mode, reg, 2);
      if (isAnd) {
        let r: number;
        if (opm === 3) r = Math.imul(s & 0xffff, this.d[dr]! & 0xffff) >>> 0;
        else r = Math.imul(sx16(s), sx16(this.d[dr]! & 0xffff));
        this.d[dr] = r; this.logic(r, 4); return;
      }
      if ((s & 0xffff) === 0) throw new CpuError('divide by zero', pc0);
      if (opm === 3) {
        const dv = this.d[dr]! >>> 0; const q = Math.floor(dv / (s & 0xffff)); const rem = dv % (s & 0xffff);
        if (q > 0xffff) { this.v = true; this.c = false; return; }
        this.d[dr] = ((rem << 16) | q) | 0; this.n = (q & 0x8000) !== 0; this.z = q === 0; this.v = false; this.c = false; return;
      }
      const dv = this.d[dr]!; const dvs = sx16(s); const q = Math.trunc(dv / dvs); const rem = dv - q * dvs;
      if (q > 32767 || q < -32768) { this.v = true; this.c = false; return; }
      this.d[dr] = (((rem & 0xffff) << 16) | (q & 0xffff)) | 0; this.n = q < 0; this.z = q === 0; this.v = false; this.c = false; return;
    }
    if ((op & 0x1f0) === 0x100) { // SBCD / ABCD
      throw new CpuError('BCD unsupported', pc0);
    }
    if (isAnd && (op & 0x130) === 0x100) { // EXG
      const ry = op & 7;
      if ((op & 0xf8) === 0x40) { const t = this.d[dr]!; this.d[dr] = this.d[ry]!; this.d[ry] = t; return; }
      if ((op & 0xf8) === 0x48) { const t = this.a[dr]!; this.a[dr] = this.a[ry]!; this.a[ry] = t; return; }
      if ((op & 0xf8) === 0x88) { const t = this.d[dr]!; this.d[dr] = this.a[ry]!; this.a[ry] = t; return; }
    }
    const sz = [1, 2, 4][opm & 3]!;
    if (opm < 4) { const s = this.readEA(mode, reg, sz); const r = isAnd ? (this.d[dr]! & s) >>> 0 : (this.d[dr]! | s) >>> 0; this.setReg(dr, sz, r); this.logic(r, sz); return; }
    this.resolve(mode, reg, sz); const v = this.readLoc(sz); const r = isAnd ? (v & this.d[dr]!) >>> 0 : (v | this.d[dr]!) >>> 0; this.logic(r, sz); this.writeLoc(sz, r);
  }

  private g9d(op: number, mode: number, reg: number): void {
    const dr = (op >> 9) & 7; const isAdd = (op >> 12) === 0xd; const opm = (op >> 6) & 7;
    if (opm === 3 || opm === 7) { // ADDA/SUBA
      const sz = opm === 3 ? 2 : 4; let s = this.readEA(mode, reg, sz); if (sz === 2) s = sx16(s);
      this.a[dr] = isAdd ? this.a[dr]! + s : this.a[dr]! - s; return;
    }
    const sz = [1, 2, 4][opm & 3]!;
    if (opm >= 4 && (mode === 0 || mode === 1)) { // ADDX/SUBX
      if (mode === 1) throw new CpuError('ADDX/SUBX memory unsupported', this.pc);
      const z = this.z;
      const r = isAdd ? this.add(this.d[dr]!, this.d[reg]!, sz, this.x ? 1 : 0) : this.sub(this.d[dr]!, this.d[reg]!, sz, this.x ? 1 : 0);
      this.z = z && (r & MASK[sz]!) === 0; this.setReg(dr, sz, r); return;
    }
    if (opm < 4) { const s = this.readEA(mode, reg, sz); const r = isAdd ? this.add(this.d[dr]!, s, sz, 0) : this.sub(this.d[dr]!, s, sz, 0); this.z = r === 0; this.setReg(dr, sz, r); return; }
    this.resolve(mode, reg, sz); const v = this.readLoc(sz);
    const r = isAdd ? this.add(v, this.d[dr]!, sz, 0) : this.sub(v, this.d[dr]!, sz, 0); this.z = r === 0; this.writeLoc(sz, r);
  }

  private gb(op: number, mode: number, reg: number): void {
    const dr = (op >> 9) & 7; const opm = (op >> 6) & 7;
    if (opm === 3 || opm === 7) { const sz = opm === 3 ? 2 : 4; let s = this.readEA(mode, reg, sz); if (sz === 2) s = sx16(s); this.cmp(this.a[dr]!, s, 4); return; } // CMPA
    const sz = [1, 2, 4][opm & 3]!;
    if (opm < 4) { const s = this.readEA(mode, reg, sz); this.cmp(this.d[dr]!, s, sz); return; } // CMP
    if (mode === 1) { // CMPM
      const s = this.rd(this.eaAddr(3, reg, sz), sz); const d = this.rd(this.eaAddr(3, dr, sz), sz); this.cmp(d, s, sz); return;
    }
    this.resolve(mode, reg, sz); const r = (this.readLoc(sz) ^ this.d[dr]!) >>> 0; this.logic(r, sz); this.writeLoc(sz, r); // EOR
  }

  private ge(op: number, mode: number, reg: number): void {
    const szc = (op >> 6) & 3;
    let sz: number, cnt: number, type: number, left: boolean, isMem = false;
    left = (op & 0x100) !== 0;
    if (szc === 3) { isMem = true; sz = 2; cnt = 1; type = (op >> 9) & 3; this.resolve(mode, reg, 2); }
    else {
      sz = [1, 2, 4][szc]!; type = (op >> 3) & 3;
      const c = (op >> 9) & 7;
      cnt = (op & 0x20) ? this.d[c]! & 63 : (c === 0 ? 8 : c);
    }
    const m = MASK[sz]!, msb = MSB[sz]!, bits = sz * 8;
    let v = isMem ? this.readLoc(2) : (this.d[reg]! & m) >>> 0;
    this.v = false;
    if (cnt === 0) {
      this.c = type === 2 ? this.x : false;
      this.nz(v, sz);
      return;
    }
    switch (type) {
      case 0: // AS
        if (left) {
          let vflag = false;
          for (let i = 0; i < cnt; i++) {
            const out = (v & msb) !== 0; v = ((v << 1) & m) >>> 0; this.c = out; this.x = out;
            if (((v & msb) !== 0) !== out) vflag = true;
          }
          this.v = vflag;
        } else {
          const sign = v & msb;
          for (let i = 0; i < cnt; i++) { const out = (v & 1) !== 0; v = ((v >>> 1) | sign) >>> 0; this.c = out; this.x = out; }
        }
        break;
      case 1: // LS
        for (let i = 0; i < cnt; i++) {
          if (left) { const out = (v & msb) !== 0; v = ((v << 1) & m) >>> 0; this.c = out; this.x = out; }
          else { const out = (v & 1) !== 0; v = v >>> 1; this.c = out; this.x = out; }
        }
        break;
      case 2: // ROX
        for (let i = 0; i < cnt; i++) {
          if (left) { const out = (v & msb) !== 0; v = (((v << 1) | (this.x ? 1 : 0)) & m) >>> 0; this.x = out; }
          else { const out = (v & 1) !== 0; v = ((v >>> 1) | (this.x ? msb : 0)) >>> 0; this.x = out; }
        }
        this.c = this.x;
        break;
      case 3: // RO
        for (let i = 0; i < cnt; i++) {
          if (left) { const out = (v & msb) !== 0; v = (((v << 1) | (out ? 1 : 0)) & m) >>> 0; this.c = out; }
          else { const out = (v & 1) !== 0; v = ((v >>> 1) | (out ? msb : 0)) >>> 0; this.c = out; }
        }
        void bits;
        break;
    }
    this.nz(v, sz);
    if (isMem) this.writeLoc(2, v); else this.setReg(reg, sz, v);
  }
}
