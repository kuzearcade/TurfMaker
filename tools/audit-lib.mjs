// Shared pieces of the ROM-leak audit (tools/audit.mjs), kept separate so tests can exercise them.

const ALPHABETS = [
  'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/',   // base64
  'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_',   // base64url
  'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789',
  '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz',
  '0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ',
  ' !"#$%&\'()*+,-./0123456789:;<=>?@ABCDEFGHIJKLMNOPQRSTUVWXYZ[\\]^_`abcdefghijklmnopqrstuvwxyz{|}~',
];

/** fewer than 4 distinct bytes in the 16-byte window */
export function lowEntropy(b, o) {
  const seen = new Set();
  for (let i = 0; i < 16; i++) { seen.add(b[o + i]); if (seen.size >= 4) return false; }
  return true;
}

/** constant byte stride (mod 256) */
function byteProgression(b, o) {
  const d = (b[o + 1] - b[o]) & 255;
  for (let i = 1; i < 15; i++) if (((b[o + i + 1] - b[o + i]) & 255) !== d) return false;
  return true;
}

/**
 * 16-bit counting sequence at either byte phase: each byte lane (even / odd positions) advances by
 * at most two distinct steps, which covers constant word strides (big or little endian) including
 * a low byte that wraps or carries into the high byte (e.g. 10fe 10ff 1080 1181 1182 ...).
 */
function wordProgression(b, o) {
  for (const lane of [0, 1]) {
    const steps = new Set();
    for (let i = o + lane; i + 2 < o + 16; i += 2) { steps.add((b[i + 2] - b[i]) & 255); if (steps.size > 2) return false; }
  }
  return true;
}

/** 32-bit counting sequence: each of the 4 byte lanes advances by at most two distinct steps */
function dwordProgression(b, o) {
  for (let lane = 0; lane < 4; lane++) {
    const steps = new Set();
    for (let i = o + lane; i + 4 < o + 16; i += 4) { steps.add((b[i + 4] - b[i]) & 255); if (steps.size > 2) return false; }
  }
  return true;
}

/** mostly zero bytes (10 or more of 16), e.g. small integers in 32-bit cells */
function mostlyZero(b, o) {
  let z = 0;
  for (let i = 0; i < 16; i++) if (b[o + i] === 0 && ++z >= 10) return true;
  return false;
}

/** printable ASCII that is a contiguous piece of a common alphabet/digit string */
function alphabetRun(b, o) {
  let s = '';
  for (let i = 0; i < 16; i++) { const c = b[o + i]; if (c < 0x20 || c > 0x7e) return false; s += String.fromCharCode(c); }
  return ALPHABETS.some(a => a.includes(s));
}

/** windows that are too generic to identify ROM data (they occur in any program) */
export function trivialWindow(b, o) {
  return lowEntropy(b, o) || mostlyZero(b, o) || byteProgression(b, o) || wordProgression(b, o) || dwordProgression(b, o) || alphabetRun(b, o);
}

function h16(b, o) {
  let h1 = 0x811c9dc5 | 0, h2 = 0x9e3779b9 | 0;
  for (let i = 0; i < 16; i++) { h1 = Math.imul(h1 ^ b[o + i], 16777619); h2 = Math.imul(h2 + b[o + i], 0x85ebca6b) ^ (h2 >>> 13); }
  return [h1 >>> 0, (h2 ^ h1) >>> 0];
}

/** Open-addressing hash index of every 8-byte-aligned 16-byte window of the ROM files. */
export class RomIndex {
  constructor(bits = 23) {
    this.size = 1 << bits; this.mask = this.size - 1;
    this.slotKey = new Uint32Array(this.size);   // secondary hash
    this.slotRef = new Uint32Array(this.size);   // (romIdx << 20 | off>>3) + 1 ; 0 = empty
    this.roms = []; this.indexed = 0;
  }
  add(name, data) {
    if (data.length > (1 << 23)) throw new Error('ROM file too large for index: ' + name);
    const ri = this.roms.length; this.roms.push({ name, data });
    for (let o = 0; o + 16 <= data.length; o += 8) {
      if (trivialWindow(data, o)) continue;
      const [a, b] = h16(data, o);
      let s = a & this.mask;
      while (this.slotRef[s] !== 0) { if (this.slotKey[s] === b) break; s = (s + 1) & this.mask; }
      if (this.slotRef[s] === 0) { this.slotKey[s] = b; this.slotRef[s] = ((ri << 20) | (o >> 3)) + 1; this.indexed++; }
      if (this.indexed > this.size * 0.7) throw new Error('index too full');
    }
  }
  /** first offset of buf whose 16 bytes equal an indexed ROM window, or null */
  findMatch(buf) {
    if (!this.indexed) return null;
    for (let o = 0; o + 16 <= buf.length; o++) {
      if (trivialWindow(buf, o)) continue;
      const [a, b] = h16(buf, o);
      let s = a & this.mask;
      while (this.slotRef[s] !== 0) {
        if (this.slotKey[s] === b) {
          const ref = this.slotRef[s] - 1, r = this.roms[ref >>> 20], ro = (ref & 0xfffff) << 3;
          let eq = true;
          for (let i = 0; i < 16; i++) if (r.data[ro + i] !== buf[o + i]) { eq = false; break; }
          if (eq) return { offset: o, rom: r.name, romOffset: ro };
        }
        s = (s + 1) & this.mask;
      }
    }
    return null;
  }
}
