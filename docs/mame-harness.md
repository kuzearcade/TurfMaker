# MAME test harness (dev only)

The harness boots Neo Turf Masters in MAME, drives it through a small step script, and records
what happened: screenshots, RAM dumps, a log, and a pass/fail status. It is a development tool:
the editor never needs MAME. All output goes to `local/` (gitignored), because screenshots and
RAM dumps are derived from the game.

MAME always runs **headless and muted** (`-video none -sound none`); this is hard-wired in
`run.sh`. Lua snapshots still work without a window.

## Files

- `tools/mame/run.sh` — launcher. Stages a private rompath, runs MAME with the harness, prints the status, exits with its code.
- `tools/mame/harness.lua` — the autoboot Lua script (step interpreter, input driver, trap/reset/hang watchdogs, GOTO, dumps).
- `tools/mame/scripts/*.ntmh` — step scripts. `lib_start_1p.ntmh` is the shared "boot to course select" prefix.
- `tools/mame/contact.py` — makes a labelled contact sheet from snapshots (PIL), for eyeballing a run.

## Running

```sh
tools/mame/run.sh [options] tools/mame/scripts/SCRIPT.ntmh
```

Options:

- `--zip PATH` game zip to test; any file name (it is staged as `turfmast.zip`). Default `mame_roms/turfmast.zip`. Use this for exported course zips.
- `--bios-zip PATH` Neo Geo BIOS zip. Default `mame_roms/neogeo.zip`.
- `--system mvs|aes` default `mvs`. `aes` runs MAME's `aes` console driver with the cart from the softlist; MAME's `aes` set needs its own BIOS zip, so run.sh builds `local/mame/aes-cache/aes.zip` from the Universe BIOS 4.0 and `000-lo.lo` in the user's BIOS zip (local only, never committed).
- `--bios NAME` BIOS option. MVS: `us` (default), `euro`, `japan`, `asia-mv1c`, `unibios40`, …; AES: `unibios40` (default). The BIOS sets the country code the game reads (0x10FD83: 0 Japan, 1 USA, 2 Europe). Universe BIOS on AES defaults to Europe.
- `--out DIR` output directory (default `local/mame/out/<script name>`; wiped at start).
- `--frames N` hard frame limit (default 200000; ~60 frames per second of game time).
- `--hang N` frames before a stuck CPU counts as a hang (default 600).
- `--nvram DIR` keep backup RAM (soft DIPs, best scores) between runs. Default: fresh per run.
- `--wav FILE` also write the sound to a WAV file. MAME stays muted. Recordings of the original music are game data: `local/` only.
- `--mame PATH` MAME binary (default `/usr/games/mame`, tested with 0.285).
- `--jump C:H[:G]` no script needed: the fast route to the tee of course C (0-3), hole H (1-18), golfer G (0-5 from the left). It writes `jump.ntmh` to the output directory (`FASTBOOT`, `WAITGAME`, `JUMP`, `WAIT 90`, `STATE`, `SNAP tee`, `EXIT ok`). About 900-1170 frames from power-on, 2-3 s of wall time.

`tools/mame/jump-sweep.sh [--zip PATH] [--out DIR] [--jobs N] [--golfer G] [--slots "0 1"] [--holes "1 2"]`
runs `--jump` for every hole of every slot (72 runs, about 35 s with 8 jobs), checks that each one
ends `ok` with the requested course and hole and root 0xEBB2, and writes `summary.txt` and a contact
sheet per slot.

Output directory: `log.txt` (every step and event, with frame numbers), `status.txt`
(`kind code frame detail`), `snap/*.png` (snapshots, plus `final.png`), `*.bin` (RAM dumps),
`mame.log` (MAME's own output; a modified zip shows a "WRONG CHECKSUMS" warning there, which is
expected and harmless).

Exit codes / status kinds: `0 ok`, `1 fail`, `2 trap`, `3 reset`, `4 hang`, `5 timeout`.

Runs are fast (about 15–20x real time), so a scripted round of several holes takes well under a
minute. Several runs can go in parallel with different `--out` directories.

## Watchdogs

- **trap** — the instruction at 0xE416 executes (the game's trap #15 fatal-halt handler, used by
  its own assertions such as an invalid hole number or bad object ordering), or the handler of
  any CPU exception vector (bus/address error, illegal instruction, divide by zero, CHK, TRAPV,
  privilege, line A/F) that points into the cart. Armed when the cart program first runs.
- **reset** — MAME reports a machine reset after the game started (watchdog reset). MAME re-runs
  the autoboot script after a reset; the harness keeps only its first instance.
- **hang** — the CPU stays inside one 32-byte window of cart code and work RAM does not change
  for `--hang` frames. BIOS-resident loops are ignored (the BIOS legitimately idles).
- **timeout** — a wait step exceeded its timeout, or the frame limit was hit.

Execution checks (WAITPC, trap, GOTO) use read taps over 16 bytes with the CURPC test, because
the 68000 prefetches: an instruction at X is executing when a fetch inside X..X+15 happens with
CURPC == X.

## Step language

One step per line; `#` starts a comment; numbers are decimal, `0x…` or `$…`.

Inputs (names: `A B C D UP DOWN LEFT RIGHT`, `P2A … P2RIGHT`, `COIN COIN2 SERVICE START START2 TEST`,
or a raw `tag|field`; on AES the same names map to the console pads and COIN is a no-op):

