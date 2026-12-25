// Price against parcels: what the user can choose instead of the cheapest plan. Pure; every total
// comes from the injected optimizer (optimizeCart), so shipping, trustee fee, wants rules and stock
// limits are the ones of the plan itself.
//
//  - parcelPlans / parcelSearch: the cheapest plan found for each lower number of parcels.
//  - cards / switchCard: the other loaded offers of a card, and the whole total after switching.
//  - swapCard: the cheapest plan found at once around a new choice; planFrom: a plan from its listings;
//    planOf: a plan from its allocations (exact-plan.mjs).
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
const PRICED_PER_ROUND = 20;
const MAX_ROUNDS = 5;
const SETTLED_SETS = 3; // per count, the best sets get the full search
const START_SETS = 4;
const MAX_ALL_SETS = 3000; // up to this many sets of one size are all ranked
const UNUSABLE = 1e6; // rough cost of a missing copy or of a seller with unknown shipping
const TRACKED_FROM = 25; // € per parcel: shipping and fee change here, so rough costs are kept apart
const TRACKED_SURCHARGE = 2.5; // first guess only, until the optimizer priced such a parcel
const LEAVABLE_SELLERS = 8; // swapCard: sellers tried as the one to do without

export const listingKey = (offer) => keyOf(offer);

const keyOf = (offer) => `${offer.sellerIndex}:${offer.itemIndex}`;
const roundMoney = (value) => Math.round(value * 100) / 100;
const sellersOf = (result) => result.usedSellers.map(({ sellerIndex }) => sellerIndex);

function problemOf(result) {
  if (result.insufficientGroups.length) return "missing-copies";
  return result.totalIncomplete ? "unknown-costs" : null;
}

