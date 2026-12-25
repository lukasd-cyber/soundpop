/** IndexedDB wrapper. Every write that matters goes here first, so work survives refreshes, updates and lost connections. */
const NAME = 'soundpop', VER = 1, STORES = ['projects', 'assets', 'versions', 'presets', 'samples', 'rec', 'kv', 'outbox'] as const;
type S = (typeof STORES)[number];
let dbp: Promise<IDBDatabase> | null = null; const mem = new Map<string, Map<string, any>>(); export let volatile = false;
function open() {
  return (dbp ??= new Promise<IDBDatabase>((ok, no) => {
    const r = indexedDB.open(NAME, VER);
    // additive only: never delete a store here, or an update could erase someone's work
    r.onupgradeneeded = () => { for (const s of STORES) if (!r.result.objectStoreNames.contains(s)) r.result.createObjectStore(s); };
    r.onsuccess = () => { r.result.onversionchange = () => { r.result.close(); dbp = null; }; ok(r.result); }; r.onerror = () => no(r.error); r.onblocked = () => no(new Error('Storage is busy in another tab'));
  }));
}
async function tx<T>(s: S, mode: IDBTransactionMode, f: (o: IDBObjectStore) => IDBRequest<T> | void): Promise<T> {
  let d: IDBDatabase; try { d = await open(); } catch (e) { volatile = true; throw e; }
  return new Promise((ok, no) => { const t = d.transaction(s, mode, { durability: 'relaxed' } as any), r = f(t.objectStore(s)); t.oncomplete = () => ok(r ? r.result : (undefined as any)); t.onerror = t.onabort = () => no(t.error ?? new Error('Storage failed')); });
}
const m = (s: S) => { let x = mem.get(s); if (!x) mem.set(s, (x = new Map())); return x; };
export const db = {
  async get<T = any>(s: S, k: string): Promise<T | undefined> { try { return await tx<T>(s, 'readonly', o => o.get(k)); } catch (e) { if (volatile) return m(s).get(k); throw e; } },
  async put(s: S, k: string, v: any) { try { await tx(s, 'readwrite', o => o.put(v, k)); } catch (e: any) { if (volatile) { m(s).set(k, v); return; } if (e?.name === 'QuotaExceededError') throw new Error('This device is out of storage space. Free some space or delete old projects, then try again.'); throw e; } },
  async del(s: S, k: string) { try { await tx(s, 'readwrite', o => o.delete(k)); } catch (e) { if (volatile) m(s).delete(k); else throw e; } },
  async all<T = any>(s: S): Promise<T[]> { try { return await tx<T[]>(s, 'readonly', o => o.getAll()); } catch (e) { if (volatile) return [...m(s).values()]; throw e; } },
  async keys(s: S): Promise<string[]> { try { return (await tx<IDBValidKey[]>(s, 'readonly', o => o.getAllKeys())).map(String); } catch (e) { if (volatile) return [...m(s).keys()]; throw e; } },
};
export async function storageInfo() { try { const e = await navigator.storage.estimate(), p = await navigator.storage.persisted?.(); return { used: e.usage ?? 0, quota: e.quota ?? 0, persisted: !!p }; } catch { return null; } }
export const askPersist = () => navigator.storage?.persist?.().catch(() => false);
