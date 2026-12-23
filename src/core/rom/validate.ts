/**
 * Validation of a user-supplied MAME "turfmast" set against the public SHA-256 pins
 * (from the ntm-decomp project's config/rom.sha256). Only hashes live here, never data.
 */
export const TURFMAST_FILES = [
  '200-c1.c1', '200-c2.c2', '200-m1.m1', '200-p1.p1', '200-s1.s1',
  '200-v1.v1', '200-v2.v2', '200-v3.v3', '200-v4.v4',
] as const;
export type TurfmastFile = (typeof TURFMAST_FILES)[number];

export const TURFMAST_SHA256: Record<TurfmastFile, string> = {
  '200-c1.c1': 'cb597e562aad63c3699557489a87deead1b5a8e0ce7fefc3e513e18f2e114889',
  '200-c2.c2': '3c40686b2d2e3296d25d054f0806063c930495742a1c0cc068bf589f04e2962f',
  '200-m1.m1': '8b051ac7dca345a7d8566e9848bb1387852ad0517dd95221ac11bb42de7e0757',
  '200-p1.p1': 'dc56f3ee765202bb796835803795ea11108ab6de6496b2ae36ee3f7474a64d64',
  '200-s1.s1': 'b70425e1bd15d24b40ee50e56ed72efd0dc19989ae6b23599f5c0ded59bbe7e1',
  '200-v1.v1': 'b8c89fb8fa7163ebec486ff5b13e6373988e3e411c358d5928e8f6ee79b4b02e',
  '200-v2.v2': 'e44395e85ebce6b103ae22cb376cd4c3837df71e3a9c670ad143a2b21fa99244',
  '200-v3.v3': '37e3273ca2968faf97f93ea2aa125a3671857e47f75ac61ac06746f8619157a6',
  '200-v4.v4': '8456b71e3ab523996fdeb4b0d8203f3b422a3d11dc7672418fd6bf239efd9327',
};

export const TURFMAST_SIZES: Record<TurfmastFile, number> = {
  '200-c1.c1': 0x400000, '200-c2.c2': 0x400000, '200-m1.m1': 0x20000, '200-p1.p1': 0x200000,
  '200-s1.s1': 0x20000, '200-v1.v1': 0x200000, '200-v2.v2': 0x200000, '200-v3.v3': 0x200000, '200-v4.v4': 0x200000,
};

export async function sha256Hex(data: Uint8Array): Promise<string> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) throw new Error('WebCrypto (crypto.subtle) is not available; use a secure context (https or file://)');
  const buf = await subtle.digest('SHA-256', data as Uint8Array<ArrayBuffer>);
  return Array.from(new Uint8Array(buf), (x) => x.toString(16).padStart(2, '0')).join('');
}

export type FileStatus = 'ok' | 'missing' | 'mismatch' | 'wrong-size';

export interface FileReport {
  name: TurfmastFile;
  status: FileStatus;
  /** Name as found in the archive (case may differ). */
  foundAs?: string;
  size?: number;
  sha256?: string;
}

export interface ValidationReport {
  files: FileReport[];
  /** Entries in the archive that are not part of the set. */
  extra: string[];
  /** All nine files present with the right hashes. */
  ok: boolean;
  /** All files present with the right sizes, but some hashes differ (likely a modified/exported set). */
  modified: boolean;
  /** Names of the files whose hash differs (size correct). */
  changedFiles: TurfmastFile[];
  missingFiles: TurfmastFile[];
}

/** Find a set file in a name->bytes map, case-insensitively, ignoring directories in the path. */
export function findSetFile(files: Map<string, Uint8Array> | Record<string, Uint8Array>, name: string): [string, Uint8Array] | undefined {
  const entries = files instanceof Map ? [...files.entries()] : Object.entries(files);
  const want = name.toLowerCase();
  for (const [k, v] of entries) {
    const base = k.split('/').pop()!.toLowerCase();
    if (base === want) return [k, v];
  }
  return undefined;
}

export async function validateTurfmast(files: Map<string, Uint8Array> | Record<string, Uint8Array>): Promise<ValidationReport> {
  const reports: FileReport[] = [];
  const used = new Set<string>();
  for (const name of TURFMAST_FILES) {
    const hit = findSetFile(files, name);
    if (!hit) { reports.push({ name, status: 'missing' }); continue; }
    const [foundAs, data] = hit;
    used.add(foundAs);
    if (data.length !== TURFMAST_SIZES[name]) { reports.push({ name, status: 'wrong-size', foundAs, size: data.length }); continue; }
    const sha = await sha256Hex(data);
    reports.push({ name, status: sha === TURFMAST_SHA256[name] ? 'ok' : 'mismatch', foundAs, size: data.length, sha256: sha });
  }
  const keys = files instanceof Map ? [...files.keys()] : Object.keys(files);
  const extra = keys.filter((k) => !used.has(k));
  const missingFiles = reports.filter((r) => r.status === 'missing' || r.status === 'wrong-size').map((r) => r.name);
  const changedFiles = reports.filter((r) => r.status === 'mismatch').map((r) => r.name);
  const ok = reports.every((r) => r.status === 'ok');
  return { files: reports, extra, ok, modified: !ok && missingFiles.length === 0, changedFiles, missingFiles };
}
