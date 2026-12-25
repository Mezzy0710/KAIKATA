// DOM for the "Load price guide" row of the watchlist view. Extension pages only: a
// download only ever starts from a click.
import { GUIDE_CHANGED_KEY, createGuideStore } from "./guide-store.mjs";
import { describePriceGuide, downloadPriceGuide } from "./price-guide-loader.mjs";

/** `onLoaded(cache)` runs after a successful download, e.g. to resolve an open watch form. */
export function initPriceGuideControl({ document: doc = globalThis.document, area = globalThis.chrome?.storage?.local, onLoaded = () => {}, fetchImpl, now = () => Date.now() } = {}) {
  const row = doc?.getElementById("priceGuideRow");
  if (!row || !area) return null;
  const status = doc.getElementById("priceGuideStatus");
  const button = doc.getElementById("priceGuideLoadButton");
  const guides = createGuideStore({ storage: area });
  row.classList.remove("hidden");
  let cache = null;

  function show(text, kind = "") { status.textContent = text; row.dataset.kind = kind; }
  function showCurrent() {
    const info = describePriceGuide(cache, now());
    button.textContent = info.loaded ? "Refresh price guide" : "Load price guide";
    show(info.text, info.loaded ? "" : "empty");
  }
  async function readStored() {
    try { cache = await guides.load(); } catch { cache = null; }
    showCurrent();
  }
  button.addEventListener("click", async () => {
    button.disabled = true;
    show("Downloading the price guide (about 50 MB)…", "busy");
    const result = await downloadPriceGuide({ guides, fetchImpl, now: now() });
    button.disabled = false;
    if (!result.ok) { showCurrent(); status.textContent = `${result.error} ${status.textContent}`; row.dataset.kind = "error"; return; }
    cache = result.cache;
    showCurrent();
    onLoaded(cache);
  });
  area.onChanged?.addListener?.((changes, name) => { if (name === "local" && changes[GUIDE_CHANGED_KEY]) readStored(); });
  readStored();
  return { reload: readStored };
}
