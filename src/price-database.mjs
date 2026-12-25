// The one IndexedDB database of KAIKATA, for everything that is too large for chrome.storage.local
// (10 MB for all of KAIKATA, and every write there is handed to every open page).
//   price-history-store.mjs   about, last, jumps, m/<month>/<group>
//   guide-store.mjs           guide
const DATABASE = "kaikata-prices", STORE = "prices";

const done = (request) => new Promise((resolve, reject) => { request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); });

export async function openPriceDatabase(indexedDB = globalThis.indexedDB) {
  const opening = indexedDB.open(DATABASE, 1);
  opening.onupgradeneeded = () => opening.result.createObjectStore(STORE);
  const db = await done(opening);
  db.onversionchange = () => db.close();
  const reading = () => db.transaction(STORE).objectStore(STORE);
  return {
    close: () => db.close(),
    async read(keys) {
      const store = reading();
      return Promise.all(keys.map((key) => done(store.get(key))));
    },
    async list(prefix) {
      const store = reading(), range = IDBKeyRange.bound(prefix, `${prefix}\uffff`);
      const [keys, values] = await Promise.all([done(store.getAllKeys(range)), done(store.getAll(range))]);
      return keys.map((key, i) => [key, values[i]]);
    },
    async keys(prefix) { return done(reading().getAllKeys(IDBKeyRange.bound(prefix, `${prefix}\uffff`))); },
    // Everything or nothing.
    write(puts, deletes = []) {
      return new Promise((resolve, reject) => {
        const transaction = db.transaction(STORE, "readwrite"), store = transaction.objectStore(STORE);
        transaction.oncomplete = () => resolve();
        transaction.onabort = () => reject(transaction.error);
        for (const key of deletes) store.delete(key);
        for (const [key, value] of puts) store.put(value, key);
      });
    }
  };
}
