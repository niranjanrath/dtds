/* Tiny promise wrapper around IndexedDB. */
const DB = (() => {
  const STORES = ['sessions', 'stocks', 'trades', 'settings'];
  let dbp;
  const open = () => dbp || (dbp = new Promise((res, rej) => {
    const rq = indexedDB.open('dtds', 1);
    rq.onupgradeneeded = () => STORES.forEach(s => {
      if (!rq.result.objectStoreNames.contains(s)) rq.result.createObjectStore(s, { keyPath: 'id' });
    });
    rq.onsuccess = () => res(rq.result);
    rq.onerror = () => rej(rq.error);
  }));
  const run = async (store, mode, fn) => {
    const db = await open();
    return new Promise((res, rej) => {
      const tx = db.transaction(store, mode);
      const rq = fn(tx.objectStore(store));
      tx.oncomplete = () => res(rq && rq.result);
      tx.onerror = tx.onabort = () => rej(tx.error);
    });
  };
  return {
    get: (s, id) => run(s, 'readonly', o => o.get(id)),
    all: s => run(s, 'readonly', o => o.getAll()),
    put: (s, v) => run(s, 'readwrite', o => o.put(v)),
    del: (s, id) => run(s, 'readwrite', o => o.delete(id)),
    async exportAll() {
      const out = { app: 'dtds', version: 1, exportedAt: new Date().toISOString() };
      for (const s of STORES) out[s] = await this.all(s);
      return out;
    },
    async importAll(data) {
      if (!data || data.app !== 'dtds' || !STORES.every(s => Array.isArray(data[s]) && data[s].every(r => r && typeof r.id === 'string')))
        throw new Error('Not a valid DTDS backup file.');
      const db = await open();
      await new Promise((res, rej) => {
        const tx = db.transaction(STORES, 'readwrite');
        STORES.forEach(s => { const o = tx.objectStore(s); o.clear(); data[s].forEach(r => o.put(r)); });
        tx.oncomplete = res; tx.onerror = tx.onabort = () => rej(tx.error);
      });
    }
  };
})();
