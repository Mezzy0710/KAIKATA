import { alertText } from "./watchlist-alerts.mjs";

const permission = { permissions: ["notifications"] };
const prefix = "kaikata-watch-";

// Call immediately inside a click handler. A denial leaves history available.
export async function requestDesktopAlerts(api) {
  try { return await api.permissions.request(permission); }
  catch { return false; }
}

export async function desktopAlert(api, item) {
  if (!await api.permissions.contains(permission) || !api.notifications) return false;
  await api.notifications.create(prefix + item.id, {
    type: "basic", iconUrl: api.runtime.getURL("icons/icon128.png"),
    title: item.cardName + " · " + item.finish, message: alertText(item)
  });
  return true;
}

export function registerAlertClicks(api) {
  function clicked(id) {
    if (!id.startsWith(prefix)) return;
    api.tabs.create({ url: api.runtime.getURL("alerts.html#" + encodeURIComponent(id.slice(prefix.length))) });
  }
  function bind() {
    const event = api.notifications?.onClicked;
    if (event && !event.hasListener(clicked)) event.addListener(clicked);
  }
  bind();
  api.permissions.onAdded.addListener(bind);
}
