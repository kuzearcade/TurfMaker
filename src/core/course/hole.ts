import type { P1Image } from '../rom/p1';
import type { Hole, HoleLayout, HoleObject, CupGridPoint, MarkerEntry, PinPosition } from './types';
import { decodeRle, encodeRle } from './rle';

/**
 * Hole data block layout (all big-endian, pointers are absolute CPU addresses):
 *   +0x00 u8  flags
 *   +0x01 u8  par
 *   +0x02 u32 -> pin positions (8 x {u16 x, u16 y})
 *   +0x06 u32 -> object list (6-byte records, ended by word 0xFFFF)
 *   +0x0A u32 -> marker list (4-byte records, ended by word 0xFFFF)
 *   +0x0E u32 -> cup-grid list (4-byte records, ended by two zero words)
 *   +0x12 u16 width (columns), +0x14 u16 height (rows)
 *   +0x16      RLE terrain map
 * In every original block the parts follow in this order: header, RLE, objects, cup grid, markers, pins.
 * serializeHole writes the same order.
 */
export const HOLE_HEADER_SIZE = 0x16;
export const PIN_COUNT = 8;
export const OBJECT_RECORD_SIZE = 6;

function be16(b: Uint8Array, i: number): number { return (b[i]! << 8) | b[i + 1]!; }

export function parseHole(p1: P1Image, addr: number): { hole: Hole; layout: HoleLayout } {
  const flags = p1.u8(addr);
  const par = p1.u8(addr + 1);
  const pinsPtr = p1.u32(addr + 2);
  const objPtr = p1.u32(addr + 6);
  const markerPtr = p1.u32(addr + 0x0a);
  const cupPtr = p1.u32(addr + 0x0e);
  const width = p1.u16(addr + 0x12);
  const height = p1.u16(addr + 0x14);

  const rleAddr = addr + HOLE_HEADER_SIZE;
  const { values, bytesRead } = decodeRle(p1.bytes, p1.index(rleAddr), width * height);
  if (values.length !== width * height) throw new Error('hole @0x' + addr.toString(16) + ': map decodes to ' + values.length + ' cells, expected ' + width * height);

  const objects: HoleObject[] = [];
  let o = objPtr;
  while (p1.u8(o) < 0x80) {
    objects.push({ type: p1.u8(o), flags: p1.u8(o + 1), x: p1.u16(o + 2), y: p1.u16(o + 4) });
    o += OBJECT_RECORD_SIZE;
  }
  const objEnd = o + 2;

  const cupGrid: CupGridPoint[] = [];
  let c = cupPtr;
  while (p1.u16(c) !== 0) {
    const y = p1.u16(c + 2);
    cupGrid.push({ x: p1.u16(c), y: y & 0x7fff, flag: (y & 0x8000) !== 0 });
    c += 4;
  }
  const cupEnd = c + 4;

  const markers: MarkerEntry[] = [];
  let m = markerPtr;
  while (p1.u16(m) !== 0xffff) { markers.push({ a: p1.u16(m), b: p1.u16(m + 2) }); m += 4; }
  const markerEnd = m + 2;

  const pins: PinPosition[] = [];
  for (let i = 0; i < PIN_COUNT; i++) pins.push({ x: p1.u16(pinsPtr + 4 * i), y: p1.u16(pinsPtr + 4 * i + 2) });
  const pinsEnd = pinsPtr + 4 * PIN_COUNT;

  const end = Math.max(rleAddr + bytesRead, objEnd, cupEnd, markerEnd, pinsEnd);
  return {
    hole: { flags, par, width, height, map: values, objects, cupGrid, markers, pins },
    layout: { start: addr, rle: rleAddr, objects: objPtr, cupGrid: cupPtr, markers: markerPtr, pins: pinsPtr, end },
  };
}

/** Byte size serializeHole will produce. */
export function holeBlockSize(hole: Hole): number {
  return HOLE_HEADER_SIZE + encodeRle(hole.map).length + hole.objects.length * 6 + 2 + hole.cupGrid.length * 4 + 4 + hole.markers.length * 4 + 2 + PIN_COUNT * 4;
}

/** Serialise a hole into a block that will live at CPU address base. Even-aligned base required. */
export function serializeHole(hole: Hole, base: number): Uint8Array {
  if (base & 1) throw new RangeError('hole block must be word aligned');
  if (hole.map.length !== hole.width * hole.height) throw new Error('map size does not match width*height');
  if (hole.pins.length !== PIN_COUNT) throw new Error('a hole needs exactly 8 pin positions');
  const rle = encodeRle(hole.map);
  const size = holeBlockSize(hole);
  const out = new Uint8Array(size);
  const dv = new DataView(out.buffer);
  let p = HOLE_HEADER_SIZE;
  out.set(rle, p); p += rle.length;
  const objAddr = base + p;
  for (const ob of hole.objects) {
    if (ob.type < 0 || ob.type > 0x7f) throw new RangeError('object type out of range: ' + ob.type);
    out[p] = ob.type; out[p + 1] = ob.flags & 0xff; dv.setUint16(p + 2, ob.x); dv.setUint16(p + 4, ob.y); p += 6;
  }
  dv.setUint16(p, 0xffff); p += 2;
  const cupAddr = base + p;
  for (const cg of hole.cupGrid) {
    if (cg.x === 0) throw new RangeError('cup-grid x of 0 would end the list');
    dv.setUint16(p, cg.x); dv.setUint16(p + 2, (cg.y & 0x7fff) | (cg.flag ? 0x8000 : 0)); p += 4;
  }
  dv.setUint32(p, 0); p += 4;
  const markerAddr = base + p;
  for (const mk of hole.markers) {
    if (mk.a === 0xffff) throw new RangeError('marker value 0xFFFF would end the list');
    dv.setUint16(p, mk.a); dv.setUint16(p + 2, mk.b); p += 4;
  }
  dv.setUint16(p, 0xffff); p += 2;
  const pinAddr = base + p;
  for (const pin of hole.pins) { dv.setUint16(p, pin.x); dv.setUint16(p + 2, pin.y); p += 4; }
  if (p !== size) throw new Error('internal size mismatch');
  out[0] = hole.flags & 0xff; out[1] = hole.par & 0xff;
  dv.setUint32(2, pinAddr); dv.setUint32(6, objAddr); dv.setUint32(0x0a, markerAddr); dv.setUint32(0x0e, cupAddr);
  dv.setUint16(0x12, hole.width); dv.setUint16(0x14, hole.height);
  return out;
}

/** Parse a block from a standalone byte buffer that would sit at CPU address base (used by tests and export checks). */
export function parseHoleBytes(bytes: Uint8Array, base: number): Hole {
  const fake = {
    u8: (a: number) => bytes[a - base]!,
    u16: (a: number) => be16(bytes, a - base),
    u32: (a: number) => ((be16(bytes, a - base) << 16) | be16(bytes, a - base + 2)) >>> 0,
    index: (a: number) => a - base,
    bytes,
  } as unknown as P1Image;
  return parseHole(fake, base).hole;
}
