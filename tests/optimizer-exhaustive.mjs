import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { buildShippingIndex } from "../src/parser.mjs";
import { __testing } from "../src/app.mjs";
import { improveSmallCartSelection } from "../src/optimizer-small-cart.mjs";
import { assertListingCapacity } from "../src/optimizer-search.mjs?v=20261223d";

const shippingData = JSON.parse(await readFile(new URL("../shipping_data.json", import.meta.url), "utf8"));
__testing.state.shippingData = shippingData;
__testing.state.variantPreferences = {};
const shippingRecords = buildShippingIndex(shippingData);
const EPSILON = 0.005;

function seller(sellerName, entries, shippingCost = 0) {
  return {
    sellerName,
    sellerCountry: "Germany",
    countrySource: "manual",
    shippingMethod: "Standardbrief",
    trackingStatus: "untracked",
    shippingValue: shippingCost,
    shippingCostOverride: shippingCost,
    trusteeValue: 0,
    articleValue: entries.reduce((sum, item) => sum + item.price * (item.quantity ?? 1), 0),
    total: null,
    items: entries.map((item, index) => ({
      id: `${sellerName}-${index}`,
      cardName: item.cardName,
      condition: "Near Mint",
      quantity: item.quantity ?? 1,
      price: item.price,
      foil: item.foil,
      rawLine: `${item.quantity ?? 1}x ${item.cardName} ${item.price}`
    }))
  };
}

function listingKey(offer) {
  return `${offer.sellerIndex}:${offer.itemIndex}`;
}

// Build the oracle's demand and listing table straight from seller rows. This does not
// use buildOfferGroups, demand-fill, or any production search move generator.
function oracleGroups(sellers, desiredByCard = {}) {
  const byCard = new Map();
  sellers.forEach((source, sellerIndex) => {
    source.items.forEach((item, itemIndex) => {
      const cardName = item.cardName;
      if (!byCard.has(cardName)) byCard.set(cardName, []);
      byCard.get(cardName).push({
        cardName,
        sellerName: source.sellerName,
        sellerIndex,
        itemIndex,
        unitPrice: Number(item.price),
        quantity: Number(item.quantity ?? 1)
      });
    });
  });
  return [...byCard.entries()].map(([cardName, candidates]) => ({
    cardName,
    requiredQuantity: Number(desiredByCard[cardName] ?? 1),
    candidates
  }));
}

// Exhaustively enumerate complete assignments, enforcing exclusions and shared physical
// listing stock. The existing scorer is used only for the objective; seller charges are
// therefore applied once per used seller under the production scoring contract.
function enumerateFeasible(groups, sellers, excludedListingKeys = new Set()) {
  let examined = 0;
  const selection = new Array(groups.length);
  const usedByListing = new Map();
  let best = null;

  const visit = (groupIndex) => {
    if (groupIndex === groups.length) {
      examined += 1;
      const score = __testing.scoreSelection(selection, sellers, shippingRecords);
      if (!best || __testing.isBetterScore(score, best.score)) {
        best = { score, selectedOffers: [...selection] };
      }
      return;
    }

    const group = groups[groupIndex];
    const requiredQuantity = Number(group.requiredQuantity ?? 1);
    for (const candidate of group.candidates) {
      const key = listingKey(candidate);
      if (excludedListingKeys.has(key)) continue;
      const available = Number(candidate.quantity ?? 1);
      const alreadyUsed = usedByListing.get(key) ?? 0;
      if (alreadyUsed + requiredQuantity > available) continue;

      usedByListing.set(key, alreadyUsed + requiredQuantity);
      selection[groupIndex] = { ...candidate, requiredQuantity };
      visit(groupIndex + 1);
      if (alreadyUsed) usedByListing.set(key, alreadyUsed);
      else usedByListing.delete(key);
    }
  };

  visit(0);
  return best ? { ...best, examined } : null;
}

function assertFeasible(selectedOffers, excludedListingKeys = new Set()) {
  const usedByListing = new Map();
  for (const offer of selectedOffers) {
    const key = listingKey(offer);
    assert.ok(!excludedListingKeys.has(key), `excluded listing ${key} was selected`);
    const copies = (usedByListing.get(key) ?? 0) + Number(offer.requiredQuantity ?? 1);
    assert.ok(copies <= Number(offer.quantity ?? 1), `listing ${key} allocated ${copies} of ${offer.quantity}`);
    usedByListing.set(key, copies);
  }
}

