/** Small seeded random source: the same seed text gives the same numbers in every browser. */

export class Rng {
  private s: number;
  constructor(seed: string) {
    // FNV-1a over the text, then one mixing round so near-equal seeds diverge at once
    let h = 0x811c9dc5;
    for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 0x01000193);
    h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
    this.s = (h ^ (h >>> 13)) >>> 0;
  }
  /** [0, 1) (mulberry32) */
  next(): number {
    this.s = (this.s + 0x6d2b79f5) >>> 0;
    let t = this.s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  range(a: number, b: number): number { return a + (b - a) * this.next(); }
  int(a: number, b: number): number { return a + Math.floor(this.next() * (b - a + 1)); }
  chance(p: number): boolean { return this.next() < p; }
  pick<T>(a: readonly T[]): T { return a[Math.floor(this.next() * a.length)]!; }
  sign(): 1 | -1 { return this.next() < 0.5 ? -1 : 1; }
  shuffle<T>(a: readonly T[]): T[] {
    const o = a.slice();
    for (let i = o.length - 1; i > 0; i--) { const j = Math.floor(this.next() * (i + 1)); [o[i], o[j]] = [o[j]!, o[i]!]; }
    return o;
  }
}

/** Turn a random integer (e.g. from crypto) into a short seed people can read out and type. */
export function seedText(n: number): string {
  const abc = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let v = n >>> 0, s = '';
  for (let i = 0; i < 6; i++) { s += abc[v & 31]; v >>>= 5; }
  return s;
}