// sellers, offerGroups: what `plan` was optimized with. everyOffer(): the same groups with every
// loaded offer the rules allow, also those the optimizer did not compare.
// optimize(sellers, offerGroups, { allows, quick, costs }) → optimizeCart result; allows(offer, demandIndex);
// quick: a faster, rougher search; costs: a cache for the runs to share.
// accepts(offer, demandIndex): the user's variant preferences.
// heldFrom: demands from this index on are copies already in the user's cart (plan-hold.mjs): they stay in every
// plan and have no row of their own. settled: names of the cards whose copies are all there.
export function createPlanChoices({ sellers, offerGroups, everyOffer = () => offerGroups, plan, optimize, accepts = () => true, heldFrom = Infinity, settled = [] }) {
  let every = null;
  const costs = new Map(); // seller costs, shared by all runs below: same sellers, same shipping data
  const allGroups = () => (every ??= everyOffer());

  function parcelSearch({ locks = [], known = [] } = {}) {
    const groups = locks.length ? withLockedOffers(offerGroups, locks) : offerGroups;
    const lockedKeys = new Map(locks.map(({ card, other }) => [card.demandIndex, keyOf(other.offer)]));
    const allows = (offer, demandIndex) => !lockedKeys.has(demandIndex) || lockedKeys.get(demandIndex) === keyOf(offer);
    const base = locks.length ? optimize(sellers, groups, { allows, costs }) : plan;
    const problem = problemOf(base);
    const found = new Map(); // parcels → cheapest result
    // A known plan is a bound only if it keeps the chosen offers itself.
    const bounds = known.filter((result) => result.allocations.every((entry) => allows(entry, entry.demandIndex)));
    let runs = locks.length ? 1 : 0;
    const steps = problem ? [][Symbol.iterator]() : searchSteps({
      // What the search finds depends on what it starts from. Without locks it starts from the plan of
      // the run alone, so after a reload it finds what it found before; known plans only compete at the end.
      base, known: locks.length ? bounds : [], found, sellerCount: sellers.length,
      demands: demandsOf(base, groups, (offer, demandIndex) => allows(offer, demandIndex) && accepts(offer, demandIndex)),
      price: (set, quick) => {
        runs += 1;
        return optimize(sellers, groups, { quick, costs, allows: (offer, demandIndex) => set.has(offer.sellerIndex) && allows(offer, demandIndex) });
      }
    });
    return {
      // One optimizer run (a few ms) or one ranking per call; false when the search has ended.
      next: () => !steps.next().done,
      outcome() {
        if (!problem && !locks.length) bounds.forEach((result) => keepCheapest(found, result));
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

  const choices = {
    parcelSearch, settled,
    parcelPlans(options) {
      const search = parcelSearch(options);
      while (search.next());
      return search.outcome();
    },

    // One row per card of the plan: the offers it uses, then the others, cheapest first. held: also the copies in the cart.
    cards(from = plan, { held = false } = {}) {
      return allGroups().flatMap((group, demandIndex) => {
        if (!held && demandIndex >= heldFrom) return [];
        const used = new Map(from.allocations.filter((entry) => entry.demandIndex === demandIndex).map((entry) => [keyOf(entry), entry.quantity]));
        const offers = group.offers.filter((offer) => accepts(offer, demandIndex) && Number.isFinite(offer.unitPrice) && offer.quantity > 0);
        const current = offers.filter((offer) => used.has(keyOf(offer))).map((offer) => ({ offer, quantity: used.get(keyOf(offer)) }));
        if (!current.length) return [];
        const wanted = current.reduce((sum, { quantity }) => sum + quantity, 0);
        const unitPrice = current.reduce((sum, { offer, quantity }) => sum + quantity * offer.unitPrice, 0) / wanted;
        return [{
          demandIndex, demand: group.cardName, cardName: current[0].offer.cardName, wanted, current,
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
        costs,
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
    },

    // What choosing an offer does, for the figure beside it: like switchCard, but the other cards may
    // move too, among the sellers of the plan and the new one. locks: the choices made before.
    // maxParcels: the number of parcels the user chose; a plan that keeps it is preferred, also when it
    // is dearer. A search with this lock and this result as `known` is never dearer than the figure.
    swapCard(card, other, { from = plan, locks = [], maxParcels = Infinity } = {}) {
      const alone = choices.switchCard(card, other, { from });
      if (alone.state !== "ready") return alone;
      const chosen = [...locks.filter((lock) => lock.card.demandIndex !== card.demandIndex), { card, other }];
      const groups = withLockedOffers(offerGroups, chosen);
      const lockedKeys = new Map(chosen.map((lock) => [lock.card.demandIndex, keyOf(lock.other.offer)]));
      const found = [alone.result];
      const planWith = (set) => {
        const result = optimize(sellers, groups, { quick: true, costs, allows: (offer, demandIndex) => set.has(offer.sellerIndex)
          && (!lockedKeys.has(demandIndex) || lockedKeys.get(demandIndex) === keyOf(offer)) });
        if (!problemOf(result)) found.push(result);
      };
      planWith(new Set([...sellersOf(from), other.offer.sellerIndex]));
      if (found.every((result) => result.usedSellers.length > maxParcels)) {
        const needed = new Set(chosen.map((lock) => lock.other.offer.sellerIndex));
        const last = found.at(-1);
        [...last.sellerCosts].filter(({ sellerIndex }) => !needed.has(sellerIndex)).sort((a, b) => a.articleValue - b.articleValue).slice(0, LEAVABLE_SELLERS)
          .forEach(({ sellerIndex }) => planWith(without(new Set(sellersOf(last)), sellerIndex)));
      }
      const kept = found.filter((result) => result.usedSellers.length <= maxParcels);
      const result = (kept.length ? kept : found).reduce((low, entry) => (entry.selectedTotal < low.selectedTotal - EPSILON ? entry : low));
      return {
        ...alone, result,
        extra: roundMoney(result.selectedTotal - from.selectedTotal), total: roundMoney(result.selectedTotal),
        parcels: result.usedSellers.length, parcelChange: result.usedSellers.length - from.usedSellers.length,
        estimated: result.estimated || from.estimated
      };
    },

    // The plan that uses only these listings (listingKey), null when they no longer hold every copy.
    planFrom(keys) {
      const result = optimize(sellers, allGroups(), { costs, allows: (offer) => keys.has(keyOf(offer)) });
      return problemOf(result) ? null : result;
    },
    planOf(allocations) {
      const result = optimize(sellers, allGroups(), { costs, picks: allocations });
      return problemOf(result) ? null : result;
    }
  };
  return choices;
}

// found: parcels → cheapest usable plan.
function keepCheapest(found, result) {
  if (problemOf(result)) return;
  const parcels = result.usedSellers.length;
  if (!found.has(parcels) || result.selectedTotal < found.get(parcels).selectedTotal - EPSILON) found.set(parcels, result);
}

// The same rows with the plans that the exact calculation found (exact-plan.mjs): the cheaper ones count.
// outcome null: the search has not ended yet.
export function withExactPlans(outcome, results) {
  if (outcome?.state === "unavailable" || !results.length) return outcome;
  const found = new Map((outcome?.plans || []).map(({ parcels, result }) => [parcels, result]));
  results.forEach((result) => keepCheapest(found, result));
  return { ...(outcome || { state: "ready", reason: null }), plans: parcelRows(found) };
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
  const quick = new Map(); // used sellers → quickly priced plan
  const setKey = (set) => [...set].sort((a, b) => a - b).join(",");
  const record = (result) => {
    rough.learn(result);
    keepCheapest(found, result);
  };
  [base, ...known].forEach(record);

  const offering = [...new Set(demands.flatMap(({ offers }) => offers.map(({ sellerIndex }) => sellerIndex)))];
  const cover = greedyCover(demands);
  let starts = [new Set(sellersOf(base))];
  for (let parcels = base.usedSellers.length - 1; parcels >= 1; parcels -= 1) {
    for (let round = 0; round < MAX_ROUNDS; round += 1) {
      const before = found.get(parcels)?.selectedTotal ?? Infinity;
      const own = found.has(parcels) ? [new Set(sellersOf(found.get(parcels)))] : [];
      const ranked = rankSets([...own, ...starts, cover], parcels, offering, rough.cost, setKey);
      yield;
      const next = ranked.filter(({ key, cost }) => cost < UNUSABLE && !priced.has(key)).slice(0, PRICED_PER_ROUND);
      for (const { key, set } of next) {
        priced.add(key);
        const result = price(set, true);
        record(result);
        if (!problemOf(result)) quick.set(sellersOf(result).join(","), { set: new Set(sellersOf(result)), result });
        yield;
      }
      starts = [...own, ...ranked.slice(0, START_SETS).map(({ set }) => set)];
      if (!next.length || (round > 0 && !((found.get(parcels)?.selectedTotal ?? Infinity) < before - EPSILON))) break;
    }
    // The quick ranking runs chose the sellers; the full search settles the cards among them.
    const best = [...quick.values()].filter(({ result }) => result.usedSellers.length === parcels)
      .sort((a, b) => a.result.selectedTotal - b.result.selectedTotal).slice(0, SETTLED_SETS);
    for (const { set } of best) {
      record(price(set, false));
      yield;
    }
    // Fewer sellers cannot hold what this many could not.
    if (![...found.keys()].some((count) => count <= parcels)) return;
  }
}

// Few sellers that hold every card: always the one with the most cards still missing.
function greedyCover(demands) {
  const holders = demands.map(({ copies, offers }) => new Set(offers.filter(({ quantity }) => quantity >= copies).map(({ sellerIndex }) => sellerIndex)));
  const cover = new Set();
  for (let open = holders.filter((entry) => entry.size); open.length; open = open.filter((entry) => ![...cover].some((sellerIndex) => entry.has(sellerIndex)))) {
    const count = new Map();
    for (const entry of open) for (const sellerIndex of entry) count.set(sellerIndex, (count.get(sellerIndex) || 0) + 1);
    cover.add([...count].reduce((most, entry) => (entry[1] > most[1] ? entry : most))[0]);
  }
  return cover;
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
