/** Music as a user/pack asset (kind 'music'): a MIDI file plus how to play it. */
import type { UserAsset } from '../model/asset';
import { base64ToBytes } from '../artgen/png';
import { parseMidi } from './midi';
import { arrange, type Arrangement, type MusicSettings } from './arrange';
import { encodeSong, playChannel, type EncodedSong } from './sequence';

export type MusicAsset = UserAsset & { kind: 'music'; midi: string; behaviour: { kind: 'music' } & MusicSettings };
export const isMusicAsset = (a: UserAsset | undefined): a is MusicAsset => !!a && a.kind === 'music' && a.behaviour.kind === 'music' && typeof a.midi === 'string';

export function musicArrangement(a: MusicAsset): Arrangement { return arrange(parseMidi(base64ToBytes(a.midi)), a.behaviour); }

/** Encode and check that every channel plays back what was arranged. */
export function encodeMusic(a: MusicAsset): { song: EncodedSong; arrangement: Arrangement } {
  const arrangement = musicArrangement(a), song = encodeSong(arrangement);
  song.entries.forEach((e, i) => {
    const want = arrangement.channels[i]!.notes, got = playChannel(song.bytes, e.at, arrangement.length).notes;
    if (got.length !== want.length || got.some((n, k) => n.t !== want[k]!.t || n.pitch !== want[k]!.pitch || n.len !== want[k]!.len)) throw new Error('internal check failed: channel ' + (i + 1) + ' does not read back');
  });
  return { song, arrangement };
}

export function newMusicAsset(o: { id: string; name: string; midi: string; settings?: MusicSettings; author?: string; licence?: string; source?: string }): MusicAsset {
  return { id: o.id, name: o.name, author: o.author ?? '', licence: o.licence ?? '', ...(o.source ? { source: o.source } : {}), kind: 'music', behaviour: { kind: 'music', ...(o.settings ?? {}) },
    anchor: { x: 0, y: 0 }, dither: 'none', frames: [], midi: o.midi };
}
