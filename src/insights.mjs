/**
 * Price facts from trend history. Pure; no DOM. Prices in EUR, null = no observation.
 *
 * These are statements about the past only: advice to wait was tested and did not hold, so nothing
 * here gives advice.
 */
import { withoutBlips } from './blips.mjs';

export const WINDOW_DAYS = 90;
export const MIN_DAYS = 30;            // below this only today's price is shown
export const PANEL_SHARE = 0.8;        // a printing needs a price on this share of the window's days to be compared over time
export const STEADY_SHARE = 0.05;      // changes below 5% or 5 cents count as steady
export const STEADY_EUR = 0.05;
export const MAX_LOW_TO_TREND = 2;     // cheapest offer above twice the trend: nobody can buy near that trend

const seen = Number.isFinite;
const round = (x) => Math.round(x * 100) / 100;

function change(values, back) {
  const now = values.at(-1), before = values[values.length - 1 - back];
  if (!seen(now) || !seen(before)) return null;
  const eur = round(now - before), share = now / before - 1;
  return { from: before, eur, share, direction: Math.abs(share) < STEADY_SHARE || Math.abs(eur) < STEADY_EUR ? 'steady' : eur > 0 ? 'rising' : 'falling' };
}

/** Facts for one price series. Status: none (never a price), stale (no price today), short (too few days), ok. */
export function priceFacts(days, prices, { window = WINDOW_DAYS, minDays = MIN_DAYS } = {}) {
  const start = Math.max(0, days.length - window), values = days.slice(start).map((_, i) => prices?.[start + i] ?? null), dates = days.slice(start);
  const observed = values.filter(seen), lastSeen = values.findLastIndex(seen);
  const out = { status: 'ok', observedDays: observed.length, windowDays: values.length, today: values.at(-1) ?? null, lastDate: dates[lastSeen] ?? null, lastPrice: values[lastSeen] ?? null };
  if (!observed.length) return { ...out, status: 'none' };
  if (out.today === null) return { ...out, status: 'stale' };
  if (observed.length < minDays) return { ...out, status: 'short' };
  const sorted = [...observed].sort((a, b) => a - b), n = sorted.length, low = sorted[0], high = sorted[n - 1];
  return {
    ...out,
    low: { price: low, lastDate: dates[values.lastIndexOf(low)] }, high: { price: high, lastDate: dates[values.lastIndexOf(high)] },
    median: round((sorted[Math.floor((n - 1) / 2)] + sorted[Math.floor(n / 2)]) / 2),
    // Null when the price never moved: a flat line has no position.
    position: high > low ? (out.today - low) / (high - low) : null,
    daysCheaper: observed.filter((p) => p < out.today).length, daysSame: observed.filter((p) => p === out.today).length, daysDearer: observed.filter((p) => p > out.today).length,
    change7: change(values, 7), change30: change(values, 30),
  };
}

/**
 * Facts for several printings of a card: all of them or a chosen subset. Never an average.
 *
 * Today's ranking uses every printing. The history uses only printings with a price on most days of the window.
 * Otherwise a cheap printing that enters the data late looks like a price drop: on 2026-12-21 every printing without
 * a MTGJSON backfill appeared at once. For the same reason a day is left out when a compared printing has no price
 * that day and its last known price was below that day's cheapest.
 *
 * A printing is set aside when it has no offer today, or when even its cheapest offer costs more than twice its trend.
 * Such trends exist (foil Sol Ring from expansion 3459: trend 0.02 EUR, no offer) and would win every ranking.
 */
export function scopeFacts(days, cards, scope, finish = 'normal', { window = WINDOW_DAYS, minDays = MIN_DAYS } = {}) {
  const ids = [...new Set([...scope].map(String))].sort((a, b) => a - b), last = days.length - 1, start = Math.max(0, days.length - window);
  // Prices that jump far away for a day or two are data errors and would become the range's lowest or highest price.
  const cleaned = new Map(ids.map((id) => [id, withoutBlips(cards[id]?.[finish]?.trend ?? [])])), trend = (id) => cleaned.get(id).prices;
  const low = (id) => cards[id]?.[finish]?.low?.[last], anyLow = ids.some((id) => seen(low(id)));
  const usable = (p) => !anyLow || (seen(low(p.idProduct)) && low(p.idProduct) <= MAX_LOW_TO_TREND * p.price);
  const withTrend = ids.map((idProduct) => ({ idProduct, price: trend(idProduct)[last] })).filter((p) => seen(p.price)).sort((a, b) => a.price - b.price || a.idProduct - b.idProduct);
  const priced = withTrend.filter(usable), setAside = withTrend.filter((p) => !usable(p)).map((p) => ({ ...p, low: low(p.idProduct) ?? null }));
  const need = Math.ceil(PANEL_SHARE * (days.length - start));
  const compared = ids.filter((id) => !setAside.some((p) => p.idProduct === id) && days.filter((_, i) => i >= start && seen(trend(id)[i])).length >= Math.max(need, minDays));
  const lastKnown = new Map(), leaders = new Map(compared.map((id) => [id, 0]));
  let daysLeftOut = 0;
  const series = days.map((_, i) => {
    if (i < start) return null;
    let min = null, hidden = Infinity;
    for (const id of compared) {
      const p = trend(id)[i];
      if (seen(p)) { lastKnown.set(id, p); if (min === null || p < min) min = p; } else if (lastKnown.has(id)) hidden = Math.min(hidden, lastKnown.get(id));
    }
    if (min === null) return null;
    if (hidden < min) { daysLeftOut++; return null; }
    for (const id of compared) if (trend(id)[i] === min) leaders.set(id, leaders.get(id) + 1);
    return min;
  });
  const cheapest = priced[0] ?? null;
  return {
    finish, printings: ids.length, pricedToday: priced.length, setAside, compared, daysLeftOut,
    cheapest: cheapest && { price: cheapest.price, idProducts: priced.filter((p) => p.price === cheapest.price).map((p) => p.idProduct) },
    median: priced[Math.floor((priced.length - 1) / 2)] ?? null, dearest: priced.at(-1) ?? null,
    ranking: priced,
    blipsLeftOut: compared.reduce((n, id) => n + cleaned.get(id).blips.filter((i) => i >= start).length, 0),
    // False: today's cheapest printing has no usable history, so the history below describes other printings.
    cheapestHasHistory: !!cheapest && priced.some((p) => p.price === cheapest.price && compared.includes(p.idProduct)),
    history: { ...priceFacts(days, series, { window, minDays }), series },
    leaders: [...leaders].filter(([, n]) => n).map(([idProduct, n]) => ({ idProduct, days: n })).sort((a, b) => b.days - a.days || a.idProduct - b.idProduct),
  };
}
