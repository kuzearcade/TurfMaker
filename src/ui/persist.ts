/**
 * IndexedDB storage, all local to this browser. The ROM is stored only after the user
 * explicitly opts in, and can be forgotten at any time. Nothing is ever uploaded.
 */
const DB_NAME = 'turfmaker';
const DB_VERSION = 1;
const ROM_STORE = 'rom';
const PROJECT_STORE = 'projects';

export interface SavedProject { id: string; name: string; xml: string; modified: string; fileName?: string }

let dbp: Promise<IDBDatabase> | undefined;
function db(): Promise<IDBDatabase> {
  if (!dbp) dbp = new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') { reject(new Error('IndexedDB is not available')); return; }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const d = req.result;
      if (!d.objectStoreNames.contains(ROM_STORE)) d.createObjectStore(ROM_STORE);
      if (!d.objectStoreNames.contains(PROJECT_STORE)) d.createObjectStore(PROJECT_STORE, { keyPath: 'id' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('could not open IndexedDB'));
  });
  return dbp;
}

function tx<T>(store: string, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return db().then(d => new Promise<T>((resolve, reject) => {
    const t = d.transaction(store, mode);
    const r = fn(t.objectStore(store));
    t.oncomplete = () => resolve(r.result);
    t.onerror = () => reject(t.error ?? r.error ?? new Error('IndexedDB error'));
    t.onabort = () => reject(t.error ?? new Error('IndexedDB transaction aborted'));
  }));
}

export async function rememberRom(zip: Uint8Array): Promise<void> {
  await tx(ROM_STORE, 'readwrite', s => s.put(zip, 'turfmast'));
}
export async function loadRememberedRom(): Promise<Uint8Array | undefined> {
  try {
    const v = await tx<unknown>(ROM_STORE, 'readonly', s => s.get('turfmast'));
    return v instanceof Uint8Array ? v : v instanceof ArrayBuffer ? new Uint8Array(v) : undefined;
  } catch { return undefined; }
}
export async function forgetRom(): Promise<void> {
  await tx(ROM_STORE, 'readwrite', s => s.delete('turfmast'));
}

/** The Neo Geo BIOS (neogeo.zip) for the emulator: same opt-in rules as the game ROM. */
export async function rememberBios(zip: Uint8Array): Promise<void> {
  await tx(ROM_STORE, 'readwrite', s => s.put(zip, 'neogeo'));
}
export async function loadRememberedBios(): Promise<Uint8Array | undefined> {
  try {
    const v = await tx<unknown>(ROM_STORE, 'readonly', s => s.get('neogeo'));
    return v instanceof Uint8Array ? v : v instanceof ArrayBuffer ? new Uint8Array(v) : undefined;
  } catch { return undefined; }
}
export async function forgetBios(): Promise<void> {
  await tx(ROM_STORE, 'readwrite', s => s.delete('neogeo'));
}

export async function saveProject(p: SavedProject): Promise<void> { await tx(PROJECT_STORE, 'readwrite', s => s.put(p)); }
export async function listProjects(): Promise<SavedProject[]> {
  try { return (await tx<SavedProject[]>(PROJECT_STORE, 'readonly', s => s.getAll() as IDBRequest<SavedProject[]>)).sort((a, b) => b.modified.localeCompare(a.modified)); }
  catch { return []; }
}
export async function deleteProject(id: string): Promise<void> { await tx(PROJECT_STORE, 'readwrite', s => s.delete(id)); }
