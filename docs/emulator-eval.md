# In-browser emulator evaluation (Phase 4b)

Goal: let users test a course without leaving the page. The emulator boots an exported turfmast.zip
built in memory, plus the user's own neogeo.zip BIOS. Both stay in memory (no network). It can
optionally jump straight to the course/hole being edited.

Tested 2026-12-23 on this machine (Linux x64, 16 cores) with the user's own MAME turfmast set and neogeo.zip.
Browser tests ran in headless, muted Firefox via Playwright. Node tests ran the wasm core directly.

## Candidates and results

### A. FinalBurn Neo, Neo Geo-only WASM build (npm @mantou/fbneo 0.0.4, file em-out/fbneo-neogeo.{js,wasm})
- Boots and plays turfmast: yes. Under Node: NEO-GEO eye-catcher, attract demo, coin/start, golfer select,
  course intro, hole preview and the in-round view all render correctly (PNG snapshots in local/emu/).
  In headless Firefox the prototype page boots in about 1 s and runs at full speed (60 fps rAF).
- Modified P1 (CRC mismatch): loads and runs; files are matched by name, and a bad CRC is not fatal.
- Size: wasm 2.18 MB (0.53 MB gzip), js 0.19 MB (0.05 MB gzip), so about 0.58 MB gzipped in total.
- Speed: about 1400 emulated frames per second headless in Node, so about 23x real time on one core.
  That makes it usable for fast automated smoke tests too.
- Loading from memory: yes. Write the zips into the emscripten FS (roms/turfmast.zip, roms/neogeo.zip),
  then call startMain('turfmast').
- RAM read/write: no API, but the 64 KiB 68K work RAM sits in the wasm heap as byte-swapped 16-bit words.
  We find it by searching for the best-score table that the game copies from ROM (CPU 0x745B5, which lands
  at RAM 0x100004). Then:
  - Writing course_index 0x10D4B8 after the course-select screen works.
  - Holding hole_number 0x10D4BC at the target while it reads 1 works.
  - Result: a quick start reached course 2 / hole 7 in both Node and Firefox.
  - The game's own dev_flags bit 0 (0x100000) did not show a visible hole menu in a quick test; RAM pokes
    are enough.
- Input: _setEmInput(player, bits, ...) with bits L/R/U/D/start/select(coin)/A/B/C/D.
- Audio: audioCallback hands over interleaved int16 stereo at 44.1 kHz per frame. WebAudio playback is wired
  in the prototype, and silent in automated runs.
- Save states: _saveAllState(1|0) via the FS. A state is about 18 KB and reload works, which gives an instant
  "restart this hole".
- AES/MVS: _setForceAes, plus memory-card exports.
- Licence: FBNeo licence. Free use and redistribution are allowed, with conditions:
  - no selling or other monetary gain;
  - source changes must be published;
  - the licence text must ship verbatim;
  - no distributing with ROMs;
  - **no asking for donations on any project that uses FB Neo code**;
  - also subject to the (old, non-commercial) MAME licence via inherited code.
  The npm wrapper says MIT, but the core is FBNeo-licensed. The fork's source is public (github mantou132/FBNeo, branch nesbox).
- Risks: a one-person fork, last published over a year ago, on an old emscripten. We would vendor it, or
  rebuild from the FBNeo sources with the same small SDL/emscripten frontend.

### B. MAME 0.285 built with Emscripten, Neo Geo driver only (our own build)
- Build: tools/emu/build-mame-wasm.sh (emsdk 3.1.74, SOURCES=src/mame/neogeo/neogeo.cpp, OPTIMIZE=s).
  It takes about 7 min on 16 cores, and a relink takes about 2 min.
- First run aborted at "Starting Neo Turf Masters". Cause: MAME's emscripten config only allows C++
  exception catching in a short list of functions. Linking with -sNO_DISABLE_EXCEPTION_CATCHING fixes it
  (the build script does this).
- Boots and plays turfmast: yes. In headless Firefox the page reaches the attract demo in about 6 s and runs
  at about 100 % speed (speed_percent 0.97-1.01), measured on an ASSERTIONS build, so release is at least as fast.
  Keyboard input from Playwright drove coin, start, golfer, course and hole intro. MAME's default keys:
  5 coin, 1 start, Ctrl/Alt/Space/Shift = A-D.
- RAM read/write: full MAME Lua engine. We write an -autoboot_script into the emscripten FS and use
  manager.machine.devices[":maincpu"].spaces["program"] read_u16/write_u16 in a frame callback.
  The course 2 / hole 7 jump verified (screenshot of the "Hole No. 7" Japan preview). The same Lua idioms
  as the desktop harness (tools/mame), so one scripting model covers both.