function optimize(sellers, desiredByCard = {}) {
  const groups = __testing.buildOfferGroups(sellers);
  __testing.state.desiredQuantityByCard = Object.fromEntries(groups.map((group) => [
    group.cardName,
    desiredByCard[group.cardName] ?? 1
  ]));
  __testing.state.variantPreferences = {};
  return __testing.optimizeCart(sellers, groups);
}

// EXH-01: seller charges apply to the seller once, even when it supplies two cards.
const exhSellers = [
  seller("S0", [{ cardName: "C", price: 8 }, { cardName: "D", price: 6 }], 4),
  seller("S1", [{ cardName: "A", price: 9 }, { cardName: "B", price: 13 }, { cardName: "D", price: 6 }], 0),
  seller("S2", [{ cardName: "A", price: 12 }, { cardName: "B", price: 9 }, { cardName: "C", price: 9 }], 4)
];
const exhOracle = enumerateFeasible(oracleGroups(exhSellers), exhSellers);
const exhActual = optimize(exhSellers);
const exhRepeated = optimize(exhSellers);
assert.equal(exhOracle.score.total, 37);
assert.deepEqual(
  exhOracle.selectedOffers.map((offer) => `${offer.cardName}/${offer.sellerName}`).sort(),
  ["A/S1", "B/S2", "C/S2", "D/S1"]
);
assert.equal(exhActual.selectedTotal, 37, "bounded small-cart search must reach the €37 assignment");
assert.equal(exhActual.selectedTotal - exhOracle.score.total, 0);
assert.deepEqual(
  exhActual.selectedOffers.map((offer) => `${offer.cardName}/${offer.sellerName}`).sort(),
  exhRepeated.selectedOffers.map((offer) => `${offer.cardName}/${offer.sellerName}`).sort(),
  "identical inputs keep deterministic assignments across runs"
);
assertFeasible(exhOracle.selectedOffers);

// EXH-02 stays separate: one full-size listing is still preferred over splitting a
// demand across two cheaper listings. This records the documented model limitation.
const splitLimitSellers = [
  seller("A", [{ cardName: "Island", quantity: 2, price: 10 }]),
  seller("B", [{ cardName: "Island", quantity: 1, price: 1 }]),
  seller("C", [{ cardName: "Island", quantity: 1, price: 1 }])
];
const islandCandidates = oracleGroups(splitLimitSellers)[0].candidates;
const splitLimitOracle = enumerateFeasible([
  { cardName: "Island copy 1", requiredQuantity: 1, candidates: islandCandidates },
  { cardName: "Island copy 2", requiredQuantity: 1, candidates: islandCandidates }
], splitLimitSellers);
const splitLimitActual = optimize(splitLimitSellers, { Island: 2 });
assert.equal(splitLimitOracle.score.total, 2);
assert.equal(splitLimitActual.selectedTotal, 20, "EXH-02 remains a documented split-offer limitation");

// Shared stock and exclusions: two demands refer to one physical listing. The cheapest
// candidate cannot fill both, and an excluded fallback must stay out of the assignment.
const capacitySellers = [
  seller("Stock", [{ cardName: "Shared listing", price: 1 }], 0),
  seller("Other", [{ cardName: "Flexible alternative", price: 5 }, { cardName: "Excluded fallback", price: 2 }], 0)
];
const shared = { cardName: "Demand", sellerName: "Stock", sellerIndex: 0, itemIndex: 0, unitPrice: 1, quantity: 1 };
const alternative = { cardName: "Demand", sellerName: "Other", sellerIndex: 1, itemIndex: 0, unitPrice: 5, quantity: 1 };
const fallback = { cardName: "Demand", sellerName: "Other", sellerIndex: 1, itemIndex: 1, unitPrice: 2, quantity: 1 };
const overlappingDemands = [
  { cardName: "Flexible want", requiredQuantity: 1, candidates: [shared, alternative] },
  { cardName: "Exact-printing want", requiredQuantity: 1, candidates: [shared, fallback] }
];
const excludedFallback = new Set(["1:1"]);
const constrained = enumerateFeasible(overlappingDemands, capacitySellers, excludedFallback);
assert.ok(constrained);
assert.equal(constrained.score.total, 6);
assertFeasible(constrained.selectedOffers, excludedFallback);
assert.equal(constrained.selectedOffers.filter((offer) => listingKey(offer) === "0:0").length, 1);
assert.equal(enumerateFeasible(overlappingDemands, capacitySellers, new Set(["0:0", "1:0", "1:1"])), null);

