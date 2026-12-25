// The statistics behind the price screens, on invented series.
import assert from 'node:assert/strict';
import { priceFacts, scopeFacts } from '../src/insights.mjs';
import { withoutBlips } from '../src/blips.mjs';
import { cardStatistics, placeLabel } from '../src/market-stats.mjs';

const calendar = (from, count) => Array.from({ length: count }, (_, i) => new Date(Date.parse(from) + i * 86400000).toISOString().slice(0, 10));
const near = (a, b, e = 1e-9) => assert.ok(Math.abs(a - b) < e, `${a} is not ${b}`);
const days = calendar('2026-01-01', 90);
const line = (f) => days.map((_, i) => f(i));
const cards = (o) => Object.fromEntries(Object.entries(o).map(([id, v]) => [id, { normal: Array.isArray(v) ? { trend: v } : v }]));
const last = (v) => days.map((_, i) => (i === 89 ? v : null));

// Range, position, day counts and direction.
{
  const f = priceFacts(days, line((i) => (i < 60 ? 10 : i < 89 ? 6 : 7)));
  assert.equal(f.status, 'ok'); assert.equal(f.position, 0.25); assert.equal(f.median, 10);
  assert.deepEqual([f.daysCheaper, f.daysSame, f.daysDearer], [29, 1, 60]);
  assert.deepEqual([f.low.price, f.low.lastDate, f.high.lastDate], [6, days[88], days[59]]);
  assert.equal(f.change30.direction, 'falling'); assert.equal(f.change30.eur, -3); assert.equal(f.change7.direction, 'rising');
  const long = calendar('2025-12-01', 121);
  assert.equal(priceFacts(long, long.map((_, i) => (i === 0 ? 1 : 5))).low.price, 5);
  assert.equal(priceFacts(days, line((i) => (i < 80 ? 100 : 104))).change30.direction, 'steady');
  assert.equal(priceFacts(days, line((i) => (i < 80 ? 0.1 : 0.13))).change30.direction, 'steady');
  assert.equal(priceFacts(days, line(() => 2)).position, null);
  assert.equal(priceFacts(days, []).status, 'none');
  const stale = priceFacts(days, line((i) => (i < 89 ? 3 : null)));
  assert.equal(stale.status, 'stale'); assert.equal(stale.position, undefined);
  const short = priceFacts(days, line((i) => (i >= 61 ? 3 : null)));
  assert.equal(short.status, 'short'); assert.equal(short.observedDays, 29);
  assert.equal(priceFacts(days, line((i) => (i >= 60 ? 3 : null))).status, 'ok');
  assert.equal(priceFacts(days, line((i) => (i === 59 ? null : 3))).change30, null);
}
// Several printings.
{
  const s = scopeFacts(days, cards({ 1: line(() => 5), 2: line(() => 5), 3: line(() => 200), 4: line(() => 9) }), ['1', '2', '3', '4']);
  assert.deepEqual(s.cheapest, { price: 5, idProducts: ['1', '2'] }); assert.deepEqual(s.median, { idProduct: '2', price: 5 });
  assert.equal(s.dearest.price, 200); assert.deepEqual(s.leaders, [{ idProduct: '1', days: 90 }, { idProduct: '2', days: 90 }]);
  // A cheap printing that joins late is not a price drop.
  const late = scopeFacts(days, cards({ 1: line(() => 10), 2: last(4) }), ['1', '2']);
  assert.equal(late.cheapest.price, 4); assert.equal(late.cheapestHasHistory, false);
  assert.deepEqual(late.compared, ['1']); assert.equal(late.history.low.price, 10); assert.equal(late.history.change30.direction, 'steady');
  // A day on which the cheapest printing is missing is left out, not filled.
  const gap = scopeFacts(days, cards({ 1: line((i) => (i === 50 ? null : 4)), 2: line(() => 10) }), ['1', '2']);
  assert.equal(gap.history.series[50], null); assert.equal(gap.daysLeftOut, 1); assert.equal(gap.history.high.price, 4);
  const other = scopeFacts(days, cards({ 1: line(() => 4), 2: line((i) => (i === 50 ? null : 10)) }), ['1', '2']);
  assert.equal(other.daysLeftOut, 0); assert.equal(other.history.series[50], 4);
  // A trend nobody can buy at does not win.
  const trap = scopeFacts(days, cards({ 1: { trend: line(() => 0.02), low: last(null) }, 2: { trend: line(() => 1), low: last(3) }, 3: { trend: line(() => 8), low: last(6) } }), ['1', '2', '3']);
  assert.deepEqual(trap.cheapest.idProducts, ['3']); assert.deepEqual(trap.setAside.map((p) => p.low), [null, 3]); assert.deepEqual(trap.compared, ['3']);
  const c = cards({ 1: line(() => 5), 2: line(() => 7) }); c[2].foil = { trend: line(() => 1) };
  assert.equal(scopeFacts(days, c, ['2']).cheapest.price, 7); assert.equal(scopeFacts(days, c, ['1', '2'], 'foil').cheapest.price, 1);
  assert.equal(scopeFacts(days, c, ['99']).cheapest, null);
}
// Statistics of one series.
{
  const year = calendar('2026-01-01', 91), of = (f) => year.map((_, i) => f(i));
  assert.deepEqual(withoutBlips([10, 10, 10, 0.02, 10, 10, 10]).blips, [3]);
  assert.deepEqual(withoutBlips([10, 10, 10, 40, 41, 10, 10, 10, 10]).blips, [3, 4]);
  assert.deepEqual(withoutBlips([1, 1, 1, 1, 90, 90, 90, 90]).blips, []);
  assert.deepEqual(withoutBlips([10, 10, 10, 10, 30]).blips, []);
  assert.equal(withoutBlips([10, 10, 10, 0.02, 10, 10, 10]).prices[3], null);
  const up = cardStatistics(of((i) => 100 + i));
  near(up.returns[90].share, 0.9); near(up.returns[30].eur, 30); assert.equal(up.level, 'usable');
  const bounce = cardStatistics(of((i) => (i % 14 < 7 ? 10 : 12)));
  near(bounce.returns[90].share, 0); assert.ok(bounce.volatility.weekly > 0.15);
  assert.equal(placeLabel([...Array(89).fill(10), 10.4]), 'normal'); assert.equal(placeLabel([...Array(89).fill(10), 10.6]), 'high');
  assert.equal(placeLabel([...Array(89).fill(10), 9]), 'low'); assert.equal(placeLabel([...Array(60).fill(10), ...Array(30).fill(9)]), 'low');
  assert.equal(placeLabel([...Array(89).fill(0.1), 0.13]), 'normal'); assert.equal(placeLabel([1, null]), null);
  const few = cardStatistics(of((i) => (i < 60 ? 1.3 : i < 80 ? 15 : 14.5)));
  assert.equal(few.level, 'weak'); assert.equal(few.moves, 2);
  assert.equal(cardStatistics(of((i) => 10 + Math.min(i, 12))).level, 'rough');
  assert.equal(cardStatistics(of((i) => (i < 40 ? null : 5))).reason, 'short-history'); assert.equal(cardStatistics([5]).level, 'none');
  assert.equal(cardStatistics(of((i) => (i < 90 ? 5 : null))).reason, 'no-price-today');
  const flat = cardStatistics(of(() => 5)); assert.equal(flat.level, 'weak'); assert.equal(flat.volatility.weekly, 0);
  assert.equal(cardStatistics(of((i) => (i < 45 ? 10 : 30) + (i % 3) * 0.05)).volatility.oneJump, true);
}
console.log('✓ price statistics');
