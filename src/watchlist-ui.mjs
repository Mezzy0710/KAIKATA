import { createWatchlistStore } from "./watchlist.mjs";
import { PRICE_GUIDE_STORAGE_KEY, createPriceGuideLookup } from "./price-guide.mjs";
import { initPriceGuideControl } from "./price-guide-control.mjs";

export const WATCH_INTENT_KEY = "kaikataWatchIntentV1";
export const UNRESOLVED_LOOKUP_NOTE = "This Wants entry is for any expansion, but its product ID could not be matched to a metacard. Load the price guide to resolve it, or enter a verified product ID for one exact printing.";

/**
 * An "Any expansion" want arrives with `lookupProductId` (a printing's idProduct)
 * instead of a metacard id. Resolve idMetacard through the stored price guide.
 * Without a guide entry the intent stays unresolved: no id is guessed, and
 * `lookupProductId` never reaches the saved entry.
 */
export function resolveWatchIntent(intent, guideCache = null) {
  const { lookupProductId: rawLookup, ...rest } = intent || {};
  const printing = { ...(rest.printing || {}) };
  const lookupProductId = String(rawLookup ?? "").trim();
  if (printing.productId || printing.metacardId || !lookupProductId) {
    return { intent: { ...rest, printing }, unresolved: false, note: null };
  }
  const idMetacard = /^\d+$/.test(lookupProductId) && guideCache
    ? createPriceGuideLookup(guideCache).productFor(lookupProductId)?.idMetacard
    : null;
  if (idMetacard == null || !/^\d+$/.test(String(idMetacard))) {
    return { intent: { ...rest, printing }, unresolved: true, note: UNRESOLVED_LOOKUP_NOTE };
  }
  return { intent: { ...rest, printing: { ...printing, metacardId: String(idMetacard) } }, unresolved: false, note: null };
}

/**
 * After the price guide loads, resolve an open "Any expansion" form: prefill the metacard id and
 * lift the product-ID requirement. Returns false (form untouched) while the guide has no entry.
 */
export function resolvePendingForm(form, intent, guideCache) {
  if (!form || form.dataset.lookupPending !== "1" || !intent) return false;
  const resolved = resolveWatchIntent(intent, guideCache);
  if (resolved.unresolved) return false;
  form.elements.metacardId.value = resolved.intent.printing.metacardId || "";
  form.elements.productId.required = false;
  form.dataset.lookupPending = "";
  return true;
}

/** Refuse a save while an "Any expansion" lookup is unresolved and no id was entered. */
export function assertWatchIdentity(values, { lookupPending = false } = {}) {
  if (lookupPending && !values?.printing?.productId && !values?.printing?.metacardId) {
    throw new Error(UNRESOLVED_LOOKUP_NOTE);
  }
  return values;
}

function isWatchIntent(intent) {
  return Boolean(intent && typeof intent === "object" && intent.cardName && intent.printing
    && (intent.printing.productId || intent.printing.metacardId || intent.lookupProductId));
}

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
}

function money(cents) {
  return new Intl.NumberFormat("en-IE", { style: "currency", currency: "EUR" }).format(cents / 100);
}

export function parseCents(value) {
  const clean = String(value || "").trim().replace(/\s|€/g, "");
  if (!/^\d+(?:[,.]\d{1,2})?$/.test(clean)) return null;
  const cents = Math.round(Number(clean.replace(",", ".")) * 100);
  return Number.isSafeInteger(cents) && cents > 0 ? cents : null;
}

function getStorage() {
  if (globalThis.chrome?.storage?.local) return chrome.storage.local;
  return {
    async get(key) {
      const value = localStorage.getItem(key);
      return value === null ? {} : { [key]: JSON.parse(value) };
    },
    async set(values) {
      for (const [key, value] of Object.entries(values)) localStorage.setItem(key, JSON.stringify(value));
    }
  };
}

