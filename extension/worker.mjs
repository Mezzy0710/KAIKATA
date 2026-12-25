import "./background.js";
import { createAlertService, OFFERS_KEY } from "./app/src/watchlist-alerts.mjs";
import { PRICE_GUIDE_STORAGE_KEY } from "./app/src/price-guide.mjs";
import { APPLY_PRICES_MESSAGE } from "./app/src/price-history.mjs";
import { applyPublicPrices, openPriceDatabase } from "./app/src/price-history-store.mjs";
import { WATCHLIST_KEY } from "./app/src/watchlist.mjs";
import { desktopAlert, registerAlertClicks } from "./app/src/watchlist-desktop.mjs";

const dispatch = createAlertService({ storage: chrome.storage.local, notify: item => desktopAlert(chrome, item) });
registerAlertClicks(chrome);

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "local" || !(changes[PRICE_GUIDE_STORAGE_KEY] || changes[OFFERS_KEY] || changes[WATCHLIST_KEY])) return;
  dispatch({ type: "check", guide: changes[PRICE_GUIDE_STORAGE_KEY]?.newValue,
    captures: changes[OFFERS_KEY]?.newValue }).catch(error => console.warn("Watchlist check failed", error));
});

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (message?.type !== "KAIKATA_ALERTS" || !sender.url?.startsWith(chrome.runtime.getURL(""))) return false;
  dispatch(message.action).then(state => reply({ state }), error => reply({ error: error.message }));
  return true;
});

// The panel loaded a newer public price file. It is written here, because the stored guide has several MB
// and the panel must stay usable. The change above then checks the price alerts, as after a refresh.
async function applyPrices() {
  const database = await openPriceDatabase();
  try { return await applyPublicPrices({ storage: chrome.storage.local, database }); } finally { database.close(); }
}
chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (message?.type !== APPLY_PRICES_MESSAGE || !sender.url?.startsWith(chrome.runtime.getURL(""))) return false;
  applyPrices().then(applied => reply({ applied }), error => reply({ error: error.message }));
  return true;
});
