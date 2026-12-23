/**
 * Minimal two-pass 68000 assembler for our own patch routines (written from the 68000
 * instruction format; no game code). Supports the handful of forms the patches use,
 * with labels for branches. Output is big-endian bytes.
 */
export type Size = 'b' | 'w' | 'l';
export type Ea =
  | { k: 'd'; n: number } | { k: 'a'; n: number } | { k: 'ind'; n: number } | { k: 'inc'; n: number }
  | { k: 'dec'; n: number } | { k: 'disp'; n: number; d: number } | { k: 'idx'; n: number; x: number; d: number } | { k: 'abs'; v: number } | { k: 'imm'; v: number };

export const D = (n: number): Ea => ({ k: 'd', n });
export const A = (n: number): Ea => ({ k: 'a', n });
export const ind = (n: number): Ea => ({ k: 'ind', n });
export const inc = (n: number): Ea => ({ k: 'inc', n });
export const dec = (n: number): Ea => ({ k: 'dec', n });
export const disp = (d: number, n: number): Ea => ({ k: 'disp', n, d });
export const abs = (v: number): Ea => ({ k: 'abs', v });
/** (d8,An,Dx.w) */
export const idx = (d: number, n: number, x: number): Ea => ({ k: 'idx', n, x, d });
export const imm = (v: number): Ea => ({ k: 'imm', v });

const CC: Record<string, number> = { ra: 0, sr: 1, hi: 2, ls: 3, cc: 4, cs: 5, ne: 6, eq: 7, pl: 0xa, mi: 0xb, ge: 0xc, lt: 0xd, gt: 0xe, le: 0xf };
const SZ2: Record<Size, number> = { b: 0, w: 1, l: 2 };     // standard size field
const SZMOVE: Record<Size, number> = { b: 1, w: 3, l: 2 };  // MOVE size field

function eaBits(e: Ea): number {
  switch (e.k) {
    case 'd': return e.n; case 'a': return 0o10 | e.n; case 'ind': return 0o20 | e.n; case 'inc': return 0o30 | e.n;
    case 'dec': return 0o40 | e.n; case 'disp': return 0o50 | e.n; case 'idx': return 0o60 | e.n; case 'abs': return 0o71; case 'imm': return 0o74;
  }
}
function eaExt(e: Ea, s: Size): number[] {
  if (e.k === 'disp') { if (e.d < -0x8000 || e.d > 0x7fff) throw new Error('disp range'); return [e.d & 0xffff]; }
  if (e.k === 'idx') { if (e.d < -128 || e.d > 127) throw new Error('idx disp range'); return [(e.x << 12) | (e.d & 0xff)]; }
  if (e.k === 'abs') return [(e.v >>> 16) & 0xffff, e.v & 0xffff];
  if (e.k === 'imm') return s === 'l' ? [(e.v >>> 16) & 0xffff, e.v & 0xffff] : [e.v & (s === 'b' ? 0xff : 0xffff)];
  return [];
}

type Item = { words: number[] } | { label: string } | { br: number; target: string; dbra?: number };

export class Asm {
  private items: Item[] = [];
  constructor(readonly base: number) {}
  w(...ws: number[]): this { this.items.push({ words: ws.map(x => x & 0xffff) }); return this; }
  l(v: number): this { return this.w((v >>> 16) & 0xffff, v & 0xffff); }
  b(...bs: number[]): this { if (bs.length & 1) bs = [...bs, 0]; for (let i = 0; i < bs.length; i += 2) this.w(((bs[i]! & 0xff) << 8) | (bs[i + 1]! & 0xff)); return this; }
  label(name: string): this { this.items.push({ label: name }); return this; }