- Loading from memory: yes, via Module.preRun writing into FS (/roms/*.zip), with args
  "turfmast -rompath /roms -video soft -sound none|... -autoboot_script /ntm.lua".
- Size: wasm 29.8 MB (5.15 MB gzip), js 0.33 MB (0.08 MB gzip), so about 5.2 MB gzipped in total.
  Brotli would be smaller. Trimming options (no bgfx, no embedded artwork, -O3/-Oz, wasm-opt) are not tried yet.
- Save states: exported emscripten_save/emscripten_load (and Lua manager.machine:save/load).
- Audio: MAME's js_sound WebAudio backend (disabled with -sound none for tests).
- Licence: MAME as a whole is GPL-2.0-or-later (the Neo Geo driver files are BSD-3-Clause). Shipping the
  wasm is fine if we offer the corresponding source: the mame0285 tag plus our build script and flags.
  This places no donation or commercial restrictions on our own code, which stays separate and only loads it.
- Accuracy: the same core and version as the desktop MAME used for our acceptance tests.

### C. Others
- EmulatorJS (@emulatorjs/core-fbneo 4.2.3, GPL-3.0 frontend plus the FBNeo-licensed core): this is the full
  arcade FBNeo, with about 8.2 MB data packs per variant. It is a heavyweight UI frontend that loads cores
  from a CDN by default. It adds nothing over A except size and UI we don't want. Not tested further.
- webrcade: a hosted player (FBNeo 1.0.0.2) built around its own app/feeds. It needs its site and network,
  so it is rejected by our no-network rule.
- RetroArch-web builds (webretro etc.): only NeoGeo Pocket cores are listed; no MVS/AES. Rejected.

## Recommendation

Primary: **MAME WASM (B)**, lazy-loaded as an optional add-on. Reasons:
- Same emulator as our desktop test harness, so there are no accuracy surprises.
- A real Lua API for jumping to a course/hole, reading game state and scripting automated playtests.
- Licence terms that don't restrict the project (FBNeo's no-donations/non-commercial clauses would bind
  the whole project).
- 5.2 MB gzipped is acceptable for an on-demand download.

Secondary: keep **FBNeo (A)** as a "lite" option. Possible uses:
- if download size matters (0.58 MB);
- for very fast headless smoke tests in Node (about 23x real time).

Both are proven to boot our modified P1 files and accept RAM pokes.

## Integration design
- The editor never needs the emulator. The "Test in emulator" button loads emu/ntmneo.js + emu/ntmneo.wasm
  from next to index.html, inside a sandboxed same-origin iframe or worker-backed canvas.
  - Single-file build: the editor stays one HTML file, with the emulator as one extra optional file pair.
  - A "full offline" build variant can inline the wasm as base64 in a second HTML file, about 7 MB gzipped
    (base64 grows the data by a third, partly undone by compression). Use it only when requested.
- BIOS: the user supplies neogeo.zip once, with the same picker/drag-drop and optional IndexedDB opt-in as
  turfmast.zip, and it is never bundled. Check for the MVS/AES BIOS files MAME needs and report which are missing.
- Flow:
  1. Build the export zip in memory (current slot assignments, names, artwork).
  2. Write turfmast.zip + neogeo.zip into the emulator FS.
  3. Generate the Lua script from the chosen course slot/hole, set as -autoboot_script. The script:
     - inserts a coin and presses start by input (ioport fields);
     - writes course_index (0x10D4B8) after course select;
     - holds hole_number (0x10D4BC) until the hole loads.
  4. Optional: once on the tee, save a state so "Retry hole" is instant.
  5. Show traps/hangs reported by the Lua watchdog, e.g. the known divide-by-zero at 0x63504.
- Audio is off until the user clicks into the emulator (autoplay rules), and there is a mute toggle.
  Automated tests always pass -sound none and run the browser headless.
- Keyboard and gamepad mapping UI on top of MAME's defaults; show the keys on screen.
- CSP: the main app keeps connect-src 'none'. The emulator page needs 'wasm-unsafe-eval' plus script-src
  for the emu file, and is still allowed no network.
- Licensing chores: ship MAME's licence text and a SOURCE link (mame0285 + build script + flags) next to the
  emu files. If FBNeo lite ships, include its licence verbatim and accept its no-donation terms.
- CI: build the wasm in a cached job (about 7 min) or pin a release artefact. Playwright smoke test: boot an
  exported zip, jump to a hole, check a screenshot is non-black and that the Lua RAM read matches.

## Prototypes (dev only)
- tools/emu/fbneo-prototype.html: file pickers, keyboard, audio, quick start to course/hole, save/load state.
- tools/emu/mame-wasm-prototype.html: file pickers, course/hole jump through Lua, muted by default.
- tools/emu/browser-test*.mjs: headless Playwright smoke tests.
- tools/emu/fbneo-node*.mjs, probe-*.mjs: Node harness.

## Side findings for other lanes
- Course slots confirmed by screens: index 1 = Germany (BADEN National Golf Course, "South Europe
  International"), index 2 = Japan (Mt. Fuji backdrop).
- The pre-hole screen shows a per-hole isometric preview picture and a green close-up: pre-drawn art (Phase 0d/5b).