function formValues(form) {
  const data = new FormData(form);
  const targetCents = parseCents(data.get("target"));
  const reputationValue = String(data.get("reputationMin") || "").trim();
  if (!targetCents) throw new Error("Enter a target greater than €0 with up to two decimal places.");
  const quantity = Number(data.get("quantity"));
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 999) throw new Error("Quantity must be between 1 and 999.");
  const filters = {
    ...(String(data.get("condition") || "") ? { condition: String(data.get("condition")) } : {}),
    ...(String(data.get("language") || "").trim() ? { language: String(data.get("language")).trim() } : {}),
    ...(String(data.get("sellerCountry") || "").trim() ? { sellerCountry: String(data.get("sellerCountry")).trim().toUpperCase() } : {}),
    ...(reputationValue ? { reputationMin: Number(reputationValue) } : {})
  };
  const printing = {
    ...(String(data.get("productId") || "").trim() ? { productId: String(data.get("productId")).trim() } : {}),
    ...(String(data.get("metacardId") || "").trim() ? { metacardId: String(data.get("metacardId")).trim() } : {}),
    ...(String(data.get("expansion") || "").trim() ? { expansion: String(data.get("expansion")).trim() } : {}),
    name: String(data.get("cardName") || "").trim()
  };
  return { cardName: String(data.get("cardName") || "").trim(), printing, finish: String(data.get("finish")), quantity,
    targetCents, targetBasis: String(data.get("targetBasis")), filters };
}

function resetForm(form, intent = null) {
  form.reset();
  form.elements.cardName.value = intent?.cardName || "";
  form.elements.productId.value = intent?.printing?.productId || "";
  form.elements.metacardId.value = intent?.printing?.metacardId || "";
  form.elements.expansion.value = intent?.printing?.expansion || "";
  form.elements.finish.value = intent?.finish || "nonfoil";
  form.elements.quantity.value = String(intent?.quantity || 1);
  form.querySelector('[name="targetBasis"][value="unit"]').checked = true;
  form.elements.cardName.readOnly = Boolean(intent?.cardName);
  // An "Any expansion" rule is identified by its metacard; no product ID is needed then.
  form.elements.productId.required = !intent?.printing?.metacardId;
  form.dataset.editId = "";
  form.dataset.lookupPending = "";
}

export function setLanguageSelect(select, value, doc) {
  const saved = String(value || "");
  if (saved && ![...select.options].some((option) => option.value === saved)) {
    const option = doc.createElement("option");
    option.value = saved;
    option.textContent = `${saved} (saved)`;
    select.append(option);
  }
  select.value = saved;
}

function renderEntries(target, entries) {
  target.replaceChildren();
  for (const entry of entries) {
    const row = document.createElement("article");
    row.className = `watch-entry${entry.paused ? " is-paused" : ""}`;
    row.dataset.watchId = entry.id;
    const printLabel = entry.printing.expansion || entry.printing.name || entry.printing.productId || entry.printing.metacardId;
    const filters = [entry.filters.condition && `Min ${entry.filters.condition}`, entry.filters.language, entry.filters.sellerCountry,
      entry.filters.reputationMin !== undefined && `${entry.filters.reputationMin}% seller rating`].filter(Boolean);
    row.innerHTML = `
      <div class="watch-entry-main"><div class="watch-entry-title"><h3>${escapeHtml(entry.cardName)}</h3><span class="status-pill ${entry.paused ? "muted" : "watch-active"}">${entry.paused ? "Paused" : "Watching"}</span></div>
      <p class="watch-entry-meta">${escapeHtml(printLabel)} · ${entry.finish === "foil" ? "Foil" : "Nonfoil"} · Quantity ${entry.quantity}</p>
      <p class="watch-entry-target">${money(entry.targetCents)} <span>${entry.targetBasis === "unit" ? "per card" : `delivered total for ${entry.quantity}`}</span></p>
      ${filters.length ? `<p class="watch-entry-filters">Filters: ${filters.map(escapeHtml).join(" · ")}</p>` : ""}</div>
      <div class="watch-entry-actions"><button class="ghost-button" type="button" data-action="edit" aria-label="Edit ${escapeHtml(entry.cardName)}">Edit</button>
      <button class="ghost-button" type="button" data-action="toggle" aria-label="${entry.paused ? "Resume" : "Pause"} ${escapeHtml(entry.cardName)}">${entry.paused ? "Resume" : "Pause"}</button>
      <button class="ghost-button watch-delete" type="button" data-action="delete" aria-label="Delete ${escapeHtml(entry.cardName)}">Delete</button></div>`;
    target.append(row);
  }
}

