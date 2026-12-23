// Headless smoke test of the FinalBurn Neo WASM (neogeo subset) core under Node.
// Usage: node tools/emu/fbneo-node-harness.mjs <core-dir> <game.zip> <neogeo.zip> <outdir> [frames]
// Writes PNG snapshots to <outdir>. Dev-only; never commit outputs.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
import { pathToFileURL } from 'node:url';

const [coreDir, gameZip, biosZip, outDir, framesArg] = process.argv.slice(2);
const frames = Number(framesArg ?? 1800);
mkdirSync(outDir, { recursive: true });

function crc32(buf) { let c, crc = ~0; for (const b of buf) { c = (crc ^ b) & 0xff; for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1; crc = (crc >>> 8) ^ c; } return ~crc >>> 0; }
function png(w, h, rgba) {
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) { raw[y * (w * 4 + 1)] = 0; Buffer.from(rgba.buffer, rgba.byteOffset + y * w * 4, w * 4).copy(raw, y * (w * 4 + 1) + 1); }
  const chunk = (t, d) => { const l = Buffer.alloc(4); l.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc32(td)); return Buffer.concat([l, td, c]); };
  const ih = Buffer.alloc(13); ih.writeUInt32BE(w, 0); ih.writeUInt32BE(h, 4); ih[8] = 8; ih[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ih), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

const init = (await import(pathToFileURL(coreDir + '/fbneo-neogeo.js').href)).default;
let W = 0, H = 0, bits = 32, frame = null, ready;
const romReady = new Promise(r => (ready = r));
const log = [];
const mod = await init({
  print: s => log.push(s), printErr: s => log.push('ERR ' + s),
  locateFile: p => coreDir + '/' + p,
  setRomProps: (w, h, rot, flip, depth) => { W = w; H = h; bits = depth; ready(); },
  setVisibleSize: () => {}, setAspectRatio: () => {},
  audioCallback: () => {},
  drawScreen: ptr => {
    const n = W * H; const out = new Uint8Array(n * 4);
    if (bits === 16) { const b = new Uint8Array(mod.HEAP8.buffer, ptr, n * 2); for (let i = 0; i < n; i++) { const c = b[2 * i] | (b[2 * i + 1] << 8); out[4 * i] = ((c >> 11) & 31) << 3; out[4 * i + 1] = ((c >> 5) & 63) << 2; out[4 * i + 2] = (c & 31) << 3; out[4 * i + 3] = 255; } }
    else { const b = new Uint8Array(mod.HEAP8.buffer, ptr, n * 4); for (let i = 0; i < n; i++) { out[4 * i] = b[4 * i + 2]; out[4 * i + 1] = b[4 * i + 1]; out[4 * i + 2] = b[4 * i]; out[4 * i + 3] = 255; } }
    frame = out;
  },
  addFile: () => {}, addInput: (n, k) => log.push('input ' + n + ' ' + k), addArchive: (a, b, f) => log.push('archive ' + a + ' ' + b + ' ' + f),
});
mod.FS.mkdir('roms');
mod.FS.writeFile('roms/turfmast.zip', new Uint8Array(readFileSync(gameZip)));
mod.FS.writeFile('roms/neogeo.zip', new Uint8Array(readFileSync(biosZip)));
const t0 = Date.now();
try { mod.cwrap('startMain', 'number', ['string'])('turfmast'); } catch (e) { log.push('startMain threw ' + e); }
await Promise.race([romReady, new Promise(r => setTimeout(r, 20000))]);
log.push('props ' + W + 'x' + H + ' bits ' + bits + ' after ' + (Date.now() - t0) + 'ms');
const snaps = new Set([60, 300, 600, 900, 1200, 1500, frames - 1]);
const t1 = Date.now();
for (let f = 0; f < frames; f++) {
  mod._collectGameInputs(); mod._doLoop();
  if (snaps.has(f) && frame) writeFileSync(outDir + '/f' + String(f).padStart(5, '0') + '.png', png(W, H, frame));
}
const ms = Date.now() - t1;
log.push('ran ' + frames + ' frames in ' + ms + 'ms = ' + (frames * 1000 / ms).toFixed(1) + ' fps');
writeFileSync(outDir + '/log.txt', log.join('\n'));
console.log(log.slice(-40).join('\n'));
process.exit(0);
