// A3 consumes local observations only. Browser delivery is deliberately separate from history.
import { createGuideStore } from "./guide-store.mjs";
import { GUIDE_MAX_AGE_MS, OFFER_MAX_AGE_MS, guideOffer } from "./price-hit.mjs";
import { matchWatchOffers } from "./watchlist-offers.mjs";
import { createWatchlistStore } from "./watchlist.mjs";

export const ALERTS_KEY = "kaikataWatchAlertsV1";
export const OFFERS_KEY = "cartforgeCandidatesV1";
const initial = () => ({ schemaVersion: 1, enabled: false, muted: [], history: [], crossings: {} });

function observations(entries, guide, captures, now) {
  const events = [];
  for (const rule of entries) {
    // Only a price somebody sells at: the trend can lie far below the lowest offer.
    const offer = guideOffer(rule, guide, now);
    if (offer) events.push({ ruleId: rule.id, kind: "guide", metric: "low", ...offer });
  }
  for (const capture of Object.values(captures ?? {})) {
    for (const rule of entries) {
      for (const row of matchWatchOffers(rule, capture, now).rows) {
        // Only a fully eligible offer whose sole rejection is price can re-arm this listing.
        if (row.uncertain.length || row.rejected.some(reason => reason !== "price")) continue;
        events.push({ ruleId: rule.id, kind: "offer", seller: row.seller, articleId: row.articleId,
          available: row.available, unitCents: row.unitCents, observedAt: Date.parse(row.capturedAt) });
      }
    }
  }
  return events;
}

// What a price was compared with. The order is that of the stored crossings: only ever add at the end.
const settingsOf = rule => JSON.stringify([rule.printing.productId, rule.printing.metacardId, rule.finish, rule.quantity,
  rule.targetCents, rule.targetBasis, Object.entries(rule.filters || {}).sort(),
  // Left out when empty, so a watch saved before 3.11.0 still reads as unchanged.
  ...(rule.printing.excluded ? [rule.printing.excluded] : [])]);
const conditionOf = rule => rule.filters?.condition || "";
// What changed between two settings: the card itself, or your price and condition.
function changes(before, after) {
  const [a, b] = [before, after].map(text => {
    const [productId, metacardId, finish, , targetCents, targetBasis, filters] = JSON.parse(text);
    return { card: [productId, metacardId, finish], wish: [targetCents, targetBasis, Object.fromEntries(filters).condition] };
  });
  const differ = key => JSON.stringify(a[key]) !== JSON.stringify(b[key]);
  return { card: differ("card"), wish: differ("wish") };
}

/**
 * Compares all prices with the watches. An alert is raised when a price comes to or below that of the watch.
 * After an edit the same prices are compared again, but only a changed price or condition may alert a second
 * time about prices that were already there. `unmuted`: this watch was just unmuted. If its price is still a
 * hit it alerts, once, whatever happened before.
 */
export function updateAlerts(state, entries, guide, captures, now, { unmuted = "" } = {}) {
  const rules = new Map(entries.map(rule => [rule.id, rule]));
  const crossings = {}, beforeEdit = {}, newWish = new Set();
  for (const [key, previous] of Object.entries(state.crossings)) {
    const rule = rules.get(previous.ruleId);
    if (!rule || rule.id === unmuted) continue;
    const settings = settingsOf(rule);
    if (!previous.settings || previous.settings === settings) { crossings[key] = previous; continue; }
    const { card, wish } = changes(previous.settings, settings);
    if (wish) newWish.add(rule.id);
    else if (!card) {
      // Copies, language or seller: the daily guide knows none of them, an offer is judged again.
      if (JSON.parse(key)[1] === "guide") crossings[key] = { ...previous, settings };
      else beforeEdit[key] = previous;
    }
  }
  // Edited after its last alert, and the price was already there then.
  const wasTold = (rule, event) => {
    const last = !newWish.has(rule.id) && state.history.find(item => item.ruleId === rule.id);
    return Boolean(last) && Date.parse(rule.updatedAt) > last.createdAt && event.observedAt <= last.createdAt
      && last.targetCents === rule.targetCents && (last.condition ?? conditionOf(rule)) === conditionOf(rule);
  };
  const muted = state.muted.filter(id => rules.has(id));
  const added = [];
  for (const event of observations(entries, guide, captures, now)) {
    const rule = rules.get(event.ruleId);
    const key = JSON.stringify([rule.id, event.kind, event.metric ?? event.articleId]);
    const prior = crossings[key];
    if (!Number.isFinite(event.observedAt) || event.observedAt > now ||
        now - event.observedAt >= (event.kind === "guide" ? GUIDE_MAX_AGE_MS : OFFER_MAX_AGE_MS) || prior?.observedAt >= event.observedAt) continue;
    const below = event.unitCents <= rule.targetCents;
    crossings[key] = { ruleId: rule.id, observedAt: event.observedAt, below, unitCents: event.unitCents, settings: settingsOf(rule) };
    if (!below || prior?.below || muted.includes(rule.id)) continue;
    if (rule.id !== unmuted && (beforeEdit[key]?.below || wasTold(rule, event))) continue;
    added.push({ ...event, cardName: rule.cardName, finish: rule.finish, targetCents: rule.targetCents, condition: conditionOf(rule),
      ...(rule.printing.productId ? {} : rule.printing.excluded ? { somePrintings: true } : { anyPrinting: true }), id: crypto.randomUUID(), createdAt: now, acknowledged: false });
  }
  if (unmuted && added.length > 1) {
    // One press, one alert: an offer that was read on a seller's page says more than the daily guide.
    const mine = added.filter(item => item.ruleId === unmuted)
      .sort((a, b) => (b.kind === "offer") - (a.kind === "offer") || a.unitCents - b.unitCents);
    for (const item of mine.slice(1)) added.splice(added.indexOf(item), 1);
  }
  return { added, next: { ...state, muted, crossings, checkedAt: now,
    history: [...added, ...state.history].slice(0, 200) } };
}

