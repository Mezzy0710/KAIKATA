// The exact calculation in tests: the solver itself, small orders, and every plan of an order tried one by one.
import loadHighs from "../../vendor/highs/highs.mjs";
import { estimateSellerCost } from "../../src/seller-cost.mjs?v=20261227b1";
import { exactFigures, exactRows } from "../../src/exact-plan.mjs?v=20261227b1";
import { start, state } from "./december.mjs";

// Cardmarket: more than 8 copies of one product only from one seller. chosen: [[offer, copies], …].
export const breaksLimit = (chosen) => [...new Set(chosen.map(([{ productId }]) => productId).filter(Boolean))].some((product) => {
  const own = chosen.filter(([{ productId }]) => productId === product);
  return own.reduce((sum, [, copies]) => sum + copies, 0) > 8 && own.some(([{ sellerIndex }]) => sellerIndex !== own[0][0].sellerIndex);
});

export const highs = await loadHighs();
export function random(seed) { return () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; }; }

// wants: { card: copies }. shops: [name, country, [[card, price, copies], …]].
export function order(wants, shops) {
  const { sellers } = start({ sellers: shops.map(([sellerName, sellerCountry, items]) => ({
    sellerName, sellerCountry, countrySource: "manual", shippingMethod: "", trackingStatus: "untracked", shippingValue: 0, trusteeValue: null, articleValue: 0, total: null,
    items: items.map(([cardName, price, quantity], index) => ({ id: `${sellerName}-${index}`, cardName, setName: "", condition: "NM", language: "English", quantity, price }))
  })) });
  Object.assign(state.desiredQuantityByCard, wants);
  return sellers;
}

// Cards wanted several times: 151.04 for the search, 147.09 at best (tests/exact-plan.mjs).
export const missed = () => order({ "Card A": 4, "Card B": 2, "Card C": 3, "Card D": 3, "Card E": 2, "Card F": 2 }, [
  ["S0", "Spain", [["Card B", 9.87, 1], ["Card E", 0.4, 3]]], ["S1", "France", [["Card A", 8.07, 3], ["Card B", 8.54, 2], ["Card C", 5.24, 4], ["Card F", 2.12, 4]]],
  ["S2", "Spain", [["Card A", 5.36, 4], ["Card B", 11.41, 1], ["Card C", 5.06, 3], ["Card D", 23.89, 1], ["Card E", 0.44, 3], ["Card F", 2.54, 4]]],
  ["S3", "Italy", [["Card B", 9.13, 4], ["Card C", 4.02, 3], ["Card E", 0.61, 1], ["Card F", 1.84, 4]]], ["S4", "France", [["Card B", 9.28, 4], ["Card E", 0.38, 4], ["Card F", 1.31, 1]]],
  ["S5", "Germany", [["Card B", 11.08, 1], ["Card C", 6.47, 4], ["Card D", 19.29, 1], ["Card E", 0.54, 1], ["Card F", 1.46, 2]]],
  ["S6", "Germany", [["Card A", 6.31, 2], ["Card B", 11.01, 1], ["Card C", 5.41, 1], ["Card D", 26, 1], ["Card E", 0.64, 1], ["Card F", 2.01, 3]]]]);

// The cheapest total per number of shipments: Map shipments → total. Null if there are too many plans to try.
// Written without any code of the search or the solver's model; only the price of a parcel is the app's.
export function everyPlan(problem, sellers, { allows = () => true, most = 200000, limit = false } = {}) {
  const ways = problem.demands.flatMap(({ demandId, desiredQuantity }, demandIndex) => {
    if (!desiredQuantity) return [];
    const offers = problem.eligibleByDemand.get(demandId).filter((offer) => allows(offer, demandIndex)), list = [];
    (function split(at, left, chosen) {
      if (!left) return void list.push(chosen);
      if (at === offers.length) return;
      for (let copies = Math.min(left, offers[at].quantity); copies >= 0; copies -= 1) split(at + 1, left - copies, copies ? [...chosen, [offers[at], copies]] : chosen);
    })(0, desiredQuantity, []);
    return [list];
  });
  if (ways.reduce((product, list) => product * list.length, 1) > most) return null;
  const prices = new Map(), lowest = new Map();
  const parcelPrice = (sellerIndex, parcel) => {
    const key = `${sellerIndex}|${[...parcel].map(([item, { copies }]) => `${item}x${copies}`).sort()}`;
    if (!prices.has(key)) prices.set(key, estimateSellerCost(sellers[sellerIndex], sellerIndex, [...parcel.values()].map(({ offer, copies }) => ({ ...offer, requiredQuantity: copies })), problem.shippingCalibration.recordsBySellerIndex).totalCost);
    return prices.get(key);
  };
  (function choose(at, chosen) {
    if (at < ways.length) return ways[at].forEach((way) => choose(at + 1, [...chosen, ...way]));
    if (limit && breaksLimit(chosen)) return;
    const parcels = new Map();
    let total = 0;
    for (const [offer, copies] of chosen) {
      total += offer.unitPrice * copies;
      if (!parcels.has(offer.sellerIndex)) parcels.set(offer.sellerIndex, new Map());
      const parcel = parcels.get(offer.sellerIndex), entry = parcel.get(offer.itemIndex) || { offer, copies: 0 };
      entry.copies += copies;
      if (entry.copies > offer.quantity) return;
      parcel.set(offer.itemIndex, entry);
    }
    for (const [sellerIndex, parcel] of parcels) total += parcelPrice(sellerIndex, parcel);
    if (total < (lowest.get(parcels.size) ?? Infinity)) lowest.set(parcels.size, total);
  })(0, []);
  return lowest;
}
export const lowestOf = (lowest, atMost = null) => Math.min(...[...lowest].filter(([parcels]) => atMost === null || parcels <= atMost).map(([, total]) => total));

// createExactRunner() without a worker: the calculation waits in `queue` until a test lets it run.
// Figures beside the offers wait apart, for drainFigures().
export function exactInPage() {
  const self = { queue: [], jobs: [], working: true, available: () => self.working, figures: [], stop() { self.queue = []; self.figures = []; },
    start({ input, job, onRow, onEnd }) {
      self.queue = []; self.figures = [];
      if (job.figures) return void self.figures.push(() => { for (const row of exactFigures({ highs, input, job })) onRow(row); onEnd(); });
      self.jobs.push(job);
      self.queue = [() => { for (const row of exactRows({ highs, input, job })) onRow(row); onEnd(); }];
    },
    drain() { while (self.queue.length) self.queue.shift()(); }, drainFigures() { while (self.figures.length) self.figures.shift()(); } };
  return self;
}
