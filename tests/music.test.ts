// Music import: MIDI reader, arranging, encoding, installing into a synthetic sound ROM. No game data.
import { parseMidi, writeMidi, MidiError } from '../src/core/music/midi';
import { arrange } from '../src/core/music/arrange';
import { encodeSong, playChannel } from '../src/core/music/sequence';
import { installSongs, M1, MUSIC_SPACE, SLEIGH_AT, V4_BASE } from '../src/core/music/install';
import { encodeMusic, isMusicAsset, newMusicAsset } from '../src/core/music/model';
import { PATCH_IDS, patchForProgram, PATCHES, encodePatch, type FmPatch } from '../src/core/music/voices';
import { renderPreview } from '../src/core/music/preview';
import { bytesToBase64 } from '../src/core/customassets/png-encode';
import { assetFromXml, assetToXml } from '../src/core/xml/asset-xml';
import { courseFromXml, courseToXml } from '../src/core/xml/course-xml';
import { emptyCourse } from '../src/core/model/course';
import { AssetLibrary, MemoryKV } from '../src/core/library';
import { courseAssetRefs } from '../src/ui/custom-assets';
import { buildSongHook, checkSongSite, SONG_HOOK_SIZE, SONG_SITE } from '../src/core/patches';
import { P1Image } from '../src/core/rom/p1';

const line = (n: number, pitch = 60, d = 1) => Array.from({ length: n }, (_, i) => ({ t: i * d, d: d * 0.9, pitch: pitch + (i % 5), vel: 100 }));
const tune = (o: { loopEnd?: number; tracks?: number; bpm?: number } = {}) => writeMidi({ bpm: o.bpm ?? 120, bar: [4, 4], loopEnd: o.loopEnd ?? 16, tracks: [
  ...Array.from({ length: o.tracks ?? 2 }, (_, i) => ({ name: 'T' + i, channel: i % 9, program: i ? 32 : 73, notes: line(16, i ? 40 : 72) })),
  { name: 'Drums', channel: 9, notes: [{ t: 0, d: .2, pitch: 36, vel: 100 }, { t: 1, d: .2, pitch: 83, vel: 100 }] }] }, 96);
/** Our own stand-in with the layout the installer checks. */
function soundRom(): Uint8Array {
  const m = new Uint8Array(M1.size); const rec = (p: number, a: number) => m.set([a & 255, (a >> 8) & 255, a >> 16, 0], p);
  rec(M1.voiceRecord, M1.voiceTable); rec(M1.songRecord, 0x7000);
  for (const g of [3, 4, 7]) for (let i = 0; i < 128; i++) rec(M1.voiceTable + g * 512 + 4 * i, 0x6f00);
  for (let i = 0; i < 20; i++) rec(0x7000 + 4 * i, 0x9000 + i);
  for (let i = 0; i < 256; i++) m[M1.tempoTable + i] = i;
  for (const [a, b] of M1.free) m.fill(0xff, a, b);
  return m;
}
const asset = (over = {}) => newMusicAsset({ id: 'tune', name: 'Tune', midi: bytesToBase64(tune()), author: 'Me', licence: 'CC0-1.0', ...over });

describe('MIDI files', () => {
  it('reads back what it writes: notes, tempo, names, drums, loop end', () => {
    const m = parseMidi(tune());
    expect(m.parts.map(p => [p.name, p.drums, p.notes.length])).toEqual([['T0', false, 16], ['T1', false, 16], ['Drums', true, 2]]);
    expect(Math.round(m.tempos[0]!.bpm)).toBe(120); expect(m.bar).toBe(4); expect(m.loopEnd).toBe(16);
    expect(m.parts[0]!.notes[1]).toMatchObject({ t: 1, pitch: 73, vel: 100, program: 73 });
  });
  it('refuses other files with a readable message', () => {
    expect(() => parseMidi(new Uint8Array([0x49, 0x44, 0x33, 4]))).toThrow(MidiError);
    expect(() => parseMidi(tune().slice(0, 80))).toThrow(/cut off|damaged/);
    const f2 = tune(); f2[9] = 2; expect(() => parseMidi(f2)).toThrow(/format 2/);
    const smpte = tune(); smpte[12] = 0xe7; expect(() => parseMidi(smpte)).toThrow(/SMPTE/);
  });
  it('survives damaged data without hanging', () => {
    for (let k = 14; k < 200; k += 3) { const b = tune(); b[k] = b[k]! ^ 0xff; try { arrange(parseMidi(b)); } catch (e) { expect(e).toBeInstanceOf(Error); } }
  });
});

