import "./background.js";
import { createAlertService, OFFERS_KEY } from "./app/src/watchlist-alerts.mjs";
import { GUIDE_CHANGED_KEY, createGuideStore } from "./app/src/guide-store.mjs";
import { openPriceDatabase } from "./app/src/price-database.mjs";
import { APPLY_PRICES_MESSAGE } from "./app/src/price-history.mjs";
import { applyPublicPrices } from "./app/src/price-history-store.mjs";
import { WATCHLIST_KEY } from "./app/src/watchlist.mjs";
import { desktopAlert, registerAlertClicks } from "./app/src/watchlist-desktop.mjs";

const guides = createGuideStore({ storage: chrome.storage.local });
const dispatch = createAlertService({ storage: chrome.storage.local, guides, notify: item => desktopAlert(chrome, item) });
registerAlertClicks(chrome);

// After an update today's prices leave the small storage, also if the panel stays closed. At every start of the
// worker, not on onInstalled: a move that broke off is ended here too, and without an old copy it costs nothing.
guides.move().catch(error => console.warn("[KAIKATA] The stored prices could not be moved yet.", error?.message));

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "local" || !(changes[GUIDE_CHANGED_KEY] || changes[OFFERS_KEY] || changes[WATCHLIST_KEY])) return;
  dispatch({ type: "check", captures: changes[OFFERS_KEY]?.newValue }).catch(error => console.warn("Watchlist check failed", error));
});

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (message?.type !== "KAIKATA_ALERTS" || !sender.url?.startsWith(chrome.runtime.getURL(""))) return false;
  dispatch(message.action).then(state => reply({ state }), error => reply({ error: error.message }));
  return true;
});

// The panel loaded a newer public price file. It is written into the stored guide here, so that the work on
// several MB does not hold up the panel. The change above then checks the price alerts, as after a refresh.
async function applyPrices() {
  const database = await openPriceDatabase();
  try { return await applyPublicPrices({ guides, database }); } finally { database.close(); }
}
chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (message?.type !== APPLY_PRICES_MESSAGE || !sender.url?.startsWith(chrome.runtime.getURL(""))) return false;
  applyPrices().then(applied => reply({ applied }), error => reply({ error: error.message }));
  return true;
});
