/**
 * Title and label art drawn with the game's fonts straight onto an existing palette:
 * a vertical gradient of the palette's bright colours for the letters, its darkest colour
 * for the outline and drop shadow.
 */
import type { RGB } from '../gfx/neocolor';
import { createIndexed, type IndexedImage } from './indexed';
import { drawText, textWidth, type FontLike } from './font';

const lum = (c: RGB) => c[0] * 0.3 + c[1] * 0.59 + c[2] * 0.11;
const sat = (c: RGB) => Math.max(...c) - Math.min(...c);

export interface TextColors { ramp: number[]; outline: number }

/** Pick letter and outline colours from a palette (index 0 is transparent and never used). */
export function textColors(pal: readonly RGB[], prefer: 'warm' | 'bright' = 'warm'): TextColors {
  const idx = [...Array(15).keys()].map(i => i + 1).filter(i => pal[i]);
  const outline = idx.reduce((a, b) => (lum(pal[b]!) < lum(pal[a]!) ? b : a));
  const score = (i: number) => { const c = pal[i]!; return prefer === 'warm' ? lum(c) + (c[0] > c[2] ? sat(c) * 0.5 : 0) : lum(c); };
  const cand = idx.filter(i => i !== outline && lum(pal[i]!) > lum(pal[outline]!) + 40).sort((a, b) => score(b) - score(a));
  const top = cand[0] ?? outline;
  // a ramp of colours with the same hue family as the best one, brightest first
  const hueOk = (i: number) => { const a = pal[top]!, b = pal[i]!; return Math.abs((a[0] - a[2]) - (b[0] - b[2])) < 120; };
  const ramp = cand.filter(hueOk).sort((a, b) => lum(pal[b]!) - lum(pal[a]!)).slice(0, 4);
  return { ramp: ramp.length ? ramp : [top], outline };
}

export interface TextArtOptions {
  maxWidth: number;
  /** vertical scale (1 or 2) */
  scaleY?: number;
  scaleX?: number;
  spacing?: number;
  outline?: boolean;
  shadow?: boolean;
  /** pad around the text */
  pad?: number;
}

/** Render one line of text; squeezed horizontally when it is wider than maxWidth. */
export function textArt(font: FontLike, text: string, colors: TextColors, o: TextArtOptions): IndexedImage {
  const sx = o.scaleX ?? 1, sy = o.scaleY ?? 1, sp = o.spacing ?? 0, pad = o.pad ?? 1;
  const tw = textWidth(font, text, sp) * sx;
  let gh = 0; for (const ch of text) gh = Math.max(gh, font.glyph(ch).height);
  const W = tw + pad * 2 + 1, H = gh * sy + pad * 2 + 1;
  const ink = new Uint8Array(W * H); // 0 none, else level row index marker
  drawText(font, text, pad, pad, (x, y, lv) => { if (x >= 0 && y >= 0 && x < W && y < H) ink[y * W + x] = lv; }, sp, sx, sy);
  const img = createIndexed(W, H);
  const n = colors.ramp.length;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const lv = ink[y * W + x]!;
    if (!lv) continue;
    // the game's fonts carry their own outline (15) and a 1..7 shading ramp (7 = top, brightest)
    img.px[y * W + x] = lv >= 8 ? colors.outline : colors.ramp[Math.min(n - 1, Math.max(0, Math.floor(((7 - lv) * n) / 7)))]!;
  }
  const out = createIndexed(W, H);
  const lineOn = o.outline ?? true, shadowOn = o.shadow ?? true;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    if (img.px[y * W + x]) { out.px[y * W + x] = img.px[y * W + x]!; continue; }
    let near = false;
    if (lineOn) for (let dy = -1; dy <= 1 && !near; dy++) for (let dx = -1; dx <= 1; dx++) {
      const xx = x + dx, yy = y + dy;
      if (xx >= 0 && yy >= 0 && xx < W && yy < H && ink[yy * W + xx]) { near = true; break; }
    }
    if (!near && shadowOn && x > 0 && y > 0 && ink[(y - 1) * W + x - 1]) near = true;
    if (near) out.px[y * W + x] = colors.outline;
  }
  return W > o.maxWidth ? squeeze(out, o.maxWidth) : out;
}

/** Nearest-neighbour horizontal squeeze. */
export function squeeze(img: IndexedImage, W: number): IndexedImage {
  const out = createIndexed(W, img.height);
  const f = img.width / W;
  for (let y = 0; y < img.height; y++) for (let x = 0; x < W; x++) {
    out.px[y * W + x] = img.px[y * img.width + Math.min(img.width - 1, Math.floor((x + 0.5) * f))]!;
  }
  return out;
}

/** Stack lines centred on each other. */
export function stack(lines: IndexedImage[], gap = 0): IndexedImage {
  const W = Math.max(...lines.map(l => l.width)), H = lines.reduce((s, l) => s + l.height, 0) + gap * (lines.length - 1);
  const out = createIndexed(W, H);
  let y = 0;
  for (const l of lines) {
    const x0 = Math.floor((W - l.width) / 2);
    for (let yy = 0; yy < l.height; yy++) for (let xx = 0; xx < l.width; xx++) { const v = l.px[yy * l.width + xx]!; if (v) out.px[(y + yy) * W + x0 + xx] = v; }
    y += l.height + gap;
  }
  return out;
}

/** Trim transparent borders. */
export function trim(img: IndexedImage): { img: IndexedImage; dx: number; dy: number } {
  let l = img.width, t = img.height, r = -1, b = -1;
  for (let y = 0; y < img.height; y++) for (let x = 0; x < img.width; x++) if (img.px[y * img.width + x]) { l = Math.min(l, x); r = Math.max(r, x); t = Math.min(t, y); b = Math.max(b, y); }
  if (r < 0) return { img: createIndexed(1, 1), dx: 0, dy: 0 };
  const out = createIndexed(r - l + 1, b - t + 1);
  for (let y = t; y <= b; y++) for (let x = l; x <= r; x++) out.px[(y - t) * out.width + x - l] = img.px[y * img.width + x]!;
  return { img: out, dx: l, dy: t };
}