export async function initWatchlistUi({ document: doc = globalThis.document, storage = getStorage() } = {}) {
  if (!doc?.getElementById("watchlistView")) return null;
  const store = createWatchlistStore({ storage });
  const optimizer = doc.getElementById("optimizerView");
  const view = doc.getElementById("watchlistView");
  const openButton = doc.getElementById("openWatchlistView");
  const optimizerButton = doc.getElementById("openOptimizerView");
  const formPanel = doc.getElementById("watchlistFormPanel");
  const form = doc.getElementById("watchlistForm");
  const entriesBox = doc.getElementById("watchlistEntries");
  const empty = doc.getElementById("watchlistEmpty");
  const message = doc.getElementById("watchlistMessage");
  let entries = [];
  let pendingIntent = null;

  function showWatchlist() {
    optimizer.classList.add("hidden"); view.classList.remove("hidden");
    openButton.classList.add("is-active"); openButton.setAttribute("aria-current", "page");
    optimizerButton.classList.remove("is-active"); optimizerButton.removeAttribute("aria-current");
    doc.getElementById("watchlistHeading").focus?.();
  }
  function showOptimizer() {
    view.classList.add("hidden"); optimizer.classList.remove("hidden");
    optimizerButton.classList.add("is-active"); optimizerButton.setAttribute("aria-current", "page");
    openButton.classList.remove("is-active"); openButton.removeAttribute("aria-current");
  }
  function announce(text, kind = "") { message.textContent = text; message.dataset.kind = kind; }
  function render() {
    renderEntries(entriesBox, entries);
    empty.classList.toggle("hidden", entries.length > 0);
    entriesBox.classList.toggle("hidden", entries.length === 0);
  }
  async function reload() { entries = await store.load(); render(); }
  function startAdd(intent = null) {
    resetForm(form, intent);
    form.dataset.source = intent?.source === "wants" ? "wants" : "product";
    doc.getElementById("watchlistFormHeading").textContent = "Add a watch rule";
    formPanel.classList.remove("hidden");
    form.querySelector("[name=cardName]").focus();
    formPanel.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }
  function closeForm() { formPanel.classList.add("hidden"); form.dataset.editId = ""; form.dataset.lookupPending = ""; pendingIntent = null; }

  openButton.addEventListener("click", showWatchlist);
  optimizerButton.addEventListener("click", showOptimizer);
  doc.getElementById("watchlistAddButton").addEventListener("click", () => startAdd());
  doc.getElementById("watchlistEmptyAddButton").addEventListener("click", () => startAdd());
  doc.getElementById("watchlistCancelButton").addEventListener("click", closeForm);
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    try {
      const values = assertWatchIdentity(formValues(form), { lookupPending: form.dataset.lookupPending === "1" });
      const id = form.dataset.editId;
      if (id) {
        await store.update(id, values);
        announce("Watch rule updated.", "success");
      } else {
        const result = await store.add({ ...values, source: form.dataset.source || "product" });
        announce(result.added ? "Card added to your watchlist." : "This printing and finish are already on your watchlist.", result.added ? "success" : "info");
      }
      await reload(); closeForm();
    } catch (error) { announce(error.message || "Could not save this watch rule.", "error"); }
  });
  entriesBox.addEventListener("click", async (event) => {
    const button = event.target.closest("button[data-action]");
    if (!button) return;
    const entry = entries.find((item) => item.id === button.closest("[data-watch-id]")?.dataset.watchId);
    if (!entry) return;
    try {
      if (button.dataset.action === "toggle") {
        await store.setPaused(entry.id, !entry.paused);
        announce(entry.paused ? "Watch rule resumed." : "Watch rule paused.", "success");
      } else if (button.dataset.action === "delete") {
        if (!globalThis.confirm?.(`Delete the watch rule for ${entry.cardName}?`)) return;
        await store.remove(entry.id); announce("Watch rule deleted.", "success");
      } else if (button.dataset.action === "edit") {
        resetForm(form, entry); form.elements.target.value = (entry.targetCents / 100).toFixed(2);
        form.elements.targetBasis.value = entry.targetBasis; form.elements.condition.value = entry.filters.condition || "";
        setLanguageSelect(form.elements.language, entry.filters.language, doc); form.elements.sellerCountry.value = entry.filters.sellerCountry || "";
        form.elements.reputationMin.value = entry.filters.reputationMin ?? ""; form.dataset.editId = entry.id;
        doc.getElementById("watchlistFormHeading").textContent = `Edit ${entry.cardName}`;
        formPanel.classList.remove("hidden"); form.querySelector("[name=target]").focus(); return;
      }
      await reload();
    } catch (error) { announce(error.message || "Could not update this watch rule.", "error"); }
  });

  try { await reload(); }
  catch (error) {
    entries = []; render(); empty.classList.add("hidden"); entriesBox.classList.remove("hidden");
    entriesBox.textContent = "Saved data is not displayed because it could not be validated.";
    announce(`Your saved watchlist could not be read: ${error.message || "unsupported or invalid data"}`, "error");
  }
  async function consumeIntent() {
    try {
      const stored = await storage.get(WATCH_INTENT_KEY);
      const intent = stored?.[WATCH_INTENT_KEY];
      if (isWatchIntent(intent)) {
        await storage.set({ [WATCH_INTENT_KEY]: null });
        let guide = null;
        if (intent.lookupProductId && !intent.printing.productId && !intent.printing.metacardId) {
          guide = await Promise.resolve().then(() => storage.get(PRICE_GUIDE_STORAGE_KEY))
            .then((data) => data?.[PRICE_GUIDE_STORAGE_KEY] || null).catch(() => null);
        }
        const resolved = resolveWatchIntent(intent, guide);
        showWatchlist(); startAdd(resolved.intent); form.dataset.source = intent.source === "wants" ? "wants" : "product";
        if (resolved.unresolved) {
          pendingIntent = intent;
          form.dataset.lookupPending = "1";
          announce(`${resolved.note} The guide download is user-started and about 50 MB.`, "error");
        } else {
          announce("Choose a target and confirm this card’s watch rule.", "info");
        }
      }
    } catch (error) { announce(error.message || "Could not read the card to watch.", "error"); }
  }
  if (globalThis.location?.protocol === "chrome-extension:") {
    initPriceGuideControl({
      document: doc,
      onLoaded(cache) {
        if (resolvePendingForm(form, pendingIntent, cache)) announce("Price guide loaded. This card’s watch rule is ready: choose a target and save.", "success");
        else announce("Price guide loaded.", "success");
      }
    });
  }
  // The background worker focuses an existing app tab when one is already open.
  // Leave the draft for that tab even when the side panel is running.
  if (globalThis.location?.protocol === "chrome-extension:" && location.pathname.endsWith("/index.html")) {
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area === "local" && changes[WATCH_INTENT_KEY]?.newValue) consumeIntent();
    });
    await consumeIntent();
  }
  return { store, showWatchlist, reload };
}