// Equal totals use the production seller-count tie-breaker. Two sellers at €1.50 each
// tie one seller at €1.00 per card plus €1.00 shipping; the one-seller plan wins.
const tieGroups = [
  { requiredQuantity: 1, candidates: [
    { sellerIndex: 0, itemIndex: 0, quantity: 1, requiredQuantity: 1, unitPrice: 1 },
    { sellerIndex: 1, itemIndex: 0, quantity: 1, requiredQuantity: 1, unitPrice: 1.5 }
  ] },
  { requiredQuantity: 1, candidates: [
    { sellerIndex: 0, itemIndex: 1, quantity: 1, requiredQuantity: 1, unitPrice: 1 },
    { sellerIndex: 2, itemIndex: 0, quantity: 1, requiredQuantity: 1, unitPrice: 1.5 }
  ] }
];
const tieSelection = [tieGroups[0].candidates[1], tieGroups[1].candidates[1]];
const scoreTieSelection = (selection) => {
  const selected = selection.filter(Boolean);
  const used = new Set(selected.map((offer) => offer.sellerIndex));
  const total = selected.reduce((sum, offer) => sum + offer.unitPrice, 0) + (used.has(0) ? 1 : 0);
  return { total, resolvedTotal: total, unresolvedCount: 0, sellerCount: used.size, allocatedQuantity: selected.length };
};
const tieResult = improveSmallCartSelection({
  selection: tieSelection,
  score: scoreTieSelection(tieSelection),
  groups: tieGroups,
  scoreSelection: scoreTieSelection,
  isBetterScore: __testing.isBetterScore,
  assertFeasible: (selection) => assertListingCapacity(selection, tieGroups)
});
assert.equal(tieResult.score.total, 3);
assert.equal(tieResult.score.sellerCount, 1);
assert.deepEqual(tieResult.selection.map((offer) => offer.sellerIndex), [0, 0]);
assert.ok(tieResult.assignmentsEvaluated > 0);

const incumbent = { sellerIndex: 0, itemIndex: 0, quantity: 1, requiredQuantity: 1, unitPrice: 1 };
const dominated = { sellerIndex: 1, itemIndex: 0, quantity: 1, requiredQuantity: 1, unitPrice: 2 };
const incumbentGroups = [{ requiredQuantity: 1, candidates: [incumbent, dominated] }];
const scoreIncumbent = (selection) => {
  const selected = selection.filter(Boolean);
  const total = selected.reduce((sum, offer) => sum + offer.unitPrice, 0);
  return { total, resolvedTotal: total, unresolvedCount: 0, sellerCount: selected.length, allocatedQuantity: selected.length };
};
const retainedIncumbent = improveSmallCartSelection({
  selection: [incumbent],
  score: scoreIncumbent([incumbent]),
  groups: incumbentGroups,
  scoreSelection: scoreIncumbent,
  isBetterScore: __testing.isBetterScore,
  assertFeasible: (selection) => assertListingCapacity(selection, incumbentGroups)
});
assert.equal(retainedIncumbent.score.total, 1);
assert.equal(retainedIncumbent.selection[0].sellerIndex, 0);

// The fixed bound leaves larger products on the feasible incumbent without evaluating
// an unbounded Cartesian product. Large-cart performance tests exercise the production path.
const overBoundGroups = Array.from({ length: 9 }, (_, itemIndex) => ({
  requiredQuantity: 1,
  candidates: [{ sellerIndex: 0, itemIndex, quantity: 1, requiredQuantity: 1, unitPrice: 1 }]
}));
const overBoundSelection = overBoundGroups.map((group) => group.candidates[0]);
const overBound = improveSmallCartSelection({
  selection: overBoundSelection,
  score: { total: 9, resolvedTotal: 9, unresolvedCount: 0, sellerCount: 1 },
  groups: overBoundGroups,
  scoreSelection: () => { throw new Error("a skipped search must not score assignments"); },
  isBetterScore: __testing.isBetterScore,
  assertFeasible: (selection) => assertListingCapacity(selection, overBoundGroups)
});
assert.equal(overBound.skippedReason, "group-limit");
assert.equal(overBound.assignmentsEvaluated, 0);
assert.deepEqual(overBound.selection, overBoundSelection);

