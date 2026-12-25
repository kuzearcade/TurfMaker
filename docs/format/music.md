# Music: the game's sound driver and how songs are added

Written in our own words from the decomp project's notes and our own tests in MAME. Code: `src/core/music` and `src/core/patches/song-hook.ts`.
The user's side (files, limits, licences) is in [../music.md](../music.md).

## Model

A song is an asset of kind `music` ([asset-packs.md](asset-packs.md)): a base64 MIDI file in `<midi>` and the settings in
`<behaviour kind="music" loop="no" tempo="110">` with `<part index instrument volume octave/>` children. `loop`, `tempo` and all parts are optional.
A course refers to it with `song` on `<themes>` and a hole with `song` on `<hole>`. Order: hole song, course song, original music.

## Sound ROM (200-m1.m1, 128 KiB)

- The sound CPU sees file 0-0x7FFF directly and a 16 KiB window at 0x8000 for everything else. A **pointer record** is four bytes: address
  low, high, bank bit, padding; file position = bank * 0x10000 + address. Data of one song must not cross a 16 KiB border.
- Record at 0x80 → instrument table at 0x57A1: 8 groups of 128 records. Record at 0x84 → song table with 20 records.
- A song is started by sending 0x20 + its number to the sound CPU.
- **Song list:** one byte tempo index, then up to 14 entries (pointer record and a priority byte; 0 = most important, high values lose
  their voice first), ended by zeros. The index selects a byte in a 256-byte table at 0x4B84; the driver runs at
  166.8335 * ((byte xor 0x80) + 1) / 256 ticks per second.

### Channel data

| Bytes | Meaning |
|---|---|
| below 0xB8 | note: (interval + 11) * 8 + flags, interval -11 to +11 from the previous pitch |
| 0xB8-0xBF | note with an absolute pitch in the next byte (MIDI numbering, 69 = 440 Hz) |
| C1 i g | instrument i of group g |
| C2 lo hi / C4 lo hi / C5 | jump / call / return or end; targets are relative to the byte after the operand; calls nest three deep |
| C3 n | voice allocation; 0 lets every note take a free voice, which allows chords |
| CB n | wait n ticks |
| CC n, CE n | pan, level |

Note flags: bit 0, 1, 2 clear = a new delay, length, velocity byte follows; set = keep the last one. The remembered values are reset at the
start, after jumps and around calls (pitch 0x40, delay 0xC0, length 0xC0, velocity 0x7F). Loudness goes roughly with the square of level and velocity.

Voices: 4 FM, 3 square wave (SSG), 6 ADPCM-A (drums), 1 ADPCM-B (not used by us).

## What the export writes

1. **Instruments.** Groups 3, 4 and 7 of the instrument table are used by no song or effect: all their records point to one filler. Our records go into
   the first 32 places of group 7, the definitions into the rest of these groups. The game's drum kit (group 1, number 118) is used as it is.
2. **Songs.** The unused space 0x1B400-0x1BFFF and 0x1C000-0x1FFFF (19,456 bytes) takes a copy of the song table with our songs appended as 20, 21 …, the
   song lists and the channel data. The record at 0x84 then points to the new table. The original songs are not touched.
3. **Sleigh bells.** A short synthesised sample goes into unused space of 200-v4.v4 at sample address 0x728000, only when a song uses it.
4. **Song per hole.** The routine at 0x58862 (P1) that sends the course's song at every shot setup calls a small routine of ours, which reads the request word from
   a table of 4 slots * 32 holes. Holes without a song get the original request.

Before writing, the exporter checks that the records, the filler groups, the free space and the instructions to be replaced hold what
is expected. If not, the export stops with a message.

## Arranging (src/core/music/arrange.ts)

MIDI tempo changes become note positions at the song's main tempo. The grid is 48, 24 or 12 ticks per quarter note, whichever the driver can still follow.
Velocities are scaled so that the strongest notes of the file reach 118. Parts are ranked: the lowest part, then loud, high, single-note parts. While more than four
FM notes sound at once, the least important automatic parts move to the square-wave voices.

Encoding (`sequence.ts`) looks for repeated passages in all channels, longest first, and stores each once as a subroutine. Every encoded channel is then played back by a
small model of the driver and compared with the arrangement; a difference stops the export.

## Preview (src/core/music/preview.ts)

The Listen button renders the song with a simplified FM and square-wave synthesiser and the drum samples decoded from the user's ROM in memory. The balance of
the sections was set by comparing with MAME's output.

## MAME evidence (local/xmas, headless and muted, sound written to a file)

All six bundled songs were recorded from exported ROMs and the pitch of each expected note was measured: 88 to 100 % per part were found at the right time (accompaniment under
louder parts is the hardest to measure). Tempo is within 0.5 %.
