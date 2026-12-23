# tools/emu — browser emulator evaluation (dev only)

Nothing here ships yet; see docs/emulator-eval.md for the findings and the integration design.
No emulator binaries, ROMs or BIOS files are committed. Fetch/build them into local/emu/.

- fbneo-node.mjs, fbneo-node-harness.mjs, probe-ram.mjs, probe-play.mjs: drive the FinalBurn Neo
  WASM core (npm @mantou/fbneo, file em-out/fbneo-neogeo.{js,wasm}) headless in Node: boot, inputs,
  locate 68K work RAM in the wasm heap, poke course/hole, save/load state, PNG snapshots.
  Example: node tools/emu/probe-play.mjs <em-out dir> mame_roms/turfmast.zip mame_roms/neogeo.zip local/emu/play hole
- fbneo-prototype.html: browser test bench on the FBNeo core (file pickers, keyboard, audio, quick start
  to course/hole, save/load state). Put fbneo-neogeo.js/.wasm next to it and serve over http.
- build-mame-wasm.sh: builds MAME 0.285 (Neo Geo driver only) with Emscripten -> ntmneo.js/.wasm.
- mame-wasm-prototype.html: browser test bench on the MAME WASM build; course/hole jump via an
  -autoboot_script Lua file written into the emscripten FS.
- browser-test.mjs, browser-test-mame.mjs: Playwright (headless, muted Firefox) smoke tests of the two
  pages. Run from a directory where playwright is installed (local/emu/pw). The pages accept ?auto=1 to
  fetch ./local-roms/*.zip from the local dev server (local testing only; never deploy that folder).

Rules: always run browsers headless and muted for automated tests; desktop MAME with -video none -sound none.
