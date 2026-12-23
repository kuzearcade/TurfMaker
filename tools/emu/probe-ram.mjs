// Locate work RAM: the best-score table at 0x100004 is initialised from a 25-byte ROM template (CPU 0x745B5).
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { unzipSync } from 'fflate';
import { createCore } from './fbneo-node.mjs';
const [coreDir, gameZip, biosZip, out] = process.argv.slice(2);
mkdirSync(out, { recursive: true });
const files = unzipSync(new Uint8Array(readFileSync(gameZip)));
const p1 = files['200-p1.p1'];
// CPU addr A (fixed half) -> file A+0x100000, words byte-swapped on disk
const cpuByte = a => p1[(a + 0x100000) ^ 1];
const tmpl = Uint8Array.from({ length: 22 }, (_, i) => cpuByte(0x745b7 + i)); // RAM 0x100006.. (even-aligned)
const core = await createCore(coreDir, gameZip, biosZip);
core.step(900);
const hits = core.findRam(tmpl, 0x100006);
console.log('hits', JSON.stringify(hits));
if (hits.length) {
  core.ramBase = hits[0].base; core.swapped = hits[0].swapped;
  const dump = []; for (let a = 0x100000; a < 0x100020; a++) dump.push(core.rd8(a).toString(16).padStart(2, '0'));
  console.log('ram 0x100000:', dump.join(' '));
  console.log('course_index', core.rd16(0x10d4b8), 'hole', core.rd16(0x10d4bc));
}
writeFileSync(out + '/probe.png', core.snapshot());
process.exit(0);
