# Testing courses in the browser emulator

The editor's **Test ▶** button (also *File → Test in emulator…*) builds the ROM set in memory with the
slot assignments shown in the panel, then boots it in **MAME compiled to WebAssembly**. With
**Jump straight to this hole** (on by default) a small Lua script takes the game to the tee of the
chosen slot and hole in a few seconds; untick it for the full boot (BIOS, title and select screens
in real time). Game and BIOS files stay in the browser: the editor hands them to the emulator page
with `postMessage`, and nothing is uploaded.

Desktop MAME is still the reference. The panel shows desktop instructions when the emulator files are
missing.

## What the user needs

- Their own `turfmast.zip` (already loaded in the editor).
- Their own `neogeo.zip` (MAME's Neo Geo BIOS set). The panel asks for it. Like the game ROM, it is
  stored on the device only if the user ticks *Remember it on this device* (IndexedDB, key `neogeo`
  in the `rom` store), and it can be forgotten by unticking.

## Files and deployment

| Build | Command | Output | Notes |
|---|---|---|---|
| Editor (default) | `npm run build` | `dist/index.html` | Single file. Without `emu/`, the panel shows the fallback text. |
| Emulator files | `npm run build:emu` | `dist/emu/player.html`, `ntmneo.js` (0.3 MiB), `ntmneo.wasm` (28.4 MiB, about 5 MiB gzipped) | Upload `dist/emu/` next to `index.html`. Must be served over http(s). |
| All-in-one | `npm run build:emu:full` | `dist/index-full.html` (about 7.9 MiB) | Editor plus emulator in one file, with the wasm gzipped and embedded. Also works offline from `file://`. |
| Cloudflare site | `npm run build:cf` | `dist/site/` | The all-in-one page as `index.html` plus licence files, for `wrangler deploy`. See [hosting.md](hosting.md). |

`build:emu` takes the engine from `$NTM_MAME_WASM_DIR` or from `local/emu/build/mame`. If neither
has it, it stops with a hint (`--build` runs the build script). `npm run test:e2e` calls it with
`--if-available`, so emulator tests are skipped when no engine has been built. Build outputs live
in `dist/` and `local/`, which are gitignored, and are **never committed**. `npm run audit`
accepts `dist/emu/ntmneo.{js,wasm}` as large binaries but still scans them for ROM byte runs.

Serving the split build: any static server works. The player page has its own CSP
(`'wasm-unsafe-eval'`, `connect-src 'self'`), and the editor page allows `frame-src 'self' blob:`.
Serve `.wasm` as `application/wasm` with gzip or brotli to cut the download to about 5 MiB.
The engine is fetched only when the user presses *Build and play*.

The all-in-one page runs the player from a `blob:` URL. Such a page inherits the editor page's CSP,
so `index-full.html` also allows `'wasm-unsafe-eval'`. The plain `index.html` does not.

## Building the engine

```
tools/emu/build-mame-wasm.sh [build-dir]     # default local/emu/build; about 7-10 minutes
npm run build && npm run build:emu           # or build:emu:full
```

The script installs emsdk **3.1.74**, checks out MAME tag **mame0285** and builds the Neo Geo driver
only (`SUBTARGET=ntmneo SOURCES=src/mame/neogeo/neogeo.cpp`, `-sNO_DISABLE_EXCEPTION_CATCHING`).
The MAME source is not modified. See the script for the exact flags.

## Controls

| Action | Key |
|---|---|
| Insert coin / Start | 5 / 1 |
| Move, aim | Arrow keys |
| A (shot, confirm) | Left Ctrl |
| B / C / D | Left Alt / Space / Left Shift |
| MAME menu / MAME pause | Tab / P |
| Gamepad | Any standard pad (press a button once so the browser exposes it) |

Click the game so it gets the keyboard. The panel buttons:

- *Build and play* builds the set and boots it (straight to the tee, or the full boot).
- *Replay this hole* puts the ball back on the tee of the hole being played, instantly (jump mode).
- *Boot to course select* drives the menus quickly and stops at the course select screen.
- *Pause* stops the Emscripten main loop.
- *Reset* is a soft reset (no jump afterwards; press *Build and play* again).
- *Sound on/off* switches MAME's own mute. The setting is remembered.
- *Esc* quits MAME. Press *Build and play* to start again.

The panel also has a **Golfer** choice (1 = leftmost on the select screen … 6 = rightmost). The game
is always a 1-player stroke game.

Timings measured on the development machine (headless, muted, loaded with other work), from the
moment the panel hands the files to MAME to the tee: **about 3.6–3.8 s** in Chromium and Firefox
(about 1 s of that is MAME starting); about 5.2–5.4 s from the click including building the ROM
set; *Replay this hole* about 0.3–0.4 s. Before this change the route took about one minute
(55 s in Chromium), because the emulator ran in real time through the whole BIOS, title and menus.

**Automated runs are always muted.** With `?e2e` the panel starts MAME with `-sound none`, and the
tests run headless Chromium with `--mute-audio`. Desktop MAME in tests only runs through
`tools/mame/run.sh`, which always uses `-video none -sound none`.

## How the jump works (quick-start Lua, `src/emu/quickstart.ts`)

The route was chosen by measuring the alternatives in desktop MAME (frame counts) and in both
browsers (wall time). See *Approaches considered* below.

1. **Fast-forward.** MAME's Emscripten main loop advances 1/60 s of emulated time per call, and the
   browser normally calls it once per animation frame, so "unthrottled" made no difference in the
   browser. The script prints `NTMQ fast 1`; the player page switches the loop to
   `setImmediate` timing (`_emscripten_set_main_loop_timing(2, 0)`) and covers the picture. The script
   also sets MAME frameskip 10 and mutes the sound. At the tee it prints `NTMQ fast 0` and everything
   goes back to real time (`requestAnimationFrame`, frameskip 0, the user's sound setting). This
   alone made the emulator run several times faster than real time (about 230–330 frames per second here) instead of 60.
2. **No eye-catcher.** Cart header byte 0x114 is set to 2 (no BIOS logo animation) **in the
   emulator's ROM region only**, through MAME's Lua `memory_region:write_u16`. The zip the user
   downloads is never touched. The BIOS then reaches the cart after about 280 frames instead of
   750–1050.
3. **Menus at full speed.** Set the soft DIP *PLAY MANUAL* (0x10FD90) so the how-to-play pages are
   skipped. Coin, then tap START until the root actor (resume PC at 0x100160) leaves the title
   (0xE7F4/0xE884). Tap A through the mode select until golfer select (hook 0x102EB0 = 0xE8D4).
   Press RIGHT once per golfer position, then tap A until course select (0x102EB0 = 0xE968).
4. **Course.** Read the slot table for the BIOS country (0x6B156 / 0x6B15E / 0x6B166, by the country
   byte at 0x10FD83) and move the cursor to the card holding the course: bit 0 means down, bit 1
   means right. Press A.
5. **Hole.** A read tap on the hole-load instruction at 0xEB2E writes the wanted hole number to
   0x10D4BC once.
6. **Skip the leaderboard and the hole preview.** Tap A until the root actor runs the shot sequencer
   (0xEBB2). These are the game's own skips: the preview actor (0x78c22) ends early on a button
   press unless the hole has a special notice (some par 3s), which only costs about 230 frames.
7. **Tee.** Print `NTMQ hole <course> <hole> <golfer id>` (read from RAM), and save a MAME state
   `ntmtee` in the emulator's in-memory file system. *Replay this hole* loads it. The state never
   leaves the page and disappears with it. A new hole (after holing out) saves a new one.
   MAME's "state saved/loaded" message is cleared from the picture.

From power-on to the tee is about 890–1170 emulated frames (about 15–19 s of game time), against
about 3500 before. The desktop harness runs the same route (`run.sh --jump`, step `JUMP`).

The script prints `NTMQ <event>` lines (`game`, `mode-select`, `course-select`, `fast 0/1`,
`hole <course> <hole> <golfer>`, `replay`, `trap`, `error …`), and the player page forwards them to
the panel (`fast` is handled by the page itself). Commands (mute, unmute, reset, replay) arrive
through a file in MAME's in-memory file system that the script polls every 15 frames. The script
never exits the machine. The player page starts MAME with `-window`: without it MAME asked for
fullscreen on the first click or key in the game.

With the jump off, the script presses nothing: the BIOS, the title and the select screens run as
on the real machine.

### Approaches considered

| Approach | Result |
|---|---|
| (a) Test-build P1 patch that sets up the round state and jumps to hole start 0xEB2E | Not needed. The game's own skips get from the title to the tee in about 600 frames, and they set up the round (player records, golfer, hole stock, game mode) exactly as a player would. A patch only needs the header byte 0x114, applied in MAME's memory, not to the zip. |
| (b) Save state made at runtime, kept in IndexedDB, then RAM redirection | Not used for the first boot. It would save about 280 frames (about 1.3 s) of BIOS, but the state must match the emulator build, BIOS and system, and exports change the P1 code that a later state would resume in. It is used within a session for *Replay this hole*: same ROM and emulator, no storage outside memory. |
| (c) Lua-driven fast path | Chosen, with the main-loop timing switch, frameskip and the eye-catcher byte. |

Verification (desktop harness, headless and muted): `tools/mame/jump-sweep.sh` reached the tee of all
72 holes of the original set and all 72 holes of a freshly exported set of four custom courses
(`tests/local/emu-jump.local.test.ts` builds it), every run `ok` with the requested course and hole
in RAM and root 0xEBB2. Browser: `tests/e2e/emu-jump.spec.ts` (Chromium and Firefox).

## Licences

- **MAME is GPL-2.0-or-later.** Our engine is a custom build based on MAME (not an official MAME release;
  no MAME logo is used). The panel shows this notice, credits MAME, and Help → Credits / Legal repeat it.
  - `npm run build:emu` ships the licence texts next to the binary: `dist/emu/COPYING.txt`,
    `dist/emu/legal/*.txt` (every text from MAME's `docs/legal`) and `dist/emu/SOURCE-OFFER.txt`. It refuses
    to package the engine if they cannot be found (`NTM_MAME_SRC_DIR` points at the MAME source tree).
    `index-full.html` embeds the offer, COPYING, GPL-2.0 and BSD-3-Clause texts.
  - Corresponding source: <https://github.com/mamedev/mame/tree/mame0285>, unmodified.
  - Build script and flags: `tools/emu/build-mame-wasm.sh` in this repository (<https://github.com/kuzearcade/turfmaker>).
  - Anyone who redistributes `dist/emu` must pass on this offer (keep SOURCE-OFFER.txt and the licence files).
  - Reasoning about the editor/emulator boundary: [legal.md](legal.md).
- **The editor is licensed separately.** MAME runs as a separate program in its own page and only
  receives files through `postMessage`. No MAME code is linked into the editor bundle.
- **FinalBurn Neo is not shipped.** Its licence forbids commercial use. A developer flag `?emu=fbneo`
  loads `emu/fbneo/player.html` only if a developer has built and placed it there themselves. The
  panel then shows a warning.
- **No game or BIOS data.** The emulator files contain none. The audit scans them for ROM data.
