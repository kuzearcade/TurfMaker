/** Minimal PNG decoder (non-interlaced, 8-bit grey/RGB/RGBA/palette and 1/2/4-bit palette) for user artwork. */
import { unzlibSync } from 'fflate';
import { createImage, type RgbaImage } from '../gfx/image';

export function decodePng(bytes: Uint8Array): RgbaImage {
  const sig = [137, 80, 78, 71, 13, 10, 26, 10];
  for (let i = 0; i < 8; i++) if (bytes[i] !== sig[i]) throw new Error('not a PNG file');
  const u32 = (o: number) => ((bytes[o]! << 24) | (bytes[o + 1]! << 16) | (bytes[o + 2]! << 8) | bytes[o + 3]!) >>> 0;
  let o = 8, w = 0, h = 0, depth = 0, ctype = 0, interlace = 0;
  const idat: Uint8Array[] = []; let plte: Uint8Array | undefined; let trns: Uint8Array | undefined;
  while (o < bytes.length) {
    const len = u32(o), type = String.fromCharCode(...bytes.subarray(o + 4, o + 8)), data = bytes.subarray(o + 8, o + 8 + len);
    if (type === 'IHDR') { w = u32(o + 8); h = u32(o + 12); depth = data[8]!; ctype = data[9]!; interlace = data[12]!; }
    else if (type === 'PLTE') plte = data;
    else if (type === 'tRNS') trns = data;
    else if (type === 'IDAT') idat.push(data);
    else if (type === 'IEND') break;
    o += 12 + len;
  }
  if (interlace) throw new Error('interlaced PNGs are not supported');
  if (w <= 0 || h <= 0 || w > 4096 || h > 4096) throw new Error('bad PNG size');
  const total = idat.reduce((s, d) => s + d.length, 0); const z = new Uint8Array(total);
  let p = 0; for (const d of idat) { z.set(d, p); p += d.length; }
  const chans = ctype === 0 ? 1 : ctype === 2 ? 3 : ctype === 3 ? 1 : ctype === 4 ? 2 : 4;
  if (depth !== 8 && !(ctype === 3 && (depth === 1 || depth === 2 || depth === 4))) throw new Error('unsupported PNG bit depth ' + depth);
  const bpp = Math.max(1, (chans * depth) >> 3), stride = Math.ceil((w * chans * depth) / 8);
  // inflate into exactly the bytes the size in the header needs: a hostile file cannot expand further
  const raw = unzlibSync(z, { out: new Uint8Array(h * (stride + 1)) });
  const cur = new Uint8Array(stride), prev = new Uint8Array(stride);
  const img = createImage(w, h);
  let r = 0;
  for (let y = 0; y < h; y++) {
    const f = raw[r++]!;
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? cur[x - bpp]! : 0, b = prev[x]!, c = x >= bpp ? prev[x - bpp]! : 0;
      let v = raw[r++]!;
      if (f === 1) v += a; else if (f === 2) v += b; else if (f === 3) v += (a + b) >> 1;
      else if (f === 4) { const pp = a + b - c, pa = Math.abs(pp - a), pb = Math.abs(pp - b), pc = Math.abs(pp - c); v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
      cur[x] = v & 0xff;
    }
    for (let x = 0; x < w; x++) {
      let R = 0, G = 0, B = 0, A = 255;
      if (ctype === 3) {
        const per = 8 / depth, byte = cur[Math.floor(x / per)]!, sh = 8 - depth * ((x % per) + 1);
        const i = (byte >> sh) & ((1 << depth) - 1);
        R = plte?.[i * 3] ?? 0; G = plte?.[i * 3 + 1] ?? 0; B = plte?.[i * 3 + 2] ?? 0; A = trns && i < trns.length ? trns[i]! : 255;
      } else if (ctype === 0) { R = G = B = cur[x]!; }
      else if (ctype === 4) { R = G = B = cur[x * 2]!; A = cur[x * 2 + 1]!; }
      else if (ctype === 2) { R = cur[x * 3]!; G = cur[x * 3 + 1]!; B = cur[x * 3 + 2]!; }
      else { R = cur[x * 4]!; G = cur[x * 4 + 1]!; B = cur[x * 4 + 2]!; A = cur[x * 4 + 3]!; }
      const q = (y * w + x) * 4; img.data[q] = R; img.data[q + 1] = G; img.data[q + 2] = B; img.data[q + 3] = A;
    }
    prev.set(cur);
  }
  return img;
}

export function base64ToBytes(b64: string): Uint8Array {
  const s = atob(b64.replace(/^data:[^,]*,/, ''));
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}
