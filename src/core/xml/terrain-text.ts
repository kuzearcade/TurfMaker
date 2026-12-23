/**
 * Text encoding of a terrain grid for XML: run-length pairs "value*count" in hex,
 * space separated, e.g. "0*40 1a3*5 1a4". Independent of the game's own RLE.
 */
export function encodeTerrain(t: Uint16Array): string {
  const out: string[] = [];
  let i = 0;
  while (i < t.length) {
    const v = t[i]!; let n = 1;
    while (i + n < t.length && t[i + n] === v) n++;
    out.push(n === 1 ? v.toString(16) : v.toString(16) + '*' + n.toString(16));
    i += n;
  }
  return out.join(' ');
}

export function decodeTerrain(s: string, expected: number): Uint16Array {
  const t = new Uint16Array(expected);
  let i = 0;
  for (const tok of s.trim().split(/\s+/)) {
    if (!tok) continue;
    const m = /^([0-9a-fA-F]{1,4})(?:\*([0-9a-fA-F]{1,6}))?$/.exec(tok);
    if (!m) throw new Error('bad terrain token: ' + tok.slice(0, 20));
    const v = parseInt(m[1]!, 16); const n = m[2] ? parseInt(m[2], 16) : 1;
    if (n < 1 || i + n > expected) throw new Error('terrain data longer than width*height');
    t.fill(v, i, i + n); i += n;
  }
  if (i !== expected) throw new Error('terrain data shorter than width*height (' + i + ' of ' + expected + ')');
  return t;
}
