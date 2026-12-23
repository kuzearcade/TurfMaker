/**
 * Runs the export in a Web Worker (inlined into the single-file build) and falls back to
 * the main thread when workers are unavailable.
 */
import type { RomSet } from '../core/rom/romset';
import { courseToXml } from '../core/xml/course-xml';
import { buildExport, exportAssetResolver, type BuiltExport, type SlotChoice, type Progress } from './export-build';
import { embedUsedAssets } from './custom-assets';
import ExportWorker from './export.worker?worker&inline';

export async function runExport(rom: RomSet, given: SlotChoice[], progress: Progress, level = 6): Promise<BuiltExport> {
  // the worker only sees the course XML, so the custom assets travel inside it
  const resolve = exportAssetResolver();
  const choices = await Promise.all(given.map(async c => ({ ...c, course: (await embedUsedAssets(c.course, resolve)).course })));
  let worker: Worker | undefined;
  try { worker = new ExportWorker(); } catch { worker = undefined; }
  if (!worker) return mainThread(rom, choices, progress, level);
  const w = worker;
  return new Promise<BuiltExport>((resolve, reject) => {
    let started = false;
    w.onmessage = (ev: MessageEvent) => {
      const m = ev.data as { type: string; step?: string; fraction?: number; result?: BuiltExport; message?: string };
      started = true;
      if (m.type === 'progress') progress(m.step!, m.fraction!);
      else if (m.type === 'done') { w.terminate(); resolve(m.result!); }
      else { w.terminate(); reject(new Error(m.message)); }
    };
    w.onerror = ev => {
      ev.preventDefault(); w.terminate();
      // a worker that never started (blocked by policy, old browser): do it here instead
      if (!started) mainThread(rom, choices, progress, level).then(resolve, reject);
      else reject(new Error(ev.message || 'export worker failed'));
    };
    w.postMessage({ archive: rom.archive, courses: choices.map(c => ({ slot: c.slot, xml: courseToXml(c.course) })), level });
  });
}

async function mainThread(rom: RomSet, choices: SlotChoice[], progress: Progress, level: number): Promise<BuiltExport> {
  const tick = () => new Promise<void>(r => setTimeout(r, 0));
  const res = await buildExport(rom, choices, (s, f) => { progress(s, f); }, level);
  await tick();
  rom.reset(); // keep the editor's RomSet pristine
  return res;
}
