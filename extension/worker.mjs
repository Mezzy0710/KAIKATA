import "./cartforge-wants-flow.js";
import "./background.js";
import { createAlertService, OFFERS_KEY } from "./app/src/watchlist-alerts.mjs";
import { PRICE_GUIDE_STORAGE_KEY } from "./app/src/price-guide.mjs";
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
