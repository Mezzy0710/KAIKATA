// Price against parcels: what the user can choose instead of the cheapest plan. Pure; every total
// comes from the injected optimizer (optimizeCart), so shipping, trustee fee, wants rules and stock
// limits are the ones of the plan itself.
//
//  - parcelPlans / parcelSearch: the cheapest plan found for each lower number of parcels.
//  - cards / switchCard: the other loaded offers of a card, and the whole total after switching.
//  - locks: plans that keep an offer the user chose.
//
// A parcel is one seller shipment, as in "8 sellers" of the plan. A plan is only offered when it holds
// every wanted copy and all its costs are known or estimated: a missing card or an unknown shipping
// price must never look like a saving.
//
// The parcel search is a heuristic (proven: false). For each count it ranks sets of sellers with a
// rough cost, lets the optimizer price the best ones, corrects the rough costs with those results
// and repeats. A cheaper plan can exist; say "found", not "the cheapest possible".
const EPSILON = 0.005;
const PRICED_PER_ROUND = 12;
const MAX_ROUNDS = 5;
const START_SETS = 4;
const MAX_ALL_SETS = 3000; // up to this many sets of one size are all ranked
const UNUSABLE = 1e6; // rough cost of a missing copy or of a seller with unknown shipping
const TRACKED_FROM = 25; // € per parcel: shipping and fee change here, so rough costs are kept apart
const TRACKED_SURCHARGE = 2.5; // first guess only, until the optimizer priced such a parcel

const keyOf = (offer) => `${offer.sellerIndex}:${offer.itemIndex}`;
const roundMoney = (value) => Math.round(value * 100) / 100;
const sellersOf = (result) => result.usedSellers.map(({ sellerIndex }) => sellerIndex);

function problemOf(result) {
  if (result.insufficientGroups.length) return "missing-copies";
  return result.totalIncomplete ? "unknown-costs" : null;
}

// sellers, offerGroups: what `plan` was optimized with. everyOffer(): the same groups with every
// loaded offer the rules allow, also those the optimizer did not compare.
// optimize(sellers, offerGroups, { allows }) → optimizeCart result; allows(offer, demandIndex).
// accepts(offer, demandIndex): the user's variant preferences.
export function createPlanChoices({ sellers, offerGroups, everyOffer = () => offerGroups, plan, optimize, accepts = () => true }) {
  let every = null;
  const allGroups = () => (every ??= everyOffer());

  function parcelSearch({ locks = [], known = [] } = {}) {
    const groups = locks.length ? withLockedOffers(offerGroups, locks) : offerGroups;
    const lockedKeys = new Map(locks.map(({ card, other }) => [card.demandIndex, keyOf(other.offer)]));
    const allows = (offer, demandIndex) => !lockedKeys.has(demandIndex) || lockedKeys.get(demandIndex) === keyOf(offer);
    const base = locks.length ? optimize(sellers, groups, { allows }) : plan;
    const problem = problemOf(base);
    const found = new Map(); // parcels → cheapest result
    let runs = locks.length ? 1 : 0;
    const steps = problem ? [][Symbol.iterator]() : searchSteps({
      base, known, found, sellerCount: sellers.length,
      demands: demandsOf(base, groups, (offer, demandIndex) => allows(offer, demandIndex) && accepts(offer, demandIndex)),
      price: (set) => {
        runs += 1;
        return optimize(sellers, groups, { allows: (offer, demandIndex) => set.has(offer.sellerIndex) && allows(offer, demandIndex) });
      }
    });
    return {
      // One optimizer run (a few ms) or one ranking per call; false when the search has ended.
      next: () => !steps.next().done,
      outcome() {
        const plans = parcelRows(found);
        return {
          state: problem ? "unavailable" : "ready",
          reason: problem,
          plans,
          // Above 0: the search found a better plan than the one on screen.
          cheaperThanPlan: !problem && !locks.length && plans.length ? Math.max(0, roundMoney(plan.selectedTotal - plans[0].total)) : 0,
          runs,
          proven: false
        };
      }
    };
  }

  return {
    parcelSearch,
    parcelPlans(options) {
      const search = parcelSearch(options);
      while (search.next());
      return search.outcome();
    },

    // One row per card of the plan: the offers it uses, then the others, cheapest first.
    cards(from = plan) {
      return allGroups().flatMap((group, demandIndex) => {
        const used = new Map(from.allocations.filter((entry) => entry.demandIndex === demandIndex).map((entry) => [keyOf(entry), entry.quantity]));
        const offers = group.offers.filter((offer) => accepts(offer, demandIndex) && Number.isFinite(offer.unitPrice) && offer.quantity > 0);
        const current = offers.filter((offer) => used.has(keyOf(offer))).map((offer) => ({ offer, quantity: used.get(keyOf(offer)) }));
        if (!current.length) return [];
        const wanted = current.reduce((sum, { quantity }) => sum + quantity, 0);
        const unitPrice = current.reduce((sum, { offer, quantity }) => sum + quantity * offer.unitPrice, 0) / wanted;
        return [{
          demandIndex, cardName: current[0].offer.cardName, wanted, current,
          others: offers.filter((offer) => !used.has(keyOf(offer))).sort((a, b) => a.unitPrice - b.unitPrice)
            .map((offer) => ({ offer, unitDifference: roundMoney(offer.unitPrice - unitPrice) }))
        }];
      });
    },

    // All copies of one card move to another offer; every other card stays where it is.
    // extra and parcelChange compare with `from`.
    switchCard(card, other, { from = plan } = {}) {
      const kept = new Set(from.allocations.map((entry) => `${entry.demandIndex}|${keyOf(entry)}`));
      const chosen = keyOf(other.offer);
      const result = optimize(sellers, allGroups(), {
        allows: (offer, demandIndex) => (demandIndex === card.demandIndex ? keyOf(offer) === chosen : kept.has(`${demandIndex}|${keyOf(offer)}`))
      });
      const problem = problemOf(result) || problemOf(from);
      if (problem) {
        return {
          state: problem === "missing-copies" ? "too-few-copies" : problem, extra: null, total: null, parcels: null, parcelChange: null,
          available: other.offer.quantity, wanted: card.wanted, estimated: false, result: null
        };
      }
      return {
        state: "ready",
        extra: roundMoney(result.selectedTotal - from.selectedTotal),
        total: roundMoney(result.selectedTotal),
        parcels: result.usedSellers.length,
        parcelChange: result.usedSellers.length - from.usedSellers.length,
        available: other.offer.quantity, wanted: card.wanted,
        estimated: result.estimated || from.estimated,
        result
      };
    }
  };
}

