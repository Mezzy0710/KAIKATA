// The exact calculation in tests: the solver itself, small orders, and every plan of an order tried one by one.
import loadHighs from "../../vendor/highs/highs.mjs";
import { estimateSellerCost } from "../../src/seller-cost.mjs?v=20261225z3";
import { exactRows } from "../../src/exact-plan.mjs?v=20261225z3";
import { start, state } from "./december.mjs";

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

// The cheapest total per number of shipments: Map shipments → total. Null if there are too many plans to try.
// Written without any code of the search or the solver's model; only the price of a parcel is the app's.
export function everyPlan(problem, sellers, { allows = () => true, most = 200000 } = {}) {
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
export function exactInPage() {
  const self = { queue: [], jobs: [], working: true, available: () => self.working, stop() { self.queue = []; },
    start({ input, job, onRow, onEnd }) {
      self.jobs.push(job);
      self.queue = [() => { for (const row of exactRows({ highs, input, job })) onRow(row); onEnd(); }];
    },
    drain() { while (self.queue.length) self.queue.shift()(); } };
  return self;
}
