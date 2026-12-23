/**
 * Tiny hand-written 68000 encoder for the few instruction forms our patches use.
 * Every encoding here is written from the 68000 instruction format tables (our own code);
 * nothing is copied from the game. Words are big-endian 16-bit values.
 */
export type Dn = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7;

export class CodeBuf {
  readonly words: number[] = [];
  constructor(readonly base: number) {}
  get pc(): number { return this.base + this.words.length * 2; }
  w(...ws: number[]): this { for (const x of ws) this.words.push(x & 0xffff); return this; }
  l(v: number): this { return this.w((v >>> 16) & 0xffff, v & 0xffff); }
  bytes(): Uint8Array {
    const out = new Uint8Array(this.words.length * 2);
    this.words.forEach((x, i) => { out[2 * i] = x >> 8; out[2 * i + 1] = x & 0xff; });
    return out;
  }
}

/** move.w abs.l,Dn */
export const moveWAbsToD = (c: CodeBuf, addr: number, n: Dn) => c.w(0x3039 | (n << 9)).l(addr);
/** andi.w #imm,Dn */
export const andiW = (c: CodeBuf, imm: number, n: Dn) => c.w(0x0240 | n, imm);
/** lsl.w #k,Dn (k = 1..8) */
export const lslW = (c: CodeBuf, k: number, n: Dn) => c.w(0xe148 | ((k & 7) << 9) | n);
/** or.w Dy,Dx (Dx = Dx | Dy) */
export const orW = (c: CodeBuf, y: Dn, x: Dn) => c.w(0x8040 | (x << 9) | y);
/** lea abs.l,a0 */
export const leaAbsA0 = (c: CodeBuf, addr: number) => c.w(0x41f9).l(addr);
/** move.b (0,a0,Dn.w),Dn */
export const moveBIdxA0 = (c: CodeBuf, n: Dn) => c.w(0x1030 | (n << 9), n << 12);
/** movem.l <list>,-(a7) with a normal-order mask (bit 0 = d0 .. bit 15 = a7) */
export const movemPush = (c: CodeBuf, mask: number) => { let r = 0; for (let i = 0; i < 16; i++) if (mask & (1 << i)) r |= 1 << (15 - i); return c.w(0x48e7, r); };
/** movem.l (a7)+,<list> (does not change the condition codes) */
export const movemPop = (c: CodeBuf, mask: number) => c.w(0x4cdf, mask);
/** move.l Dn,-(a7) */
export const pushL = (c: CodeBuf, n: Dn) => c.w(0x2f00 | n);
/** cmpi.w #imm,Dn */
export const cmpiW = (c: CodeBuf, imm: number, n: Dn) => c.w(0x0c40 | n, imm);
/** bsr.w target */
export const bsrW = (c: CodeBuf, target: number) => { const d = target - (c.pc + 2); if (d < -0x8000 || d > 0x7fff || (d & 1)) throw new Error('bsr out of range'); return c.w(0x6100, d & 0xffff); };
export const rts = (c: CodeBuf) => c.w(0x4e75);
export const NOP = 0x4e71;
/** jsr abs.l as 3 words */
export const jsrAbs = (addr: number) => [0x4eb9, (addr >>> 16) & 0xffff, addr & 0xffff];
export const maskOf = (...regs: (`d${Dn}` | `a${Dn}`)[]) => regs.reduce((m, r) => m | (1 << ((r[0] === 'a' ? 8 : 0) + Number(r[1]))), 0);