// A chosen offer may be one that the optimizer did not compare.
function withLockedOffers(offerGroups, locks) {
  const groups = [...offerGroups];
  for (const { card, other } of locks) {
    const group = groups[card.demandIndex];
    if (!group.offers.some((offer) => keyOf(offer) === keyOf(other.offer))) groups[card.demandIndex] = { ...group, offers: [...group.offers, other.offer] };
  }
  return groups;
}

// Cheapest first; a row stays only if it needs fewer parcels than every cheaper one.
function parcelRows(found) {
  const rows = [];
  for (const [parcels, result] of [...found].sort((a, b) => (Math.abs(a[1].selectedTotal - b[1].selectedTotal) < EPSILON ? a[0] - b[0] : a[1].selectedTotal - b[1].selectedTotal))) {
    if (rows.length && parcels >= rows.at(-1).parcels) continue;
    const cheapest = rows[0]?.result || result;
    rows.push({
      parcels, total: roundMoney(result.selectedTotal), extra: roundMoney(result.selectedTotal - cheapest.selectedTotal),
      estimated: result.estimated || cheapest.estimated, result
    });
  }
  return rows;
}

// Wanted copies per demand and its usable offers, cheapest first.
function demandsOf(base, groups, usable) {
  const wanted = new Map();
  for (const { demandIndex, quantity } of base.allocations) wanted.set(demandIndex, (wanted.get(demandIndex) || 0) + quantity);
  return [...wanted].map(([demandIndex, copies]) => ({
    copies,
    offers: groups[demandIndex].offers
      .filter((offer) => usable(offer, demandIndex) && Number.isFinite(offer.unitPrice) && offer.quantity > 0)
      .map(({ sellerIndex, unitPrice, quantity }) => ({ sellerIndex, unitPrice, quantity }))
      .sort((a, b) => a.unitPrice - b.unitPrice)
  }));
}

function* searchSteps({ base, known, found, sellerCount, demands, price }) {
  const rough = createRoughCost(demands, sellerCount);
  const priced = new Set();
  const setKey = (set) => [...set].sort((a, b) => a - b).join(",");
  const record = (result) => {
    rough.learn(result);
    if (problemOf(result)) return;
    const parcels = result.usedSellers.length;
    if (!found.has(parcels) || result.selectedTotal < found.get(parcels).selectedTotal - EPSILON) found.set(parcels, result);
  };
  [base, ...known].forEach(record);

  const offering = [...new Set(demands.flatMap(({ offers }) => offers.map(({ sellerIndex }) => sellerIndex)))];
  let starts = [new Set(sellersOf(base))];
  for (let parcels = base.usedSellers.length - 1; parcels >= 1; parcels -= 1) {
    for (let round = 0; round < MAX_ROUNDS; round += 1) {
      const before = found.get(parcels)?.selectedTotal ?? Infinity;
      const own = found.has(parcels) ? [new Set(sellersOf(found.get(parcels)))] : [];
      const ranked = rankSets([...own, ...starts], parcels, offering, rough.cost, setKey);
      yield;
      const next = ranked.filter(({ key, cost }) => cost < UNUSABLE && !priced.has(key)).slice(0, PRICED_PER_ROUND);
      for (const { key, set } of next) {
        priced.add(key);
        record(price(set));
        yield;
      }
      starts = [...own, ...ranked.slice(0, START_SETS).map(({ set }) => set)];
      if (!next.length || (round > 0 && !((found.get(parcels)?.selectedTotal ?? Infinity) < before - EPSILON))) break;
    }
    // Fewer sellers cannot hold what this many could not.
    if (![...found.keys()].some((count) => count <= parcels)) return;
  }
}