// Unknown seller costs remain unresolved and lose to a known-cost assignment under the
// existing lexicographic scoring contract, even when its article price is slightly higher.
const unknownCostSeller = seller("Unknown cost", [{ cardName: "Fee check", price: 0.1 }]);
unknownCostSeller.sellerCountry = "Unknown";
unknownCostSeller.shippingCostOverride = undefined;
const knownCostSeller = seller("Known cost", [{ cardName: "Fee check", price: 0.2 }], 2);
const incompleteCostSellers = [unknownCostSeller, knownCostSeller];
const incompleteCostOracle = enumerateFeasible(oracleGroups(incompleteCostSellers), incompleteCostSellers);
const incompleteCostActual = optimize(incompleteCostSellers);
assert.equal(incompleteCostOracle.score.unresolvedCount, 0);
assert.equal(incompleteCostActual.selectedOffers[0].sellerName, "Known cost");
assert.equal(incompleteCostActual.selectedTotal, incompleteCostOracle.score.total);
assert.ok(Number.isFinite(incompleteCostActual.selectedTotal));

let seed = 20261220;
const random = () => {
  seed = (seed * 1664525 + 1013904223) >>> 0;
  return seed / 4294967296;
};
const randomInt = (maximum) => Math.floor(random() * maximum);
const randomCart = () => {
  const sellerCount = 3 + randomInt(3);
  const entries = [];
  for (let sellerIndex = 0; sellerIndex < sellerCount; sellerIndex += 1) {
    const items = [];
    for (const cardName of ["A", "B", "C", "D"]) {
      if (random() < 0.58) items.push({ cardName, price: 1 + randomInt(15) });
    }
    if (items.length) entries.push(seller(`S${sellerIndex}`, items, [0, 1, 2.5, 4][randomInt(4)]));
  }
  return entries.length < 2 ? null : entries;
};

const TRIAL_COUNT = 1000;
let completedCases = 0;
let exactCases = 0;
let missedCases = 0;
let totalAssignments = 0;
let totalGap = 0;
let firstMiss = null;
const benchmarkStart = performance.now();
for (let trial = 0; trial < TRIAL_COUNT; trial += 1) {
  const sellers = randomCart();
  if (!sellers) continue;
  completedCases += 1;
  const oracle = enumerateFeasible(oracleGroups(sellers), sellers);
  const actual = optimize(sellers);
  assert.ok(oracle, `random cart from trial ${trial} has no complete assignment`);
  assertFeasible(actual.selectedOffers);
  assert.ok(actual.selectedTotal >= oracle.score.total - EPSILON, `random cart from trial ${trial} scored below the feasible oracle`);
  totalAssignments += oracle.examined;
  const gap = actual.selectedTotal - oracle.score.total;
  totalGap += gap;
  if (Math.abs(gap) < EPSILON) {
    exactCases += 1;
  } else {
    missedCases += 1;
    if (!firstMiss) firstMiss = { trial, actual: actual.selectedTotal, optimum: oracle.score.total, gap };
  }
}
const benchmarkMs = performance.now() - benchmarkStart;
console.log(`EXH-01 after bounded search: €${exhActual.selectedTotal.toFixed(2)}; exhaustive €${exhOracle.score.total.toFixed(2)}; gap €${(exhActual.selectedTotal - exhOracle.score.total).toFixed(2)}.`);
console.log(`EXH-02 split-offer limitation: current €${splitLimitActual.selectedTotal.toFixed(2)}; split enumeration €${splitLimitOracle.score.total.toFixed(2)}.`);
console.log(`Seeded exhaustive benchmark (LCG seed 20261220): ${exactCases}/${completedCases} exact across ${TRIAL_COUNT} trials; ${missedCases} misses; mean gap €${(totalGap / completedCases).toFixed(3)}; ${totalAssignments} feasible assignments; ${(benchmarkMs / 1000).toFixed(2)}s; first miss ${JSON.stringify(firstMiss)}.`);
assert.equal(exactCases + missedCases, completedCases, "seeded benchmark completed");
assert.equal(firstMiss, null, "every seeded small cart within the bound matches exhaustive scoring");
assert.equal(exactCases, completedCases, "all complete seeded carts within the bound match exhaustive scoring");
assert.ok(benchmarkMs < 10000, `small-cart exhaustive oracle took ${benchmarkMs.toFixed(0)} ms`);

console.log("optimizer-exhaustive: all assertions passed");
