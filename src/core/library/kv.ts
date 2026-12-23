/**
 * Tiny key-value storage used by the library. MemoryKV for tests and no-storage fallback,
 * IndexedDbKV for the browser. Values are structured-cloneable plain objects.
 */
export interface KV {
  get<T>(store: string, key: string): Promise<T | undefined>;
  put<T>(store: string, key: string, value: T): Promise<void>;
  delete(store: string, key: string): Promise<void>;
  all<T>(store: string): Promise<T[]>;
}

export const LIBRARY_STORES = ['assets', 'packs', 'settings'] as const;

export class MemoryKV implements KV {
  private m = new Map<string, Map<string, unknown>>();
  private s(store: string) { let x = this.m.get(store); if (!x) { x = new Map(); this.m.set(store, x); } return x; }
  async get<T>(store: string, key: string) { const v = this.s(store).get(key); return v === undefined ? undefined : structuredClone(v) as T; }
  async put<T>(store: string, key: string, value: T) { this.s(store).set(key, structuredClone(value)); }
  async delete(store: string, key: string) { this.s(store).delete(key); }
  async all<T>(store: string) { return [...this.s(store).values()].map(v => structuredClone(v) as T); }
}

export class IndexedDbKV implements KV {
  private db: Promise<IDBDatabase>;
  constructor(name = 'ntm-asset-library', idb: IDBFactory = indexedDB) {
    this.db = new Promise((resolve, reject) => {
      const req = idb.open(name, 1);
      req.onupgradeneeded = () => { for (const s of LIBRARY_STORES) if (!req.result.objectStoreNames.contains(s)) req.result.createObjectStore(s); };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  private async tx<T>(store: string, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest): Promise<T> {
    const db = await this.db;
    return new Promise<T>((resolve, reject) => {
      const t = db.transaction(store, mode);
      const r = fn(t.objectStore(store));
      t.oncomplete = () => resolve(r.result as T);
      t.onerror = () => reject(t.error);
      t.onabort = () => reject(t.error);
    });
  }
  get<T>(store: string, key: string) { return this.tx<T | undefined>(store, 'readonly', s => s.get(key)); }
  async put<T>(store: string, key: string, value: T) { await this.tx(store, 'readwrite', s => s.put(value, key)); }
  async delete(store: string, key: string) { await this.tx(store, 'readwrite', s => s.delete(key)); }
  all<T>(store: string) { return this.tx<T[]>(store, 'readonly', s => s.getAll()); }
}