// Sets of `size` sellers, best rough cost first. All of them if there are few. Otherwise those seen on
// the way down from the start sets and from all sellers together: drop sellers until the size fits,
// then exchange one seller while that helps.
function rankSets(starts, size, offering, cost, setKey) {
  const seen = new Map();
  const look = (set) => {
    const key = setKey(set);
    if (!seen.has(key)) seen.set(key, { key, set, cost: cost(set) });
    return seen.get(key);
  };
  const best = (sets) => sets.reduce((low, entry) => (!low || entry.cost < low.cost ? entry : low), null);
  if (combinations(offering.length, size) <= MAX_ALL_SETS) {
    everySet(offering, size, look);
    starts = [];
  } else {
    starts = [...starts, new Set(offering)];
  }
  for (const start of starts) {
    let set = start;
    while (set.size > size) {
      const smaller = [...set].map((sellerIndex) => without(set, sellerIndex));
      set = set.size - 1 === size ? best(smaller.map(look)).set : best(smaller.map((entry) => ({ set: entry, cost: cost(entry) }))).set;
    }
    let current = look(set);
    for (;;) {
      const exchanged = best([...current.set].flatMap((out) => offering.filter((sellerIndex) => !current.set.has(sellerIndex))
        .map((sellerIndex) => look(without(current.set, out).add(sellerIndex)))));
      if (!exchanged || exchanged.cost >= current.cost - EPSILON) break;
      current = exchanged;
    }
  }
  return [...seen.values()].sort((a, b) => a.cost - b.cost);
}

function combinations(count, size) {
  let result = 1;
  for (let index = 0; index < size; index += 1) result = result * (count - index) / (index + 1);
  return result;
}

function everySet(offering, size, visit, from = 0, chosen = []) {
  if (chosen.length === size) return void visit(new Set(chosen));
  for (let index = from; index <= offering.length - (size - chosen.length); index += 1) everySet(offering, size, visit, index + 1, [...chosen, offering[index]]);
}

function without(set, sellerIndex) {
  const smaller = new Set(set);
  smaller.delete(sellerIndex);
  return smaller;
}

// Only ranks sets, never shown: each card from its cheapest seller in the set, plus the shipping
// and fee last seen for that seller (below and from 25 € apart), or the average of the others.
function createRoughCost(demands, sellerCount) {
  const fixed = [new Map(), new Map()];
  const average = [0, 0];
  const band = (value) => (value >= TRACKED_FROM ? 1 : 0);
  const values = new Float64Array(sellerCount);
  return {
    learn(result) {
      for (const { sellerIndex, articleValue, totalCost } of result.sellerCosts) {
        fixed[band(articleValue)].set(sellerIndex, Number.isFinite(totalCost) ? totalCost : UNUSABLE);
      }
      fixed.forEach((costs, index) => {
        const usable = [...costs.values()].filter((value) => value < UNUSABLE);
        average[index] = usable.length ? usable.reduce((sum, value) => sum + value, 0) / usable.length : null;
      });
      average[0] ??= Math.max(0, (average[1] ?? 0) - TRACKED_SURCHARGE);
      average[1] ??= average[0] + TRACKED_SURCHARGE;
    },
    cost(set) {
      let total = 0;
      for (const sellerIndex of set) values[sellerIndex] = 0;
      for (const { copies, offers } of demands) {
        let left = copies;
        for (const offer of offers) {
          if (!set.has(offer.sellerIndex)) continue;
          const taken = Math.min(left, offer.quantity);
          total += taken * offer.unitPrice;
          values[offer.sellerIndex] += taken * offer.unitPrice;
          left -= taken;
          if (!left) break;
        }
        total += left * UNUSABLE;
      }
      for (const sellerIndex of set) if (values[sellerIndex] > 0) total += fixed[band(values[sellerIndex])].get(sellerIndex) ?? average[band(values[sellerIndex])];
      return total;
    }
  };
}
