// Loads and prepares the price files in a thread of its own: a month takes about a second.
import { openPriceDatabase } from "./price-database.mjs";
import { runPriceUpdate } from "./price-history-store.mjs";

self.addEventListener("message", async ({ data: { id, force } }) => {
  let result = { problem: "storage", loaded: false };
  try {
    const database = await openPriceDatabase();
    result = await runPriceUpdate({ database, force, onShare: (share) => self.postMessage({ id, share }) });
    database.close();
  } catch (error) { console.info("[KAIKATA] Price history:", error?.message); }
  self.postMessage({ id, result });
});