- `PRESS input [hold=6] [gap=6]` press, hold, release, then wait the gap (blocking).
- `HOLD input frames` press for N frames without blocking.
- `TAPS input count [every=20]` a train of short taps (blocking).
- `TAPWAITL input every addr value [timeout]` tap every N frames until the long at addr equals value.

Waiting:

- `WAIT frames`
- `WAITGAME [timeout]` until the cart program runs (after the BIOS boot).
- `WAITB addr mask value [timeout]`, `WAITW addr value [timeout]`, `WAITL addr value [timeout]` RAM conditions.
- `WAITPC addr [timeout]` until the instruction at addr executes.

Game control:

- `SELECTCOURSE n` on the course select screen: move the cursor to the card holding course n
  and press A. The card layout depends on the BIOS country (slot tables 0x6B156 / 0x6B15E /
  0x6B166, four words each, slot bit 0 = row, bit 1 = column); the step reads them at runtime.
- `FASTBOOT` set cart header byte 0x114 to 2 in the emulated ROM (no BIOS eye-catcher animation; the
  zip on disk is untouched). Put it first: the BIOS reads it before it calls the cart.
- `JUMP course hole [golfer]` after `WAITGAME`: the browser panel's fast route to the tee (coin, START as
  soon as the title takes it, A through mode select, golfer by position, `SELECTCOURSE`, `GOTO`, A through
  the leaderboard and the hole preview until the shot sequencer runs, root 0xEBB2). Expands into steps.
- `GOTO hole [sticky]` when the next hole starts (instruction 0xEB2E, hole_start_continue)
  overwrite hole_number (0x10D4BC) so that hole of the selected course loads. Pick the course
  with SELECTCOURSE first: poking course_index (0x10D4B8) late leaves the select flow's
  per-course state inconsistent and the game soon traps. Skipped holes have score 0 in the
  player record (0x107004 + 0x10..0x21); fill them (POKE) if the round end matters.
- `DEVFLAGS value` write the game's dev flags word (0x100000; bit 0 = the developers' hole select).
- `POKE8/POKE16/POKE32 addr value`, `PEEK addr`.

Recording:

- `SNAP [name]` snapshot to `snap/name.png`. `AUTOSNAP every [prefix]` / `AUTOSNAP off`.
- `DUMP addr len [name]` write RAM/ROM bytes to `name.bin` (e.g. map shadow 0x1070A2, render context 0x107086).
- `WATCH addr [size=4]` log every change of a value. `STATE` one-line game state. `LOG text`. `PORTS` list input ports.
- `SAVE name` / `LOAD name` MAME save states.

Flow: `INCLUDE file` (relative to the including script), `EXIT [kind] [detail]`.

### Useful RAM landmarks for screen detection

- 0x100160 root actor resume PC: 0xE884 game (mode) selection, 0xE958 golfer select,
  0xE9E2 course select, 0xEA66 pre-round screens, 0xEB7E hole setup, 0xEBB2 hole in play,
  0xED08 scorecard flow, 0xEEBA / 0xEF2A round results, 0xE558 / 0xE5CE attract.
- 0x102EB0 resume hook: 0xE8D4 golfer select, 0xE968 course select, 0xEA10 pre-round.
- 0x10EBBE phase byte (0x15 = hole live on MVS), 0x102EBA game mode, 0x102EBB attract demo index,
  0x10D4B8 course index (word), 0x10D4BC hole number (word, 0x13 = round finished).
- 0x10FD90 soft DIP PLAY MANUAL: set nonzero after boot to skip the how-to-play demo after START.

## Scripts

- `lib_start_1p.ntmh` boot, skip how-to-play, coin, start, default mode and golfer, stop on course select (MVS and AES).
- `explore.ntmh`, `trace_flow.ntmh` quick looks at the flow with autosnaps / WATCH.
- `identity_select_<course>.ntmh` course select, intro screens and first tee shot of one course.
- `identity_end_<course>.ntmh` play holes 17–18 (GOTO) to the scorecard, standings, results and best-score screens.
- `identity_bestscore_usa.ntmh` same with a winning score so it enters the best-score table.
- `identity_select_eu_lang<n>.ntmh` European BIOS with the LANGUAGE soft DIP poked.
- `dump_hole.ntmh` example: jump to a hole and dump the map shadow, render context and player record.
- `selftest_trap.ntmh` must end with status `trap` (hole 0 hits the game's own assertion).
- `list_ports.ntmh` print the input ports of the running system.

## Examples

```sh
tools/mame/run.sh tools/mame/scripts/dump_hole.ntmh                       # status ok, 3 dumps
tools/mame/run.sh --zip ~/exports/my_course.zip tools/mame/scripts/identity_select_usa.ntmh
tools/mame/run.sh --bios japan --out local/mame/out/jp tools/mame/scripts/identity_select_japan.ntmh
tools/mame/run.sh --system aes tools/mame/scripts/identity_select_usa.ntmh
tools/mame/run.sh tools/mame/scripts/selftest_trap.ntmh; echo $?           # 2
python3 -I tools/mame/contact.py local/sheet.png local/mame/out/dump_hole/snap/*.png --cols 4
```
