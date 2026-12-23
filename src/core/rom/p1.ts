/**
 * Neo Turf Masters P1 program ROM (200-p1.p1, 2 MiB) addressing.
 *
 * On disk: file [0x000000,0x100000) is the banked half (CPU 0x200000-0x2FFFFF),
 * file [0x100000,0x200000) is the fixed half (CPU 0x000000-0x0FFFFF), and every
 * 16-bit word is byte-swapped relative to 68000 (big-endian) order.
 *
 * P1Image keeps a CPU-ordered, big-endian copy so parsers can use CPU addresses,
 * and converts back to the on-disk layout for export.
 */
export const P1_SIZE = 0x200000;

/** CPU address -> offset in the on-disk file (before word swap). */
export function cpuToFile(cpu: number): number {
  if (cpu >= 0 && cpu < 0x100000) return cpu + 0x100000;
  if (cpu >= 0x200000 && cpu < 0x300000) return cpu - 0x200000;
  throw new RangeError('CPU address not in P-ROM: 0x' + cpu.toString(16));
}

/** On-disk file offset -> CPU address. */
export function fileToCpu(off: number): number {
  if (off >= 0x100000 && off < 0x200000) return off - 0x100000;
  if (off >= 0 && off < 0x100000) return off + 0x200000;
  throw new RangeError('file offset out of range: 0x' + off.toString(16));
}

/** Swap bytes of every 16-bit word (in place). */
export function swapWords(buf: Uint8Array): Uint8Array {
  for (let i = 0; i + 1 < buf.length; i += 2) {
    const t = buf[i]!; buf[i] = buf[i + 1]!; buf[i + 1] = t;
  }
  return buf;
}

/**
 * CPU-ordered view of P1. Internal layout: index = CPU address for the fixed half
 * (0x000000-0x0FFFFF) and CPU address - 0x100000 for the banked half
 * (0x200000-0x2FFFFF -> 0x100000-0x1FFFFF). Bytes are big-endian (68000 order).
 */
export class P1Image {
  readonly bytes: Uint8Array;

  private constructor(bytes: Uint8Array) { this.bytes = bytes; }

  /** Build from the on-disk 200-p1.p1 contents (not modified). */
  static fromFile(file: Uint8Array): P1Image {
    if (file.length !== P1_SIZE) throw new Error('200-p1.p1 must be 2 MiB, got ' + file.length);
    const out = new Uint8Array(P1_SIZE);
    out.set(file.subarray(0x100000, 0x200000), 0);      // fixed -> CPU 0x000000
    out.set(file.subarray(0x000000, 0x100000), 0x100000); // banked -> CPU 0x200000
    swapWords(out);
    return new P1Image(out);
  }

  /** Back to the on-disk layout (new buffer). */
  toFile(): Uint8Array {
    const cpu = this.bytes.slice();
    swapWords(cpu);
    const out = new Uint8Array(P1_SIZE);
    out.set(cpu.subarray(0, 0x100000), 0x100000);
    out.set(cpu.subarray(0x100000, 0x200000), 0);
    return out;
  }

  clone(): P1Image { return new P1Image(this.bytes.slice()); }

  index(cpu: number): number {
    if (cpu >= 0 && cpu < 0x100000) return cpu;
    if (cpu >= 0x200000 && cpu < 0x300000) return cpu - 0x100000;
    throw new RangeError('CPU address not in P-ROM: 0x' + cpu.toString(16));
  }

  u8(cpu: number): number { return this.bytes[this.index(cpu)]!; }
  s8(cpu: number): number { const v = this.u8(cpu); return v & 0x80 ? v - 0x100 : v; }
  u16(cpu: number): number { const i = this.index(cpu); return (this.bytes[i]! << 8) | this.bytes[i + 1]!; }
  s16(cpu: number): number { const v = this.u16(cpu); return v & 0x8000 ? v - 0x10000 : v; }
  u32(cpu: number): number { return ((this.u16(cpu) << 16) | this.u16(cpu + 2)) >>> 0; }
  s32(cpu: number): number { return this.u32(cpu) | 0; }
  slice(cpu: number, len: number): Uint8Array { const i = this.index(cpu); return this.bytes.slice(i, i + len); }

  w8(cpu: number, v: number): void { this.bytes[this.index(cpu)] = v & 0xff; }
  w16(cpu: number, v: number): void { const i = this.index(cpu); this.bytes[i] = (v >> 8) & 0xff; this.bytes[i + 1] = v & 0xff; }
  w32(cpu: number, v: number): void { this.w16(cpu, (v >>> 16) & 0xffff); this.w16(cpu + 2, v & 0xffff); }
  write(cpu: number, data: Uint8Array): void { this.bytes.set(data, this.index(cpu)); }
}