describe('arranging and encoding', () => {
  it('maps instruments and drums and keeps length and tempo', () => {
    const a = arrange(parseMidi(tune()));
    expect(a.channels.flatMap(c => [...new Set(c.notes.map(n => n.patch))])).toEqual(['flute', 'bass', 'drums', 'sleigh']);
    expect([a.ppq, Math.round(a.rate), a.length]).toEqual([48, 96, 16 * 48]); expect(a.warnings).toEqual([]);
    const s = arrange(parseMidi(tune()), { tempo: 200, parts: [{ part: 0, patch: 'harp', octave: -1 }, { part: 1, patch: 'off' }] });
    expect(s.channels.map(c => c.notes[0]!.patch)).toEqual(['harp', 'drums']); expect(s.channels[0]!.notes[0]!.pitch).toBe(60);
    expect(s.length / s.rate).toBeCloseTo(a.length / a.rate / 2, 1);
  });
  it('never asks for more voices than there are', () => {
    const a = arrange(parseMidi(tune({ tracks: 9 })));
    const on: Record<string, number> = { fm: 0, ssg: 0 };
    for (const c of a.channels) { const t = PATCHES[c.notes[0]!.patch].type; if (t in on) on[t] = on[t]! + c.notes.filter(n => n.t <= 10 && n.t + n.len > 10).length; }
    expect(on['fm']).toBeLessThanOrEqual(4); expect(on['ssg']).toBeLessThanOrEqual(3); expect(a.warnings.join()).toMatch(/left out/);
  });
  it('reads back note for note, also with shared passages, and loops', () => {
    const a = arrange(parseMidi(tune())), e = encodeSong(a);
    e.entries.forEach((x, i) => {
      const once = playChannel(e.bytes, x.at, a.length).notes, twice = playChannel(e.bytes, x.at, 2 * a.length).notes;
      expect(once.map(n => [n.t, n.pitch, n.len])).toEqual(a.channels[i]!.notes.map(n => [n.t, n.pitch, n.len]));
      expect(twice.length).toBe(2 * once.length); expect(twice[once.length]!.t).toBe(a.length + once[0]!.t);
    });
    const end = encodeSong(arrange(parseMidi(tune()), { loop: false }));
    expect(playChannel(end.bytes, end.entries[0]!.at, 5000).notes.length).toBe(16);
  });
  it('has a definition for every instrument and General MIDI program', () => {
    for (let p = 0; p < 128; p++) expect(PATCH_IDS).toContain(patchForProgram(p));
    for (const id of PATCH_IDS) if (['fm', 'ssg'].includes(PATCHES[id].type)) expect(encodePatch(PATCHES[id] as FmPatch).length, id).toBeGreaterThan(20);
  });
  it('renders a preview without overflow', () => {
    const r = renderPreview(arrange(parseMidi(tune())), 8000); let peak = 0; for (const x of r.left) { if (!Number.isFinite(x)) throw new Error('not a number'); peak = Math.max(peak, Math.abs(x)); }
    expect(peak).toBeGreaterThan(0.2); expect(peak).toBeLessThanOrEqual(1);
  });
});