// One writer in the extension worker. Persist before delivery so a restart cannot repeat a toast.
export function createAlertService({ storage, notify, now = Date.now, guides = createGuideStore({ storage }) }) {
  const watchlist = createWatchlistStore({ storage });
  let queue = Promise.resolve();
  async function run(action) {
    const stored = (await storage.get(ALERTS_KEY))[ALERTS_KEY];
    const state = stored === undefined ? initial() : stored;
    if (state?.schemaVersion !== 1 || !Array.isArray(state.history) ||
        !Array.isArray(state.muted) || !state.crossings) throw new Error("Unreadable alert history.");
    let next = state;
    let added = [];
    const check = async (from, captures, options) => {
      const entries = await watchlist.load();
      // Without readable daily prices the offers of the sellers are still checked.
      const guide = await guides.load().catch(error => { console.warn("Price alerts: the daily prices could not be read.", error?.message); return null; });
      return updateAlerts(from, entries, guide, captures ?? (await storage.get(OFFERS_KEY))[OFFERS_KEY], now(), options);
    };
    switch (action.type) {
      case "read": return state;
      case "enable": next = { ...state, enabled: action.value === true }; break;
      case "mute": {
        const ids = new Set(state.muted);
        if (action.value) ids.add(action.ruleId);
        else ids.delete(action.ruleId);
        next = { ...state, muted: [...ids] };
        // A price that fell while the watch was muted was noted without an alert.
        if (!action.value && state.muted.includes(action.ruleId)) ({ next, added } = await check(next, undefined, { unmuted: action.ruleId }));
        break;
      }
      case "acknowledge":
        next = { ...state, history: state.history.map(item =>
          item.id === action.id ? { ...item, acknowledged: true } : item) };
        break;
      case "check": {
        ({ next, added } = await check(state, action.captures));
        break;
      }
      default: throw new Error("Unknown alert action.");
    }
    await storage.set({ [ALERTS_KEY]: next });
    if (next.enabled) {
      for (const item of added) {
        try { await notify(item); }
        catch (error) { console.warn("Desktop alert unavailable. Saved in history.", error.message); }
      }
    }
    return next;
  }
  return action => {
    const pending = queue.then(() => run(action));
    queue = pending.catch(() => {});
    return pending;
  };
}

export function alertText(item) {
  const euro = cents => "€" + (cents / 100).toFixed(2);
  const yours = euro(item.unitCents) + ", your price " + euro(item.targetCents) + ".";
  if (item.kind === "offer") return "Price hit: " + item.seller + " offers it for " + yours + " Check the stock before you buy.";
  // Saved before 3.2.1, when the trend raised alerts too.
  if (item.metric === "trend") return "Trend price " + yours;
  return "Price hit: lowest offer " + yours + (item.anyPrinting || item.somePrintings
    ? (item.somePrintings ? " Cheapest of your printings" : " Cheapest printing") + ", any country, condition or language." : " Any country, condition or language.");
}
