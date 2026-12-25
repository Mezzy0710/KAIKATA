// The second pass of the plan search (src/optimizer-refine.mjs): cards worth more than a few euros,
// where 25 € per parcel changes shipping and fee, so several cards or a whole seller must move together.
import assert from "node:assert/strict";
import { buildDemandGroups } from "../src/demand-fill.mjs?v=20261225z4";
import { makeVariantKey } from "../src/offer-groups.mjs?v=20261225z4";
import { assertListingCapacity, buildInitialAssignment, improveSelection, isBetterScore, scoreSelection } from "../src/optimizer-search.mjs?v=20261225z4";
import { buildShippingIndex } from "../src/parser.mjs?v=20261225z4";
import { estimateSellerCost } from "../src/seller-cost.mjs?v=20261225z4";
import { buildSellerShippingRecords } from "../src/shipping-calibration.mjs?v=20261225z4";
import { buildOfferGroups, optimizeCart, round, start, state, suite } from "./helpers/december.mjs";

const { test, finish } = suite("optimizer-refine");
function random(seed) { return () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; }; }
const COUNTRIES = ["Germany", "Germany", "France", "Italy", "Spain", "Netherlands", "Austria"];

function randomSellers(next, { cards, sellers, share, copies = 1, unknown = 0 }) {
  const list = Array.from({ length: cards }, (_, index) => ({ name: `Card ${String.fromCharCode(65 + index)}`, price: 0.3 + next() * next() * 24, owner: Math.floor(next() * sellers) }));
  return Array.from({ length: sellers }, (_, index) => ({
    sellerName: `S${index}`, sellerCountry: next() < unknown ? "Unknown" : COUNTRIES[Math.floor(next() * COUNTRIES.length)], countrySource: "manual",
    shippingMethod: "", trackingStatus: "untracked", shippingValue: 0, trusteeValue: null, articleValue: 0, total: null,
    items: list.filter(card => card.owner === index || next() < share).map((card, at) => ({
      id: `${index}-${at}`, cardName: card.name, setName: "", condition: "NM", language: "English", quantity: 1 + Math.floor(next() * copies), price: round(card.price * (0.85 + next() * 0.5))
    }))
  })).filter(seller => seller.items.length);
}
function prepare(sellers, desired = () => 1) {
  start({ sellers });
  Object.keys(state.desiredQuantityByCard).forEach((name, index) => { state.desiredQuantityByCard[name] = desired(index); });
  const offerGroups = buildOfferGroups(sellers);
  const records = buildSellerShippingRecords({
    shippingRecords: buildShippingIndex(state.shippingData), sellers,
    cartCardCountBySeller: new Map(sellers.map((seller, index) => [index, seller.items.reduce((sum, item) => sum + item.quantity, 0)]))
  }).recordsBySellerIndex;
  return { offerGroups, records };
}

// Every assignment; the cost of a seller's parcel is looked up by the cards in it.
function cheapestPossible(sellers, groups, records) {
  const costs = sellers.map(() => new Map());
  const held = new Int32Array(sellers.length);
  const offerAt = sellers.map(() => []);
  groups.forEach((group, index) => group.offers.forEach(offer => { offerAt[offer.sellerIndex][index] = { ...offer, requiredQuantity: 1 }; }));
  const parcel = (seller, mask) => {
    if (!costs[seller].has(mask)) costs[seller].set(mask, estimateSellerCost(sellers[seller], seller, offerAt[seller].filter((_, index) => mask >> index & 1), records).totalCost);
    return costs[seller].get(mask);
  };
  let best = Infinity;
  (function visit(index, total) {
    if (index === groups.length) {
      for (let seller = 0; seller < sellers.length; seller += 1) if (held[seller]) total += parcel(seller, held[seller]);
      best = Math.min(best, total);
      return;
    }
    for (const offer of groups[index].offers) {
      held[offer.sellerIndex] |= 1 << index;
      visit(index + 1, total + offer.unitPrice);
      held[offer.sellerIndex] &= ~(1 << index);
    }
  })(0, 0);
  return best;
}

await test("random carts with cards up to 24 €: the cheapest possible plan in at least 98 of 100", () => {
  const next = random(20261225);
  let carts = 0, missed = 0;
  while (carts < 100) {
    const sellers = randomSellers(next, { cards: 9, sellers: 8, share: 0.28 });
    const { offerGroups, records } = prepare(sellers);
    if (offerGroups.reduce((product, group) => product * group.offers.length, 1) > 200000) continue;
    carts += 1;
    const best = cheapestPossible(sellers, offerGroups, records);
    const { selectedTotal } = optimizeCart(sellers, offerGroups);
    assert.ok(selectedTotal > best - 0.005, `${selectedTotal} is cheaper than possible (${best})`);
    if (selectedTotal > best + 0.005) missed += 1;
  }
  assert.ok(missed <= 2, `${missed} of ${carts} missed`);
});

await test("never dearer than the first pass alone, with several copies, shortages and unknown shipping", () => {
  const next = random(7);
  let better = 0;
  for (let index = 0; index < 60; index += 1) {
    const sellers = randomSellers(next, { cards: 14, sellers: 12, share: 0.25, copies: 4, unknown: 0.1 });
    const { offerGroups, records } = prepare(sellers, card => 1 + (card * 7 + index) % 4);
    const { groups } = buildDemandGroups(offerGroups, { desiredQuantityByCard: state.desiredQuantityByCard, variantPreferences: {}, makeVariantKey });
    const first = improveSelection({
      selection: buildInitialAssignment(groups, sellers, records), groups, sellerCount: sellers.length,
      scoreSelection: selection => scoreSelection(selection, sellers, records), isBetterScore
    });
    const plan = optimizeCart(sellers, offerGroups);
    const copies = offers => offers.filter(Boolean).reduce((sum, offer) => sum + (offer.unitSlot ? 1 : offer.requiredQuantity), 0);
    assert.equal(copies(plan.selectedOffers), copies(first.selection), `cart ${index}: copies`);
    assert.ok(plan.unresolvedCount <= first.score.unresolvedCount, `cart ${index}: unknown shipping`);
    if (plan.unresolvedCount === first.score.unresolvedCount) assert.ok(plan.selectedTotal <= first.score.resolvedTotal + 0.005, `cart ${index}: ${plan.selectedTotal} > ${first.score.resolvedTotal}`);
    if (plan.selectedTotal < first.score.resolvedTotal - 0.005) better += 1;
    assertListingCapacity(plan.selectedOffers);
  }
  assert.ok(better > 5, `better in ${better}`);
});

await test("the same cart gives the same plan", () => {
  const sellers = randomSellers(random(3), { cards: 20, sellers: 14, share: 0.3 });
  const { offerGroups } = prepare(sellers);
  const picks = () => optimizeCart(sellers, offerGroups).selectedOffers.map(offer => `${offer.sellerIndex}:${offer.itemIndex}`);
  assert.deepEqual(picks(), picks());
});

finish("100 carts against every possible plan, 60 against the first pass");
