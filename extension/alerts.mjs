import { ALERTS_KEY, alertText } from "./app/src/watchlist-alerts.mjs";
import { requestDesktopAlerts } from "./app/src/watchlist-desktop.mjs";

const desktop = document.querySelector("#desktop");
const status = document.querySelector("#status");
const history = document.querySelector("#history");
const muted = document.querySelector("#muted");
let enabled = false;

function append(parent, tag, label, action) {
  const node = document.createElement(tag);
  node.textContent = label;
  if (action) node.onclick = () => command(action);
  parent.append(node);
}

async function command(action) {
  try {
    const { state, error } = await chrome.runtime.sendMessage({ type: "KAIKATA_ALERTS", action });
    if (error) throw new Error(error);
    enabled = state.enabled && await chrome.permissions.contains({ permissions: ["notifications"] });
    desktop.disabled = false;
    desktop.textContent = enabled ? "Disable desktop alerts" : "Enable desktop alerts";
    document.querySelector("#last").textContent = state.checkedAt
      ? "Last check · " + new Date(state.checkedAt).toLocaleString() : "No checks yet";
    history.replaceChildren();
    muted.replaceChildren();
    for (const id of state.muted) {
      const item = state.history.find(row => row.ruleId === id);
      append(muted, "button", "Unmute " + (item?.cardName ?? id), { type: "mute", ruleId: id, value: false });
    }
    if (!state.history.length) append(history, "p", "No alerts yet. Only fresh, eligible matches appear here.");
    for (const item of state.history) {
      const article = document.createElement("article");
      article.id = item.id;
      append(article, "h2", item.cardName + " · " + item.finish);
      append(article, "p", alertText(item));
      append(article, "small", "Observed " + new Date(item.observedAt).toLocaleString() +
        " · Target €" + (item.targetCents / 100).toFixed(2));
      const controls = document.createElement("div");
      if (!item.acknowledged) append(controls, "button", "Mark read", { type: "acknowledge", id: item.id });
      if (!state.muted.includes(item.ruleId)) append(controls, "button", "Mute this watch", { type: "mute", ruleId: item.ruleId, value: true });
      article.append(controls);
      history.append(article);
    }
    if (location.hash && action.type === "read") document.getElementById(location.hash.slice(1))?.scrollIntoView();
  } catch (error) { status.textContent = "Could not update alerts. " + error.message; }
}

desktop.onclick = async () => {
  const requested = !enabled;
  const value = requested && await requestDesktopAlerts(chrome);
  status.textContent = requested && !value ? "Permission unavailable. Alerts remain in local history." : "";
  await command({ type: "enable", value });
};
document.querySelector("#check").onclick = () => command({ type: "check" });
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && changes[ALERTS_KEY]) command({ type: "read" });
});
command({ type: "read" });
