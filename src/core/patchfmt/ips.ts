/**
 * IPS patch writer/applier. Records: 3-byte offset, 2-byte size, data; size 0 = RLE record
 * (2-byte count, 1 value byte). Offsets must stay below 16 MiB and no record may start at
 * 0x454F46 ("EOF"), which readers take as the end marker.
 */
const EOF_OFFSET = 0x454f46;
export const IPS_MAX_SIZE = 0x1000000;

export class PatchError extends Error {}

/** Changed byte runs [start, end), merging runs separated by short unchanged gaps. */
export function diffRuns(source: Uint8Array, target: Uint8Array, maxGap = 5): [number, number][] {
  const runs: [number, number][] = [];
  const n = target.length;
  let i = 0;
  while (i < n) {
    if (i < source.length && source[i] === target[i]) { i++; continue; }
    let end = i + 1;
    for (;;) {
      while (end < n && !(end < source.length && source[end] === target[end])) end++;
      let g = end; while (g < n && g < source.length && source[g] === target[g] && g - end <= maxGap) g++;
      if (g < n && g - end <= maxGap) { end = g; continue; }
      break;
    }
    runs.push([i, end]); i = end;
  }
  return runs;
}

export function makeIps(source: Uint8Array, target: Uint8Array): Uint8Array {
  if (target.length > IPS_MAX_SIZE || source.length > IPS_MAX_SIZE) throw new PatchError('IPS cannot describe files over 16 MiB; use the BPS patch');
  const out: number[] = [0x50, 0x41, 0x54, 0x43, 0x48]; // "PATCH"
  for (const [rs, re] of diffRuns(source, target)) {
    let s = rs;
    while (s < re) {
      if (s === EOF_OFFSET) s--; // re-write one unchanged byte rather than start at the marker offset
      // RLE if at least 8 equal bytes start here
      let r = 1; while (s + r < re && r < 0xffff && target[s + r] === target[s]) r++;
      if (r >= 8) {
        out.push((s >> 16) & 0xff, (s >> 8) & 0xff, s & 0xff, 0, 0, (r >> 8) & 0xff, r & 0xff, target[s]!);
        s += r; continue;
      }
      // literal until the next run of 8 equal bytes (or 0xffff bytes)
      let e = s + 1;
      while (e < re && e - s < 0xffff) {
        let q = 1; while (e + q < re && q < 8 && target[e + q] === target[e]) q++;
        if (q >= 8) break;
        e++;
      }
      out.push((s >> 16) & 0xff, (s >> 8) & 0xff, s & 0xff, ((e - s) >> 8) & 0xff, (e - s) & 0xff);
      for (let k = s; k < e; k++) out.push(target[k]!);
      s = e;
    }
  }
  out.push(0x45, 0x4f, 0x46); // "EOF"
  if (target.length !== source.length) { const n = target.length; out.push((n >> 16) & 0xff, (n >> 8) & 0xff, n & 0xff); }
  return Uint8Array.from(out);
}

export function applyIps(source: Uint8Array, patch: Uint8Array): Uint8Array {
  if (String.fromCharCode(...patch.subarray(0, 5)) !== 'PATCH') throw new PatchError('not an IPS patch');
  let out = source.slice();
  let p = 5;
  const grow = (size: number) => { if (size > out.length) { const n = new Uint8Array(size); n.set(out); out = n; } };
  for (;;) {
    if (p + 3 > patch.length) throw new PatchError('truncated IPS patch');
    const off = (patch[p]! << 16) | (patch[p + 1]! << 8) | patch[p + 2]!; p += 3;
    if (off === EOF_OFFSET) break;
    const size = (patch[p]! << 8) | patch[p + 1]!; p += 2;
    if (size === 0) {
      const count = (patch[p]! << 8) | patch[p + 1]!; const v = patch[p + 2]!; p += 3;
      grow(off + count); out.fill(v, off, off + count);
    } else {
      grow(off + size); out.set(patch.subarray(p, p + size), off); p += size;
    }
  }
  if (p + 3 <= patch.length) {
    const n = (patch[p]! << 16) | (patch[p + 1]! << 8) | patch[p + 2]!;
    if (n < out.length) out = out.slice(0, n); else grow(n);
  }
  return out;
}