  move(s: Size, src: Ea, dst: Ea): this {
    const db = eaBits(dst); const dreg = db & 7, dmode = db >> 3;
    return this.w((SZMOVE[s] << 12) | (dreg << 9) | (dmode << 6) | eaBits(src), ...eaExt(src, s), ...eaExt(dst, s));
  }
  moveq(v: number, n: number): this { if (v < -128 || v > 127) throw new Error('moveq range'); return this.w(0x7000 | (n << 9) | (v & 0xff)); }
  lea(src: Ea, an: number): this { return this.w(0x41c0 | (an << 9) | eaBits(src), ...eaExt(src, 'l')); }
  /** cmp.s ea,Dn */
  cmp(s: Size, src: Ea, dn: number): this { return this.w(0xb000 | (dn << 9) | (SZ2[s] << 6) | eaBits(src), ...eaExt(src, s)); }
  private immOp(op: number, s: Size, v: number, dst: Ea): this { return this.w(op | (SZ2[s] << 6) | eaBits(dst), ...eaExt(imm(v), s), ...eaExt(dst, s)); }
  cmpi(s: Size, v: number, dst: Ea): this { return this.immOp(0x0c00, s, v, dst); }
  addi(s: Size, v: number, dst: Ea): this { return this.immOp(0x0600, s, v, dst); }
  subi(s: Size, v: number, dst: Ea): this { return this.immOp(0x0400, s, v, dst); }
  andi(s: Size, v: number, dst: Ea): this { return this.immOp(0x0200, s, v, dst); }
  /** btst #bit,ea (byte for memory operands) */
  btsti(bit: number, dst: Ea): this { return this.w(0x0800 | eaBits(dst), bit & 0xff, ...eaExt(dst, 'b')); }
  orToCcr(v: number): this { return this.w(0x003c, v & 0xff); }
  addq(s: Size, v: number, dst: Ea): this { return this.w(0x5000 | ((v & 7) << 9) | (SZ2[s] << 6) | eaBits(dst), ...eaExt(dst, s)); }
  subq(s: Size, v: number, dst: Ea): this { return this.w(0x5100 | ((v & 7) << 9) | (SZ2[s] << 6) | eaBits(dst), ...eaExt(dst, s)); }
  /** add.s ea,Dn */
  add(s: Size, src: Ea, dn: number): this { return this.w(0xd000 | (dn << 9) | (SZ2[s] << 6) | eaBits(src), ...eaExt(src, s)); }
  /** sub.s ea,Dn */
  sub(s: Size, src: Ea, dn: number): this { return this.w(0x9000 | (dn << 9) | (SZ2[s] << 6) | eaBits(src), ...eaExt(src, s)); }
  divu(src: Ea, dn: number): this { return this.w(0x80c0 | (dn << 9) | eaBits(src), ...eaExt(src, 'w')); }
  clr(s: Size, dst: Ea): this { return this.w(0x4200 | (SZ2[s] << 6) | eaBits(dst), ...eaExt(dst, s)); }
  tst(s: Size, dst: Ea): this { return this.w(0x4a00 | (SZ2[s] << 6) | eaBits(dst), ...eaExt(dst, s)); }
  lslw(k: number, dn: number): this { return this.w(0xe148 | ((k & 7) << 9) | dn); }
  mulu(src: Ea, dn: number): this { return this.w(0xc0c0 | (dn << 9) | eaBits(src), ...eaExt(src, 'w')); }
  /** movem.w regs,abs.l (normal mask: bit 0 = d0) */
  movemWToAbs(mask: number, addr: number): this { return this.w(0x48b9, mask).l(addr); }
  /** movem.l regs,-(a7) (normal-order mask; encoder reverses it) */
  push(mask: number): this { let r = 0; for (let i = 0; i < 16; i++) if (mask & (1 << i)) r |= 1 << (15 - i); return this.w(0x48e7, r); }
  /** movem.l (a7)+,regs (does not change the condition codes) */
  pop(mask: number): this { return this.w(0x4cdf, mask); }
  jsr(addr: number): this { return this.w(0x4eb9).l(addr); }
  jmp(addr: number): this { return this.w(0x4ef9).l(addr); }
  rts(): this { return this.w(0x4e75); }
  nop(): this { return this.w(0x4e71); }
  /** Bcc.w / BRA.w / BSR.w to a label (cc: 'ra', 'sr', 'eq', ...) */
  bcc(cc: string, target: string): this { const c = CC[cc]; if (c === undefined) throw new Error('cc ' + cc); this.items.push({ br: 0x6000 | (c << 8), target }); return this; }
  dbra(dn: number, target: string): this { this.items.push({ br: 0x51c8 | dn, target, dbra: dn }); return this; }

  /** Resolve labels and return the bytes plus the label addresses. */
  assemble(): { bytes: Uint8Array; labels: Map<string, number> } {
    const labels = new Map<string, number>();
    let pc = this.base;
    for (const it of this.items) {
      if ('label' in it) { if (labels.has(it.label)) throw new Error('dup label ' + it.label); labels.set(it.label, pc); }
      else if ('words' in it) pc += it.words.length * 2;
      else pc += 4;
    }
    const out: number[] = [];
    pc = this.base;
    for (const it of this.items) {
      if ('label' in it) continue;
      if ('words' in it) { out.push(...it.words); pc += it.words.length * 2; continue; }
      const t = labels.get(it.target);
      if (t === undefined) throw new Error('unknown label ' + it.target);
      const d = t - (pc + 2);
      if (d < -0x8000 || d > 0x7fff) throw new Error('branch out of range');
      out.push(it.br, d & 0xffff); pc += 4;
    }
    const bytes = new Uint8Array(out.length * 2);
    out.forEach((x, i) => { bytes[2 * i] = x >> 8; bytes[2 * i + 1] = x & 0xff; });
    return { bytes, labels };
  }
}
