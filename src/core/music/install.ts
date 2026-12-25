/**
 * Adds songs to the sound program (200-m1.m1) and, when used, our sleigh bell sample to 200-v4.v4.
 * Nothing the game uses is overwritten: the song table moves to free space with the old entries copied, new
 * instruments go into three groups of the instrument table that only hold one filler entry.
 * Layout facts and evidence: docs/format/music.md.
 */
import { encodePatch, patchOf, type FmPatch, type PatchId, type SsgPatch } from './voices';
import type { EncodedSong } from './sequence';
import { SLEIGH_PITCH } from './arrange';
import { sleighSample } from './sleigh';

export class MusicInstallError extends Error {}
export const M1 = {
  size: 0x20000, voiceRecord: 0x80, songRecord: 0x84, voiceTable: 0x57a1, songs: 20, tempoTable: 0x4b84, tempos: 256,
  /** free space at the end of the file, split where the sound CPU's 16 KiB window ends */
  free: [[0x1b400, 0x1c000], [0x1c000, 0x20000]] as const,
} as const;
/** groups 3, 4 and 7 of the instrument table (128 entries each) */
const GROUP = 7, ENTRIES = 32, SPARE_GROUPS = [3, 4, 7];
const groupAddr = (g: number) => M1.voiceTable + g * 512;
const DEF_ROOM: [number, number][] = [[groupAddr(3), groupAddr(5)], [groupAddr(GROUP) + 4 * ENTRIES, groupAddr(GROUP) + 512]];
/** the game's own drum kit */
const GAME_DRUMS = { index: 118, group: 1 };
/** where the sleigh bells go in the sample ROMs (byte address; 200-v4 starts at 0x600000) */
export const SLEIGH_AT = 0x728000, V4_BASE = 0x600000;
/** song request numbers: 0x20 + song */
export const SONG_REQUEST = 0x20;
export const MUSIC_SPACE = M1.free.reduce((n, [a, b]) => n + b - a, 0);

export interface InstalledMusic { /** request number to send for each song */ requests: number[]; used: number; total: number; instruments: number }

export function installSongs(m1: Uint8Array, v4: () => Uint8Array, songs: EncodedSong[]): InstalledMusic {
  const bad = (what: string) => new MusicInstallError('the sound program does not look like the original (' + what + '); music needs an unmodified 200-m1.m1');
  if (m1.length !== M1.size) throw bad('size');
  const record = (p: number) => (m1[p + 2]! & 1) * 0x10000 + (m1[p]! | m1[p + 1]! << 8);
  const putRecord = (b: Uint8Array, p: number, addr: number) => { b[p] = addr & 255; b[p + 1] = (addr >> 8) & 255; b[p + 2] = addr >> 16; b[p + 3] = 0; };
  if (record(M1.voiceRecord) !== M1.voiceTable) throw bad('instrument table');
  const table = record(M1.songRecord);
  for (const g of SPARE_GROUPS) for (let i = 1; i < 128; i++) for (let k = 0; k < 4; k++) if (m1[groupAddr(g) + 4 * i + k] !== m1[groupAddr(g) + k]) throw bad('spare instruments');
  for (const [a, b] of M1.free) for (let i = a; i < b; i++) if (m1[i] !== 0xff) throw bad('free space');
  if (!songs.length) return { requests: [], used: 0, total: MUSIC_SPACE, instruments: 0 };

  // nearest tempo step
  const tempo = (rate: number) => { let best = 0, d = Infinity; for (let i = 0; i < M1.tempos; i++) { const r = 166.8335 * ((m1[M1.tempoTable + i]! ^ 0x80) + 1) / 256, e = Math.abs(r - rate); if (e < d) { d = e; best = i; } } return best; };

  // instruments
  const ids = [...new Set(songs.flatMap(s => s.patches))].filter(p => p !== 'drums');
  if (ids.length > ENTRIES) throw new MusicInstallError('too many different instruments');
  const room = DEF_ROOM.map(r => [...r] as [number, number]), number = new Map<PatchId, [number, number]>([['drums', [GAME_DRUMS.index, GAME_DRUMS.group]]]);
  ids.forEach((id, i) => {
    const p = patchOf(id);
    let def: Uint8Array;
    if (p.type === 'sleigh') {
      const s = sleighSample(), rom = v4(), at = SLEIGH_AT - V4_BASE;
      for (let k = 0; k < s.length; k++) if (rom[at + k] !== 0xff && rom[at + k] !== s[k]) throw new MusicInstallError('200-v4.v4 has no free space for the sleigh bells');
      rom.set(s, at);
      // a kit with one drum: header, its base note, a one-entry map, then the sample's first and last page
      def = new Uint8Array(23); def[0] = 2; def[1] = 0xff; def[16] = SLEIGH_PITCH; def[17] = 0;
      const page = SLEIGH_AT >> 8, end = page + s.length / 256 - 1;
      def.set([0, page & 255, page >> 8, end & 255, end >> 8], 18);
    } else if (p.type === 'drums') return;
    else def = encodePatch(p as FmPatch | SsgPatch);
    const r = room.find(x => x[1] - x[0] >= def.length);
    if (!r) throw new MusicInstallError('the songs use too many different instruments (about 28 fit)');
    const at = r[0]; r[0] += def.length;
    if (p.type === 'sleigh') putRecord(def, 12, at + 18);
    m1.set(def, at); putRecord(m1, groupAddr(GROUP) + 4 * i, at); number.set(id, [i, GROUP]);
  });

  // song data: biggest first, each inside one window; then the song lists and the longer song table
  const free = M1.free.map(r => [...r] as [number, number]);
  let used = 0;
  const alloc = (n: number, what: string) => {
    const r = free.filter(x => x[1] - x[0] >= n).sort((a, b) => (a[1] - a[0]) - (b[1] - b[0]))[0];
    if (!r) throw new MusicInstallError('not enough room for ' + what + ' (' + n + ' bytes; ' + free.reduce((s, x) => s + x[1] - x[0], 0) + ' of ' + MUSIC_SPACE + ' bytes are left)');
    const at = r[0]; r[0] += n; used += n; return at;
  };
  const newTable = alloc(4 * (M1.songs + songs.length), 'the song table');
  const lists = songs.map(s => alloc(1 + 5 * s.entries.length + 5, 'a song list'));
  const where = new Array<number>(songs.length);
  [...songs.keys()].sort((a, b) => songs[b]!.bytes.length - songs[a]!.bytes.length).forEach(i => { where[i] = alloc(songs[i]!.bytes.length, 'song ' + (i + 1)); });
  m1.set(m1.slice(table, table + 4 * M1.songs), newTable);
  songs.forEach((s, i) => {
    const b = s.bytes.slice();
    for (const f of s.fix) { const [n, g] = number.get(f.patch)!; b[f.at] = n; b[f.at + 1] = g; }
    m1.set(b, where[i]!);
    const l = lists[i]!; m1[l] = tempo(s.rate);
    s.entries.forEach((e, k) => { putRecord(m1, l + 1 + 5 * k, where[i]! + e.at); m1[l + 5 + 5 * k] = e.priority; });
    m1.fill(0, l + 1 + 5 * s.entries.length, l + 6 + 5 * s.entries.length);
    putRecord(m1, newTable + 4 * (M1.songs + i), l);
  });
  putRecord(m1, M1.songRecord, newTable);
  return { requests: songs.map((_, i) => SONG_REQUEST + M1.songs + i), used, total: MUSIC_SPACE, instruments: ids.length };
}
