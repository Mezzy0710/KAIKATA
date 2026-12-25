// A3 consumes local observations only. Browser delivery is deliberately separate from history.
import { createGuideStore } from "./guide-store.mjs";
import { cacheProducts, createPriceGuideLookup } from "./price-guide.mjs";
import { evaluateWatchlistSignals } from "./watchlist-signals.mjs";
import { matchWatchOffers } from "./watchlist-offers.mjs";
import { createWatchlistStore } from "./watchlist.mjs";

export const ALERTS_KEY = "kaikataWatchAlertsV1";
export const OFFERS_KEY = "cartforgeCandidatesV1";
const DAY = 86400000;
// A guide day counts until the next one can be there: Cardmarket makes the file at about 02:45
// Berlin, the public price files hold it from about 12:40, so in the morning the newest day is
// up to 34 hours old. With 24 hours a panel opened only in the morning never raised an alert.
export const GUIDE_ALERT_MAX_AGE_MS = 36 * 3600000;
const initial = () => ({ schemaVersion: 1, enabled: false, muted: [], history: [], crossings: {} });

function observations(entries, guide, captures, now) {
  const events = [];
  if (guide?.schemaVersion === 1 && cacheProducts(guide).length > 0) {
    const signals = evaluateWatchlistSignals(entries, {
      cache: guide, lookup: createPriceGuideLookup(guide), freshness: "fresh"
    }, { now, maxAgeMs: GUIDE_ALERT_MAX_AGE_MS });
    for (const signal of signals.entries) {
      for (const metric of signal.metrics) {
        // Only a price somebody sells at: the trend can lie far below the lowest offer, and the
        // Watchlist row counts the lowest offer alone.
        if (metric.metric !== "low" || !Number.isSafeInteger(metric.valueCents) || metric.valueCents <= 0) continue;
        events.push({ ruleId: signal.entryId, kind: "guide", metric: metric.metric,
          unitCents: metric.valueCents, observedAt: Date.parse(signal.guideDate) });
      }
    }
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

// What a price is compared with. A crossing seen before the watch was edited says nothing about it now.
const settingsOf = rule => JSON.stringify([rule.printing.productId, rule.printing.metacardId, rule.finish, rule.quantity,
  rule.targetCents, rule.targetBasis, Object.entries(rule.filters || {}).sort()]);

export function updateAlerts(state, entries, guide, captures, now) {
  const rules = new Map(entries.map(rule => [rule.id, rule]));
  const crossings = {};
  for (const [key, previous] of Object.entries(state.crossings)) {
    const rule = rules.get(previous.ruleId);
    if (rule && (!previous.settings || previous.settings === settingsOf(rule))) crossings[key] = previous;
  }
  const muted = state.muted.filter(id => rules.has(id));
  const added = [];
  for (const event of observations(entries, guide, captures, now)) {
    const rule = rules.get(event.ruleId);
    const key = JSON.stringify([rule.id, event.kind, event.metric ?? event.articleId]);
    const prior = crossings[key];
    if (!Number.isFinite(event.observedAt) || event.observedAt > now ||
        now - event.observedAt >= (event.kind === 'guide' ? GUIDE_ALERT_MAX_AGE_MS : DAY) || prior?.observedAt >= event.observedAt) continue;
    const below = event.unitCents <= rule.targetCents;
    crossings[key] = { ruleId: rule.id, observedAt: event.observedAt, below, unitCents: event.unitCents, settings: settingsOf(rule) };
    if (!below || prior?.below || muted.includes(rule.id)) continue;
    added.push({ ...event, cardName: rule.cardName, finish: rule.finish, targetCents: rule.targetCents,
      id: crypto.randomUUID(), createdAt: now, acknowledged: false });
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
    switch (action.type) {
      case "read": return state;
      case "enable": next = { ...state, enabled: action.value === true }; break;
      case "mute": {
        const ids = new Set(state.muted);
        if (action.value) ids.add(action.ruleId);
        else ids.delete(action.ruleId);
        next = { ...state, muted: [...ids] };
        break;
      }
      case "acknowledge":
        next = { ...state, history: state.history.map(item =>
          item.id === action.id ? { ...item, acknowledged: true } : item) };
        break;
      case "check": {
        const entries = await watchlist.load();
        // Without readable daily prices the offers of the sellers are still checked.
        const guide = await guides.load().catch(error => { console.warn("Price alerts: the daily prices could not be read.", error?.message); return null; });
        const captures = action.captures === undefined ? (await storage.get(OFFERS_KEY))[OFFERS_KEY] : action.captures;
        ({ next, added } = updateAlerts(state, entries, guide, captures, now()));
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
  const source = item.kind === "guide" ? "Guide " + item.metric + " · market signal only"
    : "Seller " + item.seller + " · verify stock before buying";
  return source + " · €" + (item.unitCents / 100).toFixed(2) + " each";
}
