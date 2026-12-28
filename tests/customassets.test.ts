import { medianCutPalette, quantizeTo, toIndexed, prepareImage, rgb5ToRgb8 } from '../src/core/customassets/quantize';
import { buildFrameHook, buildNoHitHook, buildTeeViewHook, buildOverlaySkipHook, overlayInsertTarget, OVERLAY_SITE, encodeOverrideTable, paletteBankFor, siteBytes, PALETTE_ALLOC, OVERLAY_LIST_INSERT } from '../src/core/customassets/patches-objects';
import { scaleIndexed, teeViewScales } from '../src/core/customassets/objects';
import { P1Image } from '../src/core/rom/p1';
import { Cpu68k, type Bus68k } from '../src/core/preview/cpu68k';
import { buildCanopyHook } from '../src/core/patches/canopy-hook';
import { addCanopySites } from './patches-synth';
import { encodePng, bytesToBase64 } from '../src/core/customassets/png-encode';
import { cactusArt, flowerBedArt } from '../src/core/customassets/art';
import { prepareObject, encodePalette, previewObject } from '../src/core/customassets/objects';
import { decodePng } from '../src/core/artgen/png';
import { createImage } from '../src/core/gfx/image';
import { modelHoleToCore, CUSTOM_NOHIT_FLAG } from '../src/core/bridge/hole-bridge';
import { emptyHole } from '../src/core/model/course';
import type { UserAsset } from '../src/core/model/asset';

const hex = (b: Uint8Array) => Array.from(b, x => x.toString(16).padStart(2, '0')).join('');

describe('custom asset quantisation', () => {
  it('keeps <= 15 colours, RGB555, transparent stays 0', () => {
    const img = createImage(20, 20);
    for (let i = 0; i < 400; i++) { const o = i * 4; img.data[o] = (i * 13) & 255; img.data[o + 1] = (i * 7) & 255; img.data[o + 2] = (i * 3) & 255; img.data[o + 3] = i % 10 === 0 ? 0 : 255; }
    const { img: ix, palette } = toIndexed(img, { dither: 'floyd-steinberg' });
    expect(palette.length).toBe(16);
    for (const c of palette) for (const v of [c.r, c.g, c.b]) expect(v).toBeGreaterThanOrEqual(0), expect(v).toBeLessThanOrEqual(31);
    for (let i = 0; i < 400; i++) { if (i % 10 === 0) expect(ix.px[i]).toBe(0); else expect(ix.px[i]).toBeGreaterThan(0); }
  });
  it('exact for images with few colours', () => {
    const img = cactusArt();
    const pal = medianCutPalette(img);
    expect(pal.length).toBeLessThanOrEqual(15);
    const { img: ix, palette } = toIndexed(img);
    const disp = palette.map(rgb5ToRgb8);
    // every opaque pixel maps to a palette colour within RGB555 rounding
    for (let i = 0; i < img.width * img.height; i++) if (img.data[i * 4 + 3]) {
      const c = disp[ix.px[i]!]!; for (let k = 0; k < 3; k++) expect(Math.abs(c[k]! - img.data[i * 4 + k]!)).toBeLessThanOrEqual(5);
    }
  });
  it('transparent colour and crop', () => {
    const img = createImage(4, 4, [255, 0, 255]);
    img.data[(1 * 4 + 1) * 4] = 10;
    const p = prepareImage(img, { transparent: '#ff00ff', crop: { x: 1, y: 1, w: 2, h: 2 } });
    expect(p.width).toBe(2); expect(p.data[3]).toBe(255); expect(p.data[7]).toBe(0);
    expect(quantizeTo(p, [[0, 0, 0], [10, 0, 255]]).px[0]).toBe(1);
  });
});

describe('PNG round trip', () => {
  it('encode -> decode is lossless', () => {
    const a = flowerBedArt();
    const b = decodePng(encodePng(a));
    expect(b.width).toBe(a.width); expect(Array.from(b.data)).toEqual(Array.from(a.data));
  });
});

