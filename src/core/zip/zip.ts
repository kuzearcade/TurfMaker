/**
 * Minimal zip reader/writer built on fflate's raw inflate/deflate.
 * The reader parses the central directory itself so entry order, names and
 * DOS timestamps are preserved; the writer emits entries in the order given.
 */
import { inflateSync, deflateSync } from 'fflate';

export interface ZipEntry {
  name: string;
  data: Uint8Array;
  /** Modification time (local time, 2 s resolution as stored in zip). */
  date: Date;
  /** Compression method found in the source archive (0 stored, 8 deflate). */
  method: number;
  crc32: number;
}

export interface ZipArchive {
  entries: ZipEntry[];
  comment: string;
}

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

export function crc32(data: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i++) c = CRC_TABLE[(c ^ data[i]!) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function dosToDate(time: number, date: number): Date {
  const y = ((date >> 9) & 0x7f) + 1980, mo = ((date >> 5) & 0xf) - 1, d = date & 0x1f;
  const h = (time >> 11) & 0x1f, mi = (time >> 5) & 0x3f, s = (time & 0x1f) * 2;
  return new Date(y, Math.max(0, mo), Math.max(1, d), h, mi, s);
}

function dateToDos(dt: Date): { time: number; date: number } {
  const y = Math.min(Math.max(dt.getFullYear(), 1980), 2107);
  return {
    time: (dt.getHours() << 11) | (dt.getMinutes() << 5) | (dt.getSeconds() >> 1),
    date: ((y - 1980) << 9) | ((dt.getMonth() + 1) << 5) | dt.getDate(),
  };
}

const td = new TextDecoder();
const te = new TextEncoder();

export class ZipError extends Error {}

/** Read a zip from bytes or a browser File/Blob. */
export async function readZip(src: Uint8Array | Blob): Promise<ZipArchive> {
  const bytes = src instanceof Uint8Array ? src : new Uint8Array(await src.arrayBuffer());
  return readZipSync(bytes);
}

export function readZipSync(b: Uint8Array): ZipArchive {
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  // locate end of central directory
  let eocd = -1;
  for (let i = b.length - 22; i >= Math.max(0, b.length - 22 - 0xffff); i--) {
    if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new ZipError('not a zip file (no end of central directory)');
  const count = dv.getUint16(eocd + 10, true);
  const cdSize = dv.getUint32(eocd + 12, true);
  let p = dv.getUint32(eocd + 16, true);
  const commentLen = dv.getUint16(eocd + 20, true);
  if (p === 0xffffffff || count === 0xffff) throw new ZipError('zip64 archives are not supported');
  if (p + cdSize > b.length) throw new ZipError('corrupt zip (central directory out of range)');
  const comment = td.decode(b.subarray(eocd + 22, eocd + 22 + commentLen));
  const entries: ZipEntry[] = [];
  for (let n = 0; n < count; n++) {
    if (dv.getUint32(p, true) !== 0x02014b50) throw new ZipError('corrupt zip (bad central header)');
    const flags = dv.getUint16(p + 8, true);
    const method = dv.getUint16(p + 10, true);
    const time = dv.getUint16(p + 12, true), date = dv.getUint16(p + 14, true);
    const crc = dv.getUint32(p + 16, true);
    const csize = dv.getUint32(p + 20, true), usize = dv.getUint32(p + 24, true);
    const nl = dv.getUint16(p + 28, true), xl = dv.getUint16(p + 30, true), cl = dv.getUint16(p + 32, true);
    const lho = dv.getUint32(p + 42, true);
    const name = td.decode(b.subarray(p + 46, p + 46 + nl));
    p += 46 + nl + xl + cl;
    if (flags & 1) throw new ZipError('encrypted zip entries are not supported: ' + name);
    if (name.endsWith('/')) continue; // directory
    if (dv.getUint32(lho, true) !== 0x04034b50) throw new ZipError('corrupt zip (bad local header): ' + name);
    const start = lho + 30 + dv.getUint16(lho + 26, true) + dv.getUint16(lho + 28, true);
    const raw = b.subarray(start, start + csize);
    let data: Uint8Array;
    if (method === 0) data = raw.slice();
    else if (method === 8) data = inflateSync(raw, { out: new Uint8Array(usize) });
    else throw new ZipError('unsupported compression method ' + method + ' for ' + name);
    if (data.length !== usize) throw new ZipError('size mismatch for ' + name);
    if (crc32(data) !== crc) throw new ZipError('CRC mismatch for ' + name);
    entries.push({ name, data, date: dosToDate(time, date), method, crc32: crc });
  }
  return { entries, comment };
}

export interface WriteEntry {
  name: string;
  data: Uint8Array;
  date?: Date;
  /** 0 = store, 8 = deflate (default). */
  method?: number;
}

/** Write a zip (entries in the given order). Deflate level 6 by default. */
export function writeZip(entries: WriteEntry[], opts: { level?: number; comment?: string } = {}): Uint8Array {
  const level = (opts.level ?? 6) as 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9;
  const locals: Uint8Array[] = [];
  const centrals: Uint8Array[] = [];
  let offset = 0;
  const seen = new Set<string>();
  for (const e of entries) {
    if (seen.has(e.name)) throw new ZipError('duplicate entry ' + e.name);
    seen.add(e.name);
    const name = te.encode(e.name);
    const crc = crc32(e.data);
    let method = e.method ?? 8;
    let comp = method === 8 ? deflateSync(e.data, { level }) : e.data;
    if (method === 8 && comp.length >= e.data.length) { method = 0; comp = e.data; }
    const { time, date } = dateToDos(e.date ?? new Date());
    const lh = new Uint8Array(30 + name.length);
    const l = new DataView(lh.buffer);
    l.setUint32(0, 0x04034b50, true); l.setUint16(4, 20, true); l.setUint16(6, 0x0800, true);
    l.setUint16(8, method, true); l.setUint16(10, time, true); l.setUint16(12, date, true);
    l.setUint32(14, crc, true); l.setUint32(18, comp.length, true); l.setUint32(22, e.data.length, true);
    l.setUint16(26, name.length, true); l.setUint16(28, 0, true); lh.set(name, 30);
    const ch = new Uint8Array(46 + name.length);
    const c = new DataView(ch.buffer);
    c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint16(8, 0x0800, true);
    c.setUint16(10, method, true); c.setUint16(12, time, true); c.setUint16(14, date, true);
    c.setUint32(16, crc, true); c.setUint32(20, comp.length, true); c.setUint32(24, e.data.length, true);
    c.setUint16(28, name.length, true); c.setUint32(42, offset, true); ch.set(name, 46);
    locals.push(lh, comp); centrals.push(ch);
    offset += lh.length + comp.length;
  }
  const comment = te.encode(opts.comment ?? '');
  const cdSize = centrals.reduce((s, x) => s + x.length, 0);
  const eocd = new Uint8Array(22 + comment.length);
  const d = new DataView(eocd.buffer);
  d.setUint32(0, 0x06054b50, true); d.setUint16(8, entries.length, true); d.setUint16(10, entries.length, true);
  d.setUint32(12, cdSize, true); d.setUint32(16, offset, true); d.setUint16(20, comment.length, true); eocd.set(comment, 22);
  const out = new Uint8Array(offset + cdSize + eocd.length);
  let p = 0;
  for (const part of [...locals, ...centrals, eocd]) { out.set(part, p); p += part.length; }
  return out;
}
