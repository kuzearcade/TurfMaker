// Drive the game by inputs, poke dev_flags to reach the debug hole select, snapshot along the way.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { unzipSync } from 'fflate';
import { createCore, INP } from './fbneo-node.mjs';
const [coreDir, gameZip, biosZip, out, mode] = process.argv.slice(2);
mkdirSync(out, { recursive: true });
const p1 = unzipSync(new Uint8Array(readFileSync(gameZip)))['200-p1.p1'];
const cpuByte = a => p1[(a + 0x100000) ^ 1];
const tmpl = Uint8Array.from({ length: 22 }, (_, i) => cpuByte(0x745b7 + i));
const core = await createCore(coreDir, gameZip, biosZip);
core.step(900);
const hits = core.findRam(tmpl, 0x100006);
const cands = hits.map(h => ({ ...h }));
const rd = (h, a) => { const o = (a - 0x100000) & 0xffff; return new Uint8Array(core.mod.HEAP8.buffer)[h.base + (o ^ 1)]; };
const log = m => { console.log(m); };
let f = 900;
let hook = null;
const stepN = n => { for (let k = 0; k < n; k++) { core.step(1); if (hook) hook(); } };
const press = (bits, hold = 6, gap = 20) => { core.input(0, bits); stepN(hold); core.input(0, 0); stepN(gap); f += hold + gap; };
const snap = name => writeFileSync(out + '/' + name + '.png', core.snapshot());
// pick the real RAM: the one whose bytes change frame to frame
for (const h of cands) { const a = []; for (let i = 0; i < 64; i++) a.push(rd(h, 0x102e60 + i)); h.sig = a.join(','); }
core.step(10); f += 10;
for (const h of cands) { const a = []; for (let i = 0; i < 64; i++) a.push(rd(h, 0x102e60 + i)); h.changed = h.sig !== a.join(','); delete h.sig; }
log('cands ' + JSON.stringify(cands));
const real = cands.find(h => h.changed) ?? cands[0];
core.ramBase = real.base; core.swapped = true;
if (mode === 'dev') core.wr8(0x100000, core.rd8(0x100000) | 1);
press(INP.SELECT); snap('a-coin');
press(INP.START, 6, 120); snap('b-start');
for (let i = 0; i < 12; i++) { press(INP.A, 6, 90); snap('c-a' + i); if (mode === 'dev') core.wr8(0x100000, core.rd8(0x100000) | 1); if (mode === 'hole' && i === 3) { core.wr16(0x10d4b8, 2); hook = () => { if (core.rd16(0x10d4bc) === 1) core.wr16(0x10d4bc, 7); }; } if (mode === 'hole' && i === 7) hook = null; log('step ' + i + ' course ' + core.rd16(0x10d4b8) + ' hole ' + core.rd16(0x10d4bc) + ' dev ' + core.rd8(0x100000)); }
process.exit(0);