describe('patch code', () => {
  it('no-hit hook and site call encode as specified', () => {
    expect(hex(buildNoHitHook(0x100))).toBe('7600' + '082900070001' + '6602' + '1611' + 'e54b' + '4e75');
    expect(hex(siteBytes(0x3100, 0x0ca9a0).bytes)).toBe('4eb9000ca9a0');
  });
  // a full set of four courses has over 2000 objects: walking the list made the watchdog reset the machine
  it.each([1, 2, 3, 4, 5, 13, 2001, 3240])('the hooks find each of %i records quickly, miss all others and stay inside the table', count => {
    const TABLE = 0x20000, HOOK = 0x1000, ACTOR = 0x9000, LADDER = 0x60000, RET = 0x500;
    const recs = Array.from({ length: count }, (_, i) => 0x30000 + 6 * i + (i > count / 2 ? 0x4000 : 0));
    const order = [...recs].sort((a, b) => (a * 7919) % 10007 - (b * 7919) % 10007);
    const bytes = encodeOverrideTable(order.map(r => ({ record: r, frame: LADDER, bank: r % 1000 })));
    const m = new Uint8Array(0x100000); let outside = 0;
    const bus: Bus68k = {
      r8: a => m[a]!, w8: (a, v) => { m[a] = v; }, w16: (a, v) => { m[a] = v >> 8; m[a + 1] = v; },
      r16: a => { if (a >= TABLE - 64 && a < TABLE + bytes.length + 64 && (a < TABLE || a >= TABLE + bytes.length)) outside++; return (m[a]! << 8) | m[a + 1]!; },
    };
    m.set(bytes, TABLE); bus.w16(PALETTE_ALLOC, 0x4e75); bus.w16(OVERLAY_LIST_INSERT, 0x4e75);
    // ladder: near frame up to distance 10, then a far one
    bus.w16(LADDER + 2, 0x1111); bus.w16(LADDER + 6, 10); bus.w16(LADDER + 10, 0x2222); bus.w16(LADDER + 14, 0x7fff);
    const run = (code: Uint8Array, record: number) => {
      m.set(code, HOOK); bus.w16(ACTOR + 0x40, record >>> 16); bus.w16(ACTOR + 0x42, record); bus.w16(ACTOR + 0x4c, 50);
      bus.w16(ACTOR + 0x2c, 0); bus.w16(ACTOR + 0x2e, 0);
      const cpu = new Cpu68k(bus); cpu.a[7] = 0x8000; cpu.a[6] = ACTOR; cpu.d[1] = 0x55; cpu.d[2] = 0x66; cpu.pc = HOOK;
      bus.w16(0x8000, 0); bus.w16(0x8002, RET);
      let steps = 0, inserted = false;
      cpu.hook = pc => { steps++; inserted ||= pc === OVERLAY_LIST_INSERT; return pc === RET || pc === RET + 4; };
      cpu.run(2000);
      expect(cpu.d[2]).toBe(0x66); expect(cpu.a[7]).toBe(0x8004); expect(steps).toBeLessThan(120);
      return { skip: cpu.pc - RET, bank: cpu.d[1], frame: cpu.r32(ACTOR + 0x2c), inserted };
    };
    const t = { addr: TABLE, count }, frame = buildFrameHook(HOOK, t), tee = buildTeeViewHook(HOOK, t), over = buildOverlaySkipHook(HOOK, t);
    for (const r of recs) {
      expect(run(frame, r)).toMatchObject({ bank: r % 1000, frame: LADDER, skip: 0 });
      expect(run(tee, r)).toMatchObject({ bank: r % 1000, frame: 0x2222, skip: 4 });
      expect(run(over, r).inserted).toBe(false);
    }
    for (const r of [0, recs[0]! - 6, recs[0]! + 2, recs[count >> 1]! + 2, recs[count - 1]! + 6, 0xfffff0]) {
      expect(run(frame, r)).toMatchObject({ bank: 0x55, frame: 0, skip: 0 });
      expect(run(tee, r)).toMatchObject({ bank: 0x55, frame: 0, skip: 0 });
      expect(run(over, r).inserted).toBe(true);
    }
    expect(outside).toBe(0);
  });
  it('overlay hook goes on to the canopy patch when that is installed', () => {
    const p = P1Image.fromFile(new Uint8Array(0x200000)); addCanopySites(p);
    expect(overlayInsertTarget(p)).toBe(0x80b36);
    const canopy = buildCanopyHook(0xcb000);
    for (const s of canopy.sites) p.write(s.addr, s.bytes);
    const insert = canopy.labels.get('insert')!;
    expect(overlayInsertTarget(p)).toBe(insert);
    const hook = buildOverlaySkipHook(0x100, { addr: 0x0caa00, count: 3 }, overlayInsertTarget(p));
    expect(hex(hook).slice(-12)).toBe('4ef9' + insert.toString(16).padStart(8, '0'));
    p.w16(OVERLAY_SITE, 0x4e71);
    expect(() => overlayInsertTarget(p)).toThrow();
  });
  it('override table and palette bank', () => {
    expect(hex(encodeOverrideTable([{ record: 0x20000, frame: 0xca000, bank: 0x1234 }]))).toBe('00020000' + '000ca000' + '1234');
    expect(() => encodeOverrideTable([1, 1].map(() => ({ record: 0x20000, frame: 0, bank: 0 })))).toThrow();
    expect(paletteBankFor(0xad730 + 64 * 1000)).toBe(1000);
    expect(() => paletteBankFor(0xad730 + 3)).toThrow();
    expect(() => paletteBankFor(0x1000)).toThrow();
    expect(encodePalette([{ r: 31, g: 1, b: 2 }]).slice(0, 4)).toEqual(new Uint8Array([31, 1, 2, 0]));
  });
});

