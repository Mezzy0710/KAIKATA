// Where today's price guide is kept: one record in IndexedDB (price-database.mjs). It has about 6 MB.
// Until 3.2.1 it was in chrome.storage.local under kaikataPriceGuideV1, where it took most of the 10 MB
// that all of KAIKATA shares, and where every write handed the old and the new guide to every open page.
//
// chrome.storage.local now only holds a small note about the stored guide, written after it. Its change
// tells the panel and the price alerts to read the guide again.
import { createdAtMs } from "./price-files.mjs";
import { openPriceDatabase } from "./price-database.mjs";
import { PRICE_GUIDE_STORAGE_KEY as OLD_KEY } from "./price-guide.mjs";

export const GUIDE_CHANGED_KEY = "kaikataPriceGuideDayV1"; // { schemaVersion: 1, priceGuideCreatedAt, savedAt }
const RECORD = "guide";

// Two writers (the download and the public price files) and the move below, in the panel and in the worker.
const withGuideLock = (run) => (globalThis.navigator?.locks ? navigator.locks.request("kaikata-price-guide", run) : run());

export function createGuideStore({ storage, open = openPriceDatabase }) {
  async function withDatabase(use) {
    const database = await open();
    try { return await use(database); } finally { database.close(); }
  }
  const read = async (database) => (await database.read([RECORD]))[0] ?? null;
  const oldGuide = async () => (await storage.get(OLD_KEY))?.[OLD_KEY];

  // The old copy goes only after the new one is stored. A break in between leaves both, and the next call ends it.
  const moveLocked = () => withDatabase(async (database) => {
    const old = await oldGuide(); // read again: another page may have moved it
    if (old === undefined) return;
    const stored = await read(database);
    // Both are there after a break, or after an older KAIKATA was installed again for a while.
    if (old && (!stored || createdAtMs(old.priceGuideCreatedAt) > createdAtMs(stored.priceGuideCreatedAt))) await database.write([[RECORD, old]]);
    await storage.remove(OLD_KEY);
  });
  /** Brings the guide of an older KAIKATA over. Does nothing when there is none. */
  async function move() {
    if ((await oldGuide()) !== undefined) await withGuideLock(moveLocked);
  }

  return {
    move,
    /** The stored guide, or null. Throws if the database cannot be read. */
    async load() {
      const old = await oldGuide();
      if (old !== undefined) {
        try { await withGuideLock(moveLocked); }
        catch (error) {
          console.warn("[KAIKATA] The stored prices could not be moved, they are used from the old place.", error?.message);
          return old ?? null;
        }
      }
      return withDatabase(read);
    },
    /** Stores what change(guide) returns; null leaves everything as it is. Resolves to whether it stored. */
    update(change) {
      return withGuideLock(async () => {
        await moveLocked();
        const guide = await withDatabase(async (database) => {
          const next = change(await read(database));
          if (next) await database.write([[RECORD, next]]);
          return next;
        });
        if (!guide) return false;
        // The guide is stored either way; without the note it is only seen when the panel opens again.
        try { await storage.set({ [GUIDE_CHANGED_KEY]: { schemaVersion: 1, priceGuideCreatedAt: guide.priceGuideCreatedAt, savedAt: guide.savedAt } }); }
        catch (error) { console.warn("[KAIKATA] The new prices are stored, but could not be announced.", error?.message); }
        return true;
      });
    }
  };
}
