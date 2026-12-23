// Node wrapper around the FinalBurn Neo WASM neogeo core (dev-only test harness).
import { readFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
import { pathToFileURL } from 'node:url';

function crc32(buf) { let c, crc = ~0; for (const b of buf) { c = (crc ^ b) & 0xff; for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1; crc = (crc >>> 8) ^ c; } return ~crc >>> 0; }
export function png(w, h, rgba) {
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) Buffer.from(rgba.buffer, rgba.byteOffset + y * w * 4, w * 4).copy(raw, y * (w * 4 + 1) + 1);
  const chunk = (t, d) => { const l = Buffer.alloc(4); l.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc32(td)); return Buffer.concat([l, td, c]); };
  const ih = Buffer.alloc(13); ih.writeUInt32BE(w, 0); ih.writeUInt32BE(h, 4); ih[8] = 8; ih[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ih), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

export const INP = { LEFT: 1, RIGHT: 2, UP: 4, DOWN: 8, START: 16, SELECT: 32, A: 64, B: 128, C: 256, D: 512 };

export async function createCore(coreDir, gameZip, biosZip, opts = {}) {
  const init = (await import(pathToFileURL(coreDir + '/fbneo-neogeo.js').href)).default;
  const st = { W: 0, H: 0, bits: 32, frame: null, log: [] };
  let ready; const romReady = new Promise(r => (ready = r));
  const mod = await init({
    print: s => st.log.push(s), printErr: s => st.log.push('ERR ' + s),
    locateFile: p => coreDir + '/' + p,
    setRomProps: (w, h, rot, flip, depth) => { st.W = w; st.H = h; st.bits = depth; ready(); },
    setVisibleSize: () => {}, setAspectRatio: () => {}, audioCallback: () => {},
    drawScreen: ptr => {
      const n = st.W * st.H; const out = new Uint8Array(n * 4);
      const b = new Uint8Array(mod.HEAP8.buffer, ptr, n * 4);
      for (let i = 0; i < n; i++) { out[4 * i] = b[4 * i + 2]; out[4 * i + 1] = b[4 * i + 1]; out[4 * i + 2] = b[4 * i]; out[4 * i + 3] = 255; }
      st.frame = out;
    },
    addFile: () => {}, addInput: () => {}, addArchive: () => {},
  });
  mod.FS.mkdir('roms');
  mod.FS.writeFile('roms/turfmast.zip', gameZip instanceof Uint8Array ? gameZip : new Uint8Array(readFileSync(gameZip)));
  mod.FS.writeFile('roms/neogeo.zip', biosZip instanceof Uint8Array ? biosZip : new Uint8Array(readFileSync(biosZip)));
  if (opts.aes) mod._setForceAes?.(1);
  mod.cwrap('startMain', 'number', ['string'])('turfmast');
  await romReady;
  const core = {
    mod, st,
    step(n = 1) { for (let i = 0; i < n; i++) { mod._collectGameInputs(); mod._doLoop(); } },
    input(player, bits) { mod._setEmInput(player, bits, 0, 0, 0, 0); },
    snapshot() { return png(st.W, st.H, st.frame); },
    ramBase: -1,
    /** Locate 68K work RAM in the wasm heap from a byte pattern known to be at a RAM address. */
    findRam(pattern, ramAddr) {
      const heap = new Uint8Array(mod.HEAP8.buffer);
      const sw = pattern.slice(); for (let i = 0; i + 1 < sw.length; i += 2) { const t = sw[i]; sw[i] = sw[i + 1]; sw[i + 1] = t; }
      const hits = [];
      for (const [pat, swapped] of [[pattern, false], [sw, true]]) {
        outer: for (let i = 0; i + pat.length < heap.length; i++) {
          for (let j = 0; j < pat.length; j++) if (heap[i + j] !== pat[j]) continue outer;
          hits.push({ at: i, swapped });
        }
      }
      return hits.map(h => ({ ...h, base: h.at - ((ramAddr - 0x100000) & 0xffff) }));
    },
    swapped: true,
    rd8(addr) { const o = (addr - 0x100000) & 0xffff; return new Uint8Array(mod.HEAP8.buffer)[this.ramBase + (this.swapped ? o ^ 1 : o)]; },
    wr8(addr, v) { const o = (addr - 0x100000) & 0xffff; new Uint8Array(mod.HEAP8.buffer)[this.ramBase + (this.swapped ? o ^ 1 : o)] = v; },
    rd16(addr) { return (this.rd8(addr) << 8) | this.rd8(addr + 1); },
    wr16(addr, v) { this.wr8(addr, v >> 8); this.wr8(addr + 1, v & 0xff); },
    saveState() { mod._saveAllState(1); return mod.FS.readFile('/libsdl/fbneo/states/turfmast.fs.all'); },
    loadState(s) { mod.FS.writeFile('/libsdl/fbneo/states/turfmast.fs.all', s); mod._saveAllState(0); },
  };
  return core;
}
