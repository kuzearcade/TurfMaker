# Music for your courses

A course can have its own music. The song replaces the original tune while a hole is played. It is not a recording:
Turf Maker turns the notes of a **MIDI file** into data for the game's own sound program, so it plays on the Neo Geo
sound chip in emulators and on real hardware.

## In short

1. **File → Music… → Import MIDI file…** and choose a `.mid` file.
2. Press **Listen**. Change instruments, volumes, octaves or the tempo if you like.
3. Give it a name, author and licence, then **Save and use on this course**.
4. Export the ROM as usual.

Six Christmas carols come with the editor. You find them in the same window and under **File → Third Party Content…**.

## Where a song plays

| Setting | Where | Effect |
|---|---|---|
| Song of the course | Music window, or **Course settings → Music** | on every hole |
| Song of one hole | Music window (**Only hole N**), or **Music** in the hole inspector | on that hole; it wins over the course's song |

Without a song the course keeps the original music chosen in the course settings. Menus, results and the ending keep
their original music. Courses you do not replace keep theirs too.

## What files work

| | |
|---|---|
| Format | Standard MIDI file, `.mid`, `.midi` or `.kar`, format 0 or 1, timed in ticks per quarter note |
| Size | up to 512 KB and 60,000 notes |
| Does not work | recordings (MP3, WAV, OGG, FLAC), tracker modules (MOD, XM, IT, S3M), VGM files, MIDI format 2, SMPTE timing |

Many trackers and all common music programs can save a standard MIDI file, for example MuseScore, LMMS, Reaper or
OpenMPT. Sheet music is a good source as well: type it into MuseScore and export it as MIDI.

What is read: notes and how hard they are struck, instruments (program changes), the first volume and pan of each channel, tempo
changes, the time signature, track names and loop markers. What is ignored: pitch bend, modulation, sustain pedal, volume
changes during the song, effects and lyrics.

## What the sound chip can play

| Voices | At the same time | Used for |
|---|---|---|
| FM | 4 | all melodic instruments |
| Square wave | 3 | *Square (soft, held)* and *Square (plucked)* |
| Drums | 6 | the game's drum kit and our sleigh bells |

- A song can have up to **14 parts**. If there are more, the shortest ones are left out.
- If more than four FM notes sound together, less important parts move to the square waves by themselves. What still does not fit is
  cut, and the window tells you how many notes that concerns.
- The bass and the loudest, highest single-note part (usually the melody) are the last to be cut. Sound effects of the game use
  the same chip and may silence a note for a moment.

**Four to six parts sound best:** melody, bass, one or two accompaniments, drums. Two-note chords are better than four-note ones.

## Space

All songs of one export share **19,456 bytes**. A typical song of one minute takes 1 to 3 KB, because
repeated passages are stored once. The import window shows the size and the export window shows the total.
One song may be up to about 16 KB. About 28 different instruments fit into one export. A song used on several holes or
courses is stored once.

## Preparing a good MIDI file

- **Loop.** The song repeats for ever from the start. It ends on a full bar, so leave no silence at the end. To repeat only from a
  certain point (an intro that plays once), put a marker called `loopStart` there; `loopEnd` sets the end. Switch
  **Repeat for ever** off to play the song once.
- **Length.** 30 to 90 seconds are plenty. The song starts again with every shot, so let the melody begin at once.
- **Drums** belong on MIDI channel 10, with the General MIDI drum notes (36 kick, 38 snare, 42 hi-hat, 49 crash and so on).
  Tambourine (54) and jingle bell (83) play our sleigh bells.
- **Tempo.** Tempo changes are kept. Very fast notes are rounded to a fine grid (48 steps per quarter note, 24 or 12 in fast songs).
- **Range.** Notes below 24 or above 108 (MIDI note numbers) are moved by octaves.

## Instruments

"Automatic" picks the closest one for the General MIDI instrument in the file. You can choose another for each part:

Piano, Electric piano, Celesta / music box, Glockenspiel, Church bells, Marimba / xylophone, Organ, Accordion, Nylon guitar, Steel guitar,
Harp, Bass, Tuba, Strings, Choir, Brass, French horn, Saxophone / oboe, Clarinet, Flute, Synth lead, Square (soft, held),
Square (plucked), Drums (the game's own kit), Sleigh bells.

The instruments and the sleigh bells were made for Turf Maker. The drum kit is the one in your ROM; nothing of it is stored in course files.
**Listen** is a close imitation, not the real chip. For the final sound use an emulator with the exported ROM.

## Licences: what you may use

The MIDI file travels inside the course files you share, with the author, licence and source you enter. Two rights matter:

- **The tune.** Old melodies are usually free, for example those whose composer died more than 70 years ago (rules differ by country). Songs from
  films, games and the charts are not.
- **The MIDI file.** Someone made it, and it can be protected even if the tune is not. Use files whose author clearly allows it:
  your own, public domain, CC0, or CC BY with the author named.

Good places to look: [Wikimedia Commons](https://commons.wikimedia.org/wiki/Category:MIDI_files) (read the licence on each file's page) and the
[Mutopia Project](https://www.mutopiaproject.org/). Many large MIDI collections on the web do not say who made the files or what is allowed.

Songs that come with the editor must be **CC0** or our own; see [packs/README.md](../packs/README.md).

## Sharing

- A saved course contains its songs when **File → Embed my assets when saving** is on (the default), so others hear them without extra steps.
- **Export** in the Music window saves one song as an asset file (`.ntmassets.xml`). Load it with **File → Asset library… → Import assets…**.

## The songs that come with the editor

| Song | Tune | Used on |
|---|---|---|
| Jingle Bells | James Lord Pierpont, 1857 | Snowman Valley |
| Deck the Halls | traditional Welsh melody | Trail of Lights |
| Go, Tell It on the Mountain | traditional spiritual | Summit Ridge |
| We Wish You a Merry Christmas | traditional English carol | North Pole |
| Silent Night | Franz Xaver Gruber, 1818 | free to use |
| Good King Wenceslas | medieval melody | free to use |

MIDI files by Peter Gerloff (Rabanus Flavus) from Wikimedia Commons, CC0 1.0; arrangement, drums and sleigh bells by Turf Maker.

Technical details: [format/music.md](format/music.md).
