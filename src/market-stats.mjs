/**
 * Statistics for a trend history. Pure; no DOM. Prices in EUR, null = no observation.
 *
 * Only measures that held up on this data are here. Nothing here predicts a price.
 */
import { middle, withoutBlips } from './blips.mjs';

export const HORIZONS = [7, 30, 90];
export const NEEDED_DAYS = 0.8;             // share of the 91 days that must have a price
export const ROUGH_MOVES = 10, USABLE_MOVES = 20; // days on which the trend changed; below 10 volatility does not repeat
export const LABEL_SHARE = 0.2, LABEL_DISTANCE = 0.05;

const seen = Number.isFinite;
export const spread = (v) => { const m = v.reduce((a, b) => a + b, 0) / v.length; return Math.sqrt(v.reduce((a, b) => a + (b - m) ** 2, 0) / v.length); };
const quantileOf = (v, p) => { const s = [...v].sort((a, b) => a - b); return s[Math.round(p * (s.length - 1))]; };

/** Price on a day, or the day before if that day is missing. */
const at = (p, i) => (i < 0 ? null : seen(p[i]) ? p[i] : i > 0 && seen(p[i - 1]) ? p[i - 1] : null);

export function weeklyChanges(prices) {
  const out = [];
  for (let i = 7; i < prices.length; i++) { const now = at(prices, i), before = at(prices, i - 7); if (now && before) out.push(Math.log(now / before)); }
  return out;
}

/** Low or high: in the outer 20% of its days AND at least 5% (and 5 cents) from its middle price. */
export function placeLabel(prices) {
  const v = prices.filter(seen), today = prices.at(-1), mid = middle(v);
  if (!seen(today) || !v.length) return null;
  const share = (f) => v.filter(f).length / v.length, off = Math.abs(today - mid) >= 0.05 - 1e-9;
  if (off && today <= mid * (1 - LABEL_DISTANCE) && share((p) => p < today) <= LABEL_SHARE) return 'low';
  if (off && today >= mid * (1 + LABEL_DISTANCE) && share((p) => p > today) <= LABEL_SHARE) return 'high';
  return 'normal';
}

const change = (now, before) => ({ share: now / before - 1, eur: now - before });

/** @param {(number|null)[]} prices one per calendar day, last = today */
export function cardStatistics(prices) {
  const all = prices.slice(-91), { prices: p, blips } = withoutBlips(all), today = p.at(-1) ?? null;
  const observed = p.filter(seen);
  let moves = 0, last = null;
  for (const x of observed) { if (last !== null && x !== last) moves++; last = x; }
  const out = { today, observedDays: observed.length, moves, blips: blips.map((i) => ({ daysAgo: all.length - 1 - i, price: all[i] })) };
  if (today === null) return { ...out, level: 'none', reason: 'no-price-today' };
  if (all.length < 91 || observed.length < NEEDED_DAYS * 91) return { ...out, level: 'none', reason: 'short-history' };
  const weeks = weeklyChanges(p), weekly = spread(weeks), typical = quantileOf(weeks.map(Math.abs), 0.8);
  out.level = moves < ROUGH_MOVES ? 'weak' : moves < USABLE_MOVES ? 'rough' : 'usable';
  // 91 days hold about 12 separate weeks; the 95% range of a standard deviation from 12 values is 0.71 to 1.70 times it.
  out.volatility = { weekly, low: 0.71 * weekly, high: 1.7 * weekly, typical, typicalEur: today * (Math.exp(typical) - 1), oneJump: weekly > 2 * typical };
  out.returns = Object.fromEntries(HORIZONS.map((h) => {
    const before = at(p, 90 - h);
    if (!before) return [h, null];
    const swings = weekly > 0 ? Math.log(today / before) / (weekly * Math.sqrt(h / 7)) : 0;
    return [h, { ...change(today, before), before, swings }];
  }));
  const window = p.slice(-90), w = window.filter(seen);
  out.place = { label: placeLabel(window), low: Math.min(...w), high: Math.max(...w), middle: middle(w), days: w.length, cheaper: w.filter((x) => x < today).length, dearer: w.filter((x) => x > today).length };
  return out;
}
