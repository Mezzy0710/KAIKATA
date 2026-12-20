// Deterministic market signals from Cardmarket's aggregate daily guide.
// This module never models stock, sellers, filters, shipping, trustee fees, or delivery.
import { PRICE_GUIDE_MAX_AGE_MS } from "./price-guide.mjs";

export const WATCHLIST_SIGNALS_SCHEMA_VERSION = 1;

function finitePositive(value) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : null;
}

function euroValueToCents(value) {
  const euros = finitePositive(value);
  if (euros === null) return null;
  return Math.round((euros + Number.EPSILON) * 100);
}

function validGuideDate(value) {
  if (typeof value !== "string" && typeof value !== "number") return null;
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) ? timestamp : null;
}

/** Product ids whose exact printing can be requested from Step 9. */
export function watchedProductIds(entries = []) {
  return [...new Set(entries
    .map((entry) => Number(entry?.printing?.productId))
    .filter((id) => Number.isSafeInteger(id) && id > 0))].sort((a, b) => a - b);
}

function evaluateFreshness(guideResult, now, maxAgeMs) {
  if (guideResult?.freshness !== "fresh") {
    return { fresh: false, value: guideResult?.freshness === "stale" ? "stale" : "unavailable", reason: "guide-cache-not-fresh" };
  }
  const cache = guideResult.cache;
  const savedAt = Number(cache?.savedAt);
  if (!Number.isFinite(savedAt) || savedAt > now || now - savedAt >= maxAgeMs) {
    return { fresh: false, value: "stale", reason: "guide-cache-stale" };
  }
  const guideDateMs = validGuideDate(cache?.priceGuideCreatedAt);
  if (guideDateMs === null) {
    return { fresh: false, value: "unknown", reason: "guide-date-unavailable" };
  }
  if (guideDateMs > now || now - guideDateMs >= maxAgeMs) {
    return { fresh: false, value: "stale", reason: "guide-date-stale" };
  }
  return { fresh: true, value: "fresh", reason: null };
}

function unavailableMetric(metric, reason) {
  return { metric, valueCents: null, targetCents: null, triggered: false, reason };
}

/**
 * Evaluate low and trend guide metrics against unit-price targets.
 * Entries with a delivered target are unsupported until E9/A5.
 */
export function evaluateWatchlistSignals(entries = [], guideResult, { now = Date.now(), maxAgeMs = PRICE_GUIDE_MAX_AGE_MS } = {}) {
  const checkedAt = new Date(now).toISOString();
  const freshness = evaluateFreshness(guideResult, now, maxAgeMs);
  const cache = guideResult?.cache ?? null;
  const guideDate = cache?.priceGuideCreatedAt ?? null;
  const lookup = guideResult?.lookup;
  const results = entries.map((entry) => {
    const reasons = [];
    const signal = {
      entryId: entry?.id ?? null,
      cardName: entry?.cardName ?? null,
      printing: entry?.printing ?? null,
      finish: entry?.finish ?? null,
      targetBasis: entry?.targetBasis ?? null,
      targetCents: Number.isSafeInteger(entry?.targetCents) ? entry.targetCents : null,
      status: "not-triggered",
      triggered: false,
      guideDate,
      freshness: freshness.value,
      metrics: [],
      reasons
    };

    if (entry?.paused === true) {
      signal.status = "paused";
      signal.reasons.push("rule-paused");
      return signal;
    }
    if (entry?.targetBasis === "delivered") {
      signal.status = "unsupported";
      signal.reasons.push("delivered-target-requires-a5");
      return signal;
    }
    if (entry?.targetBasis !== "unit" || !Number.isSafeInteger(entry?.targetCents) || entry.targetCents < 1) {
      signal.status = "unsupported";
      signal.reasons.push("invalid-or-unsupported-target");
      return signal;
    }
    const idProduct = Number(entry?.printing?.productId);
    if (!Number.isSafeInteger(idProduct) || idProduct <= 0) {
      signal.status = "unavailable";
      signal.reasons.push("exact-printing-id-unavailable");
      return signal;
    }
    if (!freshness.fresh) {
      signal.status = freshness.value === "unknown" ? "unavailable" : "stale";
      signal.reasons.push(freshness.reason);
      return signal;
    }
    const product = lookup?.productFor?.(idProduct);
    if (!product) {
      signal.status = "unavailable";
      signal.reasons.push("printing-not-covered-by-guide");
      return signal;
    }
    const foil = entry.finish === "foil";
    const rawMetrics = [
      ["low", foil ? product["low-foil"] : product.low, lookup.lowFor?.({ idProduct, foil })],
      ["trend", foil ? product["trend-foil"] : product.trend, lookup.trendFor?.({ idProduct, foil })]
    ];
    for (const [metric, rawValue, indexedValue] of rawMetrics) {
      const valueCents = euroValueToCents(indexedValue);
      if (valueCents === null) {
        signal.metrics.push(unavailableMetric(metric, rawValue === 0 || rawValue === "0" ? "price-zero" : "price-missing-or-invalid"));
        continue;
      }
      signal.metrics.push({
        metric,
        valueCents,
        targetCents: entry.targetCents,
        triggered: valueCents <= entry.targetCents,
        reason: valueCents <= entry.targetCents ? "at-or-below-target" : "above-target"
      });
    }
    signal.triggered = signal.metrics.some((metric) => metric.triggered);
    signal.status = signal.triggered ? "triggered" : signal.metrics.every((metric) => metric.valueCents === null) ? "unavailable" : "not-triggered";
    if (signal.metrics.some((metric) => metric.valueCents === null)) signal.reasons.push("one-or-more-guide-metrics-unavailable");
    return signal;
  });
  const triggered = results.flatMap((result) => result.metrics
    .filter((metric) => metric.triggered)
    .map((metric) => ({
      entryId: result.entryId,
      cardName: result.cardName,
      printing: result.printing,
      finish: result.finish,
      metric: metric.metric,
      valueCents: metric.valueCents,
      targetCents: metric.targetCents,
      guideDate: result.guideDate
    })));
  return {
    schemaVersion: WATCHLIST_SIGNALS_SCHEMA_VERSION,
    checkedAt,
    guideDate,
    freshness: freshness.value,
    marketSignalOnly: true,
    triggered,
    entries: results
  };
}