describe('installing into the sound program', () => {
  it('appends songs, keeps the old table entries and uses free space only', () => {
    const m = soundRom(), before = m.slice(), v4 = new Uint8Array(0x200000).fill(0xff), songs = [encodeMusic(asset()).song, encodeMusic(asset({ settings: { tempo: 80 } })).song];
    const r = installSongs(m, () => v4, songs);
    expect(r.requests).toEqual([0x34, 0x35]); expect(r.used).toBeLessThan(MUSIC_SPACE);
    const rec = (p: number) => (m[p + 2]! & 1) * 0x10000 + (m[p]! | m[p + 1]! << 8), table = rec(M1.songRecord);
    for (let i = 0; i < 80; i++) expect(m[table + i]).toBe(before[0x7000 + i]);
    // the first channel of the new song reads back from its final place
    const list = rec(table + 4 * 20), at = rec(list + 1);
    expect(playChannel(m, at, 768).notes.length).toBe(16);
    const spare = (i: number) => [3, 4, 7].some(g => i >= M1.voiceTable + g * 512 && i < M1.voiceTable + g * 512 + 512), free = (i: number) => M1.free.some(([a, b]) => i >= a && i < b);
    for (let i = 0; i < m.length; i++) if (m[i] !== before[i] && !spare(i) && !free(i) && !(i >= M1.songRecord && i < M1.songRecord + 4)) throw new Error('changed 0x' + i.toString(16));
    expect(v4[SLEIGH_AT - V4_BASE]).not.toBe(0xff);
  });
  it('refuses an unknown sound program and songs that do not fit', () => {
    const v4 = () => new Uint8Array(0x200000).fill(0xff), s = encodeMusic(asset()).song;
    const used = soundRom(); used[0x1c100] = 0; expect(() => installSongs(used, v4, [s])).toThrow(/free space/);
    expect(() => installSongs(soundRom(), v4, [{ ...s, bytes: new Uint8Array(17000) }])).toThrow(/not enough room/);
  });
  it('builds the per-hole routine only over the expected instructions', () => {
    const p = P1Image.fromFile(new Uint8Array(0x200000)); expect(() => checkSongSite(p)).toThrow(/patch site/);
    [0x3039, 0x0010, 0xd4b8, 0xd040, 0x303b, 0x000a].forEach((w, i) => p.w16(SONG_SITE + 2 * i, w)); expect(() => checkSongSite(p)).not.toThrow();
    const h = buildSongHook(0x2f0000, Array.from({ length: 128 }, (_, i) => 0x100 + i));
    expect(h.bytes.length).toBe(SONG_HOOK_SIZE); expect([h.bytes[SONG_HOOK_SIZE - 2], h.bytes[SONG_HOOK_SIZE - 1]]).toEqual([1, 0x7f]); expect(h.site.bytes.length).toBe(12);
  });
});

describe('songs in files and the library', () => {
  it('round-trips the asset with its settings', () => {
    const a = asset({ settings: { loop: false, tempo: 90, parts: [{ part: 0, patch: 'celesta', volume: 80, octave: 1 }, { part: 1, patch: 'off' }] }, source: 'https://example.org/a' });
    const b = assetFromXml(assetToXml(a)); expect(b).toEqual(a); expect(isMusicAsset(b)).toBe(true);
  });
  it('round-trips course and hole songs and lists them as used assets', () => {
    const c = emptyCourse('2026-12-24T00:00:00.000Z'); c.themes = { song: 'user:tune' }; c.holes[2]!.song = 'pack:p/other';
    const x = courseToXml(c), b = courseFromXml(x); expect(courseToXml(b)).toBe(x);
    expect(b.themes!.song).toBe('user:tune'); expect(b.holes[2]!.song).toBe('pack:p/other');
    expect([...courseAssetRefs(b)].sort()).toEqual(['pack:p/other', 'user:tune']);
  });
  it('is accepted by the library, a broken file is not', async () => {
    const lib = await new AssetLibrary(new MemoryKV()).load();
    await lib.save(asset()); expect(lib.resolve('user:tune')?.kind).toBe('music');
    await expect(lib.save(asset({ id: 'bad', midi: bytesToBase64(new Uint8Array(30)) }))).rejects.toThrow();
  });
});
