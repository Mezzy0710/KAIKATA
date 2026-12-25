// Short data errors in trend histories. Pure. null = no observation.
const seen = Number.isFinite;
export const middle = (v) => { const s = v.filter(seen).sort((a, b) => a - b); return s.length ? (s[(s.length - 1) >> 1] + s[s.length >> 1]) / 2 : NaN; };

/**
 * Removes one or two day blips: a price more than twice, or less than half, the usual price on BOTH sides.
 * A lasting jump stays, and the last days stay too, because nobody knows yet whether they will last.
 */
export function withoutBlips(prices) {
  const out = [...prices], blips = [];
  for (let i = 1; i < prices.length - 1; i++) {
    if (!seen(prices[i])) continue;
    const before = middle(prices.slice(Math.max(0, i - 4), i)), after = middle(prices.slice(i + 1, i + 5));
    if ((prices[i] > 2 * before && prices[i] > 2 * after) || (prices[i] < before / 2 && prices[i] < after / 2)) { out[i] = null; blips.push(i); }
  }
  return { prices: out, blips };
}
