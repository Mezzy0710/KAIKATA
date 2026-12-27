// The price history for the screens: read it, know its state, load it. Everything else about the price
// files is behind this module (price-files.mjs, price-history-store.mjs).
import { addDays, createdAtMs } from "./price-files.mjs";
import { hasCardNames } from "./price-guide.mjs";
import { openPriceDatabase } from "./price-database.mjs";
import { isDue, readAbout, readHistory, readSoldAbout, runPriceUpdate, utcDay } from "./price-history-store.mjs";

// { schemaVersion: 1, daily }: may KAIKATA load the public price files by itself?
export const PRICE_SETTINGS_KEY = "kaikataPriceFilesV1";
export const APPLY_PRICES_MESSAGE = "KAIKATA_APPLY_PUBLIC_PRICES";

// One worker per run: it ends with the run, and with the panel. A run that breaks off leaves whole months.
function runInWorker(options, onShare) {
  const here = async () => {
    const database = await openPriceDatabase();
    try { return await runPriceUpdate({ database, ...options, onShare }); } finally { database.close(); }
  };
  if (!globalThis.Worker) return here();
  return new Promise((resolve) => {
    let worker, answered = false;
    const end = (result) => { worker?.terminate(); resolve(result); };
    try { worker = new Worker(new URL("./price-history-worker.mjs", import.meta.url), { type: "module" }); }
    catch { end(here()); return; }
    worker.addEventListener("message", ({ data }) => {
      answered = true;
      if (data.result) end(data.result); else onShare(data.share);
    });
    worker.addEventListener("error", (event) => {
      console.warn("[KAIKATA] The price history worker stopped.", event.message);
      end(answered ? { problem: "storage", loaded: false } : here());
    });
    worker.postMessage(options);
  });
}

async function applyInExtensionWorker() {
  const reply = await chrome.runtime.sendMessage({ type: APPLY_PRICES_MESSAGE });
  if (reply?.error) throw new Error(reply.error);
}

export function createPriceHistory({
  storage, database: open = openPriceDatabase, run = runInWorker, now = Date.now,
  applyPrices = applyInExtensionWorker
}) {
  const listeners = new Set();
  let opened = null, about = null, blocked = false, daily = true, share = null, running = null, again = null, guideDate = 0, appliedFor = "";

  // Opened again if Chrome closed it.
  async function withDatabase(use) {
    try {
      opened ||= open();
      return await use(await opened);
    } catch {
      opened = open();
      return use(await opened);
    }
  }
  async function readState() {
    try { about = await withDatabase(readAbout); blocked = false; }
    catch { about = null; blocked = true; opened = null; }
  }
  const changed = () => { for (const listener of listeners) listener(); };

  // The days between the newest stored one and the newest that must exist. Today's file comes in the morning.
  function missingDays() {
    const days = [], yesterday = addDays(utcDay(now()), -1), until = about.publicDay > yesterday ? about.publicDay : yesterday;
    for (let day = addDays(about.lastDay, 1); day <= until; day = addDays(day, 1)) days.push(day);
    return days;
  }
  function status() {
    const problem = blocked ? "storage" : about?.problem || "";
    return {
      state: share !== null ? "loading" : problem ? "failed" : about?.lastDay ? "ready" : "empty",
      share: share ?? 0, firstDay: about?.firstDay || "", lastDay: about?.lastDay || "", missing: about?.lastDay ? missingDays() : [], problem, daily,
      jumps: about?.jumps || "", play: about?.play || "", sold: about?.sold || "" // change with what is stored
    };
  }

  // A press during a run that began by itself gets its own run afterwards.
  let pressed = false;
  function update({ force = false } = {}) {
    if (running && force && !pressed) return again ||= running.then(() => { again = null; return update({ force }); });
    if (!running) pressed = force;
    running ||= (async () => {
      await ready; // never ends before `running` is set
      try {
        if (blocked) await readState();
        if (blocked) return;
        if (force || isDue(about, now())) {
          await run({ force }, (value) => { share = value; changed(); });
          await readState();
        }
        // Also when nothing was new: an earlier try may not have reached the stored guide.
        if (createdAtMs(about?.createdAt) > guideDate && appliedFor !== about.createdAt) {
          await applyPrices(about.createdAt);
          appliedFor = about.createdAt;
        }
      } catch (error) { console.info("[KAIKATA] Price history:", error?.message); }
      finally { share = null; running = null; changed(); }
    })();
    return running;
  }

  const ready = (async () => {
    try { daily = (await storage.get(PRICE_SETTINGS_KEY))?.[PRICE_SETTINGS_KEY]?.daily !== false; } catch { /* the default */ }
    await readState();
    changed();
  })();

  return {
    ready, status, update,
    /** The panel (or with `view` a screen with prices) was opened: load what is due. `guide`: the stored price guide. */
    async open({ view = false, guide = null } = {}) {
      guideDate = createdAtMs(guide?.priceGuideCreatedAt) || 0;
      await ready;
      if (daily && hasCardNames(guide) && (about?.lastDay || view)) await update();
    },
    async historyFor(productIds) {
      try { return await withDatabase((database) => readHistory(database, productIds)); }
      catch { return { days: [], cards: {}, jumps: null, play: null }; }
    },
    async soldFor(productIds) {
      try { return await withDatabase((database) => readSoldAbout(database, productIds)); }
      catch { return null; }
    },
    async setDaily(value) {
      daily = value;
      await storage.set({ [PRICE_SETTINGS_KEY]: { schemaVersion: 1, daily } });
      changed();
    },
    onChange(listener) { listeners.add(listener); return () => listeners.delete(listener); }
  };
}