describe('3D view frames', () => {
  it('scales indexed pictures with nearest neighbour', () => {
    const img = { width: 2, height: 2, px: new Uint8Array([1, 2, 3, 4]) };
    const b = scaleIndexed(img, 2);
    expect(b.width).toBe(4); expect(Array.from(b.px.slice(0, 4))).toEqual([1, 1, 2, 2]);
    expect(scaleIndexed(img, 0.5).px[0]).toBe(4);
  });
  it('snaps ladder scales to a few steps and caps them', () => {
    const ladder = [300, 200, 100, 50, 25, 10].map((top, i) => ({ frame: 0, threshold: i, top }));
    const { scales, pick } = teeViewScales(ladder, 50, 4);
    expect(scales[pick[0]!]).toBe(4); expect(scales[pick[1]!]).toBe(4);
    expect(scales[pick[2]!]).toBeCloseTo(2); expect(scales[pick[3]!]).toBeCloseTo(1);
    expect(new Set(pick).size).toBeLessThanOrEqual(scales.length);
  });
});

describe('custom objects', () => {
  const asset = (kind: 'obstacle' | 'decoration'): UserAsset => ({
    id: 'cactus', name: 'Cactus', author: 't', licence: 'CC0-1.0', kind: 'object',
    behaviour: { kind, gameType: 0x0a }, anchor: { x: 16, y: 46 }, dither: 'none',
    frames: [{ png: bytesToBase64(encodePng(cactusArt())), durationFrames: 1 }],
  });
  it('prepares and previews', () => {
    const o = prepareObject(asset('obstacle'));
    expect(o.gameType).toBe(0x0a); expect(o.decoration).toBe(false);
    const p = previewObject(o);
    expect(p.width).toBe(32); expect(p.data[3]).toBe(0);
  });
  it('bridge maps user assets to records with behaviour', () => {
    const h = emptyHole(1, 8, 8);
    h.pins.push({ x: 20, y: 20 }); h.tee = { x: 40, y: 100 };
    h.objects.push({ asset: 'user:cactus', flags: 0, x: 50, y: 60 }, { asset: 'user:beds', flags: 0, x: 70, y: 80 });
    expect(() => modelHoleToCore(h)).toThrow(/custom object/);
    const core = modelHoleToCore(h, { customObject: id => id === 'user:cactus' ? { gameType: 0x0a, decoration: false } : { gameType: 4, decoration: true } });
    const c = core.objects.filter(o => o.custom);
    expect(c.map(o => [o.type, o.flags & CUSTOM_NOHIT_FLAG, o.custom])).toEqual([[0x0a, 0, 'user:cactus'], [4, CUSTOM_NOHIT_FLAG, 'user:beds']]);
  });
});
