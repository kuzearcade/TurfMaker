/**
 * 16.16 fixed-point helpers matching the game's maths routines (our own code).
 * Values are JS numbers holding signed 32-bit integers.
 */
import type { P1Image } from '../rom/p1';

export const ONE = 0x10000;

/** Signed 16.16 multiply, magnitude product truncated toward zero (like the routine at 0x2844). */
export function fmul(a: number, b: number): number {
  let neg = false;
  if (a < 0) { a = -a; neg = !neg; }
  if (b < 0) { b = -b; neg = !neg; }
  const ah = Math.floor(a / 65536), al = a % 65536;
  const bh = Math.floor(b / 65536), bl = b % 65536;
  const r = ah * bh * 65536 + ah * bl + al * bh + Math.floor((al * bl) / 65536);
  return (neg ? -r : r) | 0;
}

/** Signed 32-bit integer multiply keeping the low 32 bits (0x2820 as used by the game). */
export function imul(a: number, b: number): number { return Math.imul(a, b); }

/** Signed 16.16 divide a / b (0x2C20); returns 0 for b = 0. */
export function fdiv(a: number, b: number): number {
  if (b === 0) return 0;
  return Math.trunc((a * 65536) / b) | 0;
}

export function fsqrt(a: number): number { return a <= 0 ? 0 : Math.floor(Math.sqrt(a * 65536)); }

/** Length of a 16.16 vector. */
export function flen(x: number, y: number): number { return Math.floor(Math.hypot(x, y)); }

export const toF = (v: number): number => Math.round(v * ONE) | 0;
export const fromF = (v: number): number => v / ONE;

/**
 * The game's sine/cosine: 12-bit angles (0x1000 per turn), quarter-wave table of
 * 16.16 longs at 0xF78 read from the user's ROM.
 */
export class Trig {
  private readonly q: Int32Array;
  constructor(p1: P1Image, table = 0xf78) {
    this.q = new Int32Array(0x401);
    for (let i = 0; i <= 0x400; i++) this.q[i] = p1.s32(table + i * 4);
  }
  /** Routine 0x277E. */
  cos(a: number): number {
    a &= 0xfff;
    let flip = false;
    if (a > 0x800) a = (-a) & 0x7ff;
    if (a > 0x400) { flip = true; a = (-a) & 0x3ff; }
    let v = this.q[0x400 - a]!;
    if (!flip) v = -v;
    return v;
  }
  /** Routine 0x27C0 (cos with a quarter-turn offset). */
  sin(a: number): number { return this.cos(a + 0x400); }
}
