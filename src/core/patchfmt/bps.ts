/**
 * BPS patch writer/applier (beat format). Uses SourceRead for unchanged bytes and TargetRead
 * for changed bytes, plus TargetCopy for long runs of one value. Footer: source, target and
 * patch CRC32s.
 */
import { crc32 } from '../zip/zip';
import { PatchError, diffRuns } from './ips';

function varint(out: number[], n: number): void {
  for (;;) {
    const x = n % 128; n = Math.floor(n / 128);
    if (n === 0) { out.push(0x80 | x); return; }
    out.push(x); n--;
  }
}
function u32le(out: number[], v: number): void { out.push(v & 0xff, (v >>> 8) & 0xff, (v >>> 16) & 0xff, (v >>> 24) & 0xff); }

const SOURCE_READ = 0, TARGET_READ = 1, SOURCE_COPY = 2, TARGET_COPY = 3;

export function makeBps(source: Uint8Array, target: Uint8Array, metadata = ''): Uint8Array {
  const out: number[] = [0x42, 0x50, 0x53, 0x31]; // "BPS1"
  varint(out, source.length); varint(out, target.length);
  const meta = new TextEncoder().encode(metadata);
  varint(out, meta.length); for (const b of meta) out.push(b);
  let pos = 0;
  let targetRel = 0; // TargetCopy relative offset state
  const cmd = (kind: number, len: number) => varint(out, ((len - 1) * 4) + kind);
  const flushSame = (to: number) => {
    // SourceRead is only valid while pos < source.length
    const srcEnd = Math.min(to, source.length);
    if (srcEnd > pos) { cmd(SOURCE_READ, srcEnd - pos); pos = srcEnd; }
    if (to > pos) { cmd(TARGET_READ, to - pos); for (let k = pos; k < to; k++) out.push(target[k]!); pos = to; }
  };
  for (const [s, e] of diffRuns(source, target, 3)) {
    flushSame(s);
    while (pos < e) {
      let r = 1; while (pos + r < e && target[pos + r] === target[pos]) r++;
      if (r >= 16) {
        // write one literal byte, then copy it r-1 times from target (overlapping copy)
        cmd(TARGET_READ, 1); out.push(target[pos]!);
        const from = pos; // copy source offset
        const rel = from - targetRel;
        cmd(TARGET_COPY, r - 1); varint(out, (Math.abs(rel) * 2) + (rel < 0 ? 1 : 0));
        targetRel = from + (r - 1);
        pos += r;
        continue;
      }
      let q = pos + 1;
      while (q < e) { let rr = 1; while (q + rr < e && rr < 16 && target[q + rr] === target[q]) rr++; if (rr >= 16) break; q++; }
      cmd(TARGET_READ, q - pos); for (let k = pos; k < q; k++) out.push(target[k]!);
      pos = q;
    }
  }
  flushSame(target.length);
  u32le(out, crc32(source)); u32le(out, crc32(target));
  const body = Uint8Array.from(out);
  const tail: number[] = []; u32le(tail, crc32(body));
  const res = new Uint8Array(body.length + 4); res.set(body); res.set(tail, body.length);
  return res;
}

export function applyBps(source: Uint8Array, patch: Uint8Array): Uint8Array {
  if (String.fromCharCode(...patch.subarray(0, 4)) !== 'BPS1') throw new PatchError('not a BPS patch');
  const rd32 = (o: number) => (patch[o]! | (patch[o + 1]! << 8) | (patch[o + 2]! << 16) | (patch[o + 3]! << 24)) >>> 0;
  const end = patch.length - 12;
  if (crc32(patch.subarray(0, patch.length - 4)) !== rd32(patch.length - 4)) throw new PatchError('BPS patch is corrupt (patch CRC)');
  if (crc32(source) !== rd32(end)) throw new PatchError('BPS patch is for a different source file');
  let p = 4;
  const vi = () => { let data = 0, shift = 1; for (;;) { const x = patch[p++]!; data += (x & 0x7f) * shift; if (x & 0x80) break; shift *= 128; data += shift; } return data; };
  const ss = vi(), ts = vi(), ms = vi(); p += ms;
  if (ss !== source.length) throw new PatchError('source size mismatch');
  const out = new Uint8Array(ts);
  let o = 0, srcRel = 0, tgtRel = 0;
  while (p < end) {
    const d = vi(); const len = (d >> 2) + 1; const k = d & 3;
    if (k === SOURCE_READ) { out.set(source.subarray(o, o + len), o); o += len; }
    else if (k === TARGET_READ) { out.set(patch.subarray(p, p + len), o); p += len; o += len; }
    else {
      const v = vi(); const rel = (v & 1 ? -1 : 1) * (v >> 1);
      if (k === SOURCE_COPY) { srcRel += rel; for (let i = 0; i < len; i++) out[o++] = source[srcRel++]!; }
      else { tgtRel += rel; for (let i = 0; i < len; i++) out[o++] = out[tgtRel++]!; }
    }
  }
  if (crc32(out) !== rd32(end + 4)) throw new PatchError('BPS result CRC mismatch');
  return out;
}
