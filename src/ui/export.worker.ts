/// <reference lib="webworker" />
/** Export worker: rebuilds the RomSet from the loaded archive and runs buildExport off the main thread. */
import { RomSet } from '../core/rom/romset';
import type { ZipArchive } from '../core/zip';
import { courseFromXml } from '../core/xml/course-xml';
import { buildExport } from './export-build';

export interface ExportRequest { archive: ZipArchive; courses: { slot: number; xml: string }[]; level: number }

self.onmessage = async (ev: MessageEvent<ExportRequest>) => {
  try {
    const { archive, courses, level } = ev.data;
    const rom = await RomSet.fromArchive(archive);
    const choices = courses.map(c => ({ slot: c.slot, course: courseFromXml(c.xml) }));
    const res = await buildExport(rom, choices, (step, fraction) => self.postMessage({ type: 'progress', step, fraction }), level);
    const transfer: Transferable[] = [res.zip.buffer as ArrayBuffer];
    for (const c of res.changed) { transfer.push(c.data.buffer as ArrayBuffer, c.bps.buffer as ArrayBuffer); if (c.ips) transfer.push(c.ips.buffer as ArrayBuffer); }
    // the report's pool/placements are plain data; drop nothing
    self.postMessage({ type: 'done', result: res }, transfer);
  } catch (e) {
    self.postMessage({ type: 'error', message: (e as Error).message ?? String(e) });
  }
};
