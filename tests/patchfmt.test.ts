import { makeIps, applyIps, makeBps, applyBps, PatchError } from '../src/core/patchfmt';

function rnd(seed: number) { let s = seed; return () => (s = (s * 1103515245 + 12345) >>> 0) >>> 24; }
function sample(n: number, seed = 1) { const r = rnd(seed); const a = new Uint8Array(n); for (let i = 0; i < n; i++) a[i] = r(); return a; }
function mutate(src: Uint8Array, seed = 2) {
  const t = src.slice(); const r = rnd(seed);
  for (let k = 0; k < 40; k++) { const at = (r() << 12 | r() << 4) % t.length; const len = 1 + (r() % 50); for (let i = 0; i < len && at + i < t.length; i++) t[at + i] = r(); }
  t.fill(0xaa, 1000, 1400); t.fill(0, 20000, 30000);
  return t;
}

describe('IPS', () => {
  it('round-trips random edits and RLE runs', () => {
    const s = sample(70000), t = mutate(s);
    const p = makeIps(s, t);
    expect(applyIps(s, p)).toEqual(t);
    expect(p.length).toBeLessThan(t.length / 3);
  });
  it('identical files give an empty patch', () => {
    const s = sample(1000);
    expect(makeIps(s, s).length).toBe(8);
  });
  it('avoids a record starting at 0x454F46', () => {
    const s = new Uint8Array(0x454f46 + 100); const t = s.slice(); t[0x454f46] = 1; t[0x454f47] = 2;
    const p = makeIps(s, t);
    expect(applyIps(s, p)).toEqual(t);
    for (let i = 5; i + 3 <= p.length - 3; ) { // walk records
      const off = (p[i]! << 16) | (p[i + 1]! << 8) | p[i + 2]!; expect(off).not.toBe(0x454f46);
      const size = (p[i + 3]! << 8) | p[i + 4]!; i += 5 + (size === 0 ? 3 : size);
    }
  });
  it('handles truncation and growth', () => {
    const s = sample(500); const t1 = s.slice(0, 300); const t2 = new Uint8Array(700); t2.set(s); t2[650] = 9;
    expect(applyIps(s, makeIps(s, t1))).toEqual(t1);
    expect(applyIps(s, makeIps(s, t2))).toEqual(t2);
  });
  it('refuses files over 16 MiB', () => {
    expect(() => makeIps(new Uint8Array(0x1000001), new Uint8Array(0x1000001))).toThrow(PatchError);
  });
});

describe('BPS', () => {
  it('round-trips random edits, runs, size changes', () => {
    const s = sample(70000), t = mutate(s);
    const p = makeBps(s, t, 'meta');
    expect(applyBps(s, p)).toEqual(t);
    const t2 = new Uint8Array(80000); t2.set(t); t2.fill(7, 70000);
    expect(applyBps(s, makeBps(s, t2))).toEqual(t2);
    expect(applyBps(s, makeBps(s, t.slice(0, 1234)))).toEqual(t.slice(0, 1234));
  });
  it('checks CRCs', () => {
    const s = sample(5000), t = mutate(sample(5000), 3);
    const p = makeBps(s, t);
    const bad = p.slice(); bad[10] = bad[10]! ^ 1;
    expect(() => applyBps(s, bad)).toThrow(/corrupt/);
    expect(() => applyBps(sample(5000, 9), p)).toThrow(/different source/);
  });
});
