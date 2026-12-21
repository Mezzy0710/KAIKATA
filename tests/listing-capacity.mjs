import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { buildShippingIndex } from "../src/parser.mjs";
import { adaptSelectedWants } from "../src/offer-demand-adapter.mjs";
import { buildConfirmedPlan } from "../src/confirmed-plan.mjs";
import { buildDemandGroups, mergeUnitSlots } from "../src/demand-fill.mjs";
import { assertListingCapacity, buildInitialAssignment, improveSelection } from "../src/optimizer-search.mjs";
import { __testing } from "../src/app.mjs";

const shippingData = JSON.parse(await readFile(new URL("../shipping_data.json", import.meta.url), "utf8"));
const shippingRecords = buildShippingIndex(shippingData);
const state = __testing.state;
state.shippingData = shippingData;
state.variantPreferences = {};

function seller(sellerName, items) {
  return {
    sellerName,
    sellerCountry: "Germany",
    countrySource: "manual",
    shippingMethod: "Standardbrief",
    trackingStatus: "untracked",
    shippingValue: 0,
    shippingCostOverride: 0,
    trusteeValue: 0,
    articleValue: items.reduce((sum, item) => sum + item.price * item.quantity, 0),
    total: null,
    items: items.map((item, index) => ({
      id: `${sellerName}-${index}`,
      cardName: item.cardName,
      quantity: item.quantity,
      price: item.price,
      condition: "Near Mint",
      setName: item.setName || "",
      collectorNumber: item.collectorNumber || "",
      language: "English",
      productId: item.productId || "",
      foil: item.foil ?? false
    }))
  };
}

function want(idWant, row, productPath = "any", idProduct = null) {
  return {
    idWant,
    row,
    cardName: "Island",
    quantity: 1,
    productPath,
    idProduct,
    expansion: productPath === "product" ? "Alpha" : "",
    languageAny: true,
    languages: [],
    minCondition: "Good",
    foil: "any",
    signed: "any",
    altered: "any",
    warnings: []
  };
}

function optimizeWants(sellers, wants) {
  const sourceGroups = __testing.buildOfferGroups(sellers);
  const adapted = adaptSelectedWants({ capture: { data: { wants, warnings: [] } }, offerGroups: sourceGroups });
  state.desiredQuantityByCard = adapted.desiredQuantityByCard;
  state.variantPreferences = {};
  return { adapted, result: __testing.optimizeCart(sellers, adapted.groups) };
}

// A flexible row appears first, but the exact-printing row receives the only Alpha
// listing. The flexible row uses the second printing. Both input orders keep full demand.
{
  const sellers = [
    seller("Alpha stock", [{ cardName: "Island", setName: "Alpha", productId: "10", quantity: 1, price: 1 }]),
    seller("Beta stock", [{ cardName: "Island", setName: "Beta", productId: "20", quantity: 1, price: 2 }])
  ];
  for (const wants of [
    [want("any", 1), want("exact", 2, "product", 10)],
    [want("exact", 2, "product", 10), want("any", 1)]
  ]) {
    const sourceGroups = __testing.buildOfferGroups(sellers);
    const adapted = adaptSelectedWants({ capture: { data: { wants, warnings: [] } }, offerGroups: sourceGroups });
    const built = buildDemandGroups(adapted.groups, {
      desiredQuantityByCard: adapted.desiredQuantityByCard,
      variantPreferences: {},
      makeVariantKey: __testing.makeVariantKey
    });
    const assignment = buildInitialAssignment(built.groups, sellers, shippingRecords);
    const exactIndex = built.groups.findIndex((group) => group.wantId === "exact");
    const flexibleIndex = built.groups.findIndex((group) => group.wantId === "any");
    assert.equal(assignment[exactIndex].productId, "10", "initial assignment reserves the exact printing");
    assert.equal(assignment[flexibleIndex].productId, "20", "flexible demand is reassigned to its second listing");
    assertListingCapacity(assignment, built.groups);

    state.desiredQuantityByCard = adapted.desiredQuantityByCard;
    state.variantPreferences = {};
    const result = __testing.optimizeCart(sellers, adapted.groups);
    assert.equal(result.insufficientGroups.length, 0);
    assert.deepEqual(new Set(result.selectedOffers.map((offer) => offer.productId)), new Set(["10", "20"]));
    assert.equal(result.selectedOffers.reduce((sum, offer) => sum + offer.requiredQuantity, 0), 2);
    assertListingCapacity(result.selectedOffers);
  }
}

// One physical copy cannot fulfill both a flexible row and an exact-printing row.
// Keep the exact row, report the other demand as missing, and block confirmation.
{
  const sellers = [seller("One copy", [{ cardName: "Island", setName: "Alpha", productId: "10", quantity: 1, price: 1 }])];
  const { result } = optimizeWants(sellers, [want("any", 1), want("exact", 2, "product", 10)]);
  assert.equal(result.selectedOffers.length, 1);
  assert.equal(result.selectedOffers[0].productId, "10", "the only copy goes to the exact printing");
  assert.equal(result.cardTotal, 1);
  assert.equal(result.insufficientGroups.length, 1);
  assert.equal(result.insufficientGroups[0].wantId, "any", "reserve the only copy for the exact printing");
  assert.equal(result.insufficientGroups[0].wantRow, 1);
  assert.equal(result.insufficientGroups[0].allocatedQuantity, 0);
  assert.equal(result.insufficientGroups[0].missingQuantity, 1);
  assert.equal(result.partialPlan, true);
  assert.equal(result.savings, null);
  assertListingCapacity(result.selectedOffers);
  await assert.rejects(() => buildConfirmedPlan({ sellers }, result), /plan is incomplete/i);
  state.parsed = { sellers };
  state.optimizationResult = result;
  const { buildCurrentConfirmedPlan } = await import("../src/plan-confirm.mjs");
  const confirmation = await buildCurrentConfirmedPlan();
  assert.equal(confirmation.ok, false);
  assert.match(confirmation.error, /plan is incomplete/i);
}

// A listing can fill the flexible demand alone, but doing so strands the exact row.
{
  const stock = [
    seller("Alpha", [{ cardName: "Island", setName: "Alpha", productId: "10", quantity: 2, price: 1 }]),
    seller("Beta", [{ cardName: "Island", setName: "Beta", productId: "20", quantity: 1, price: 2 }])
  ];
  const flex = { ...want("any", 1), quantity: 2 };
  const exact = want("exact", 2, "product", 10);
  for (const rows of [[flex, exact], [exact, flex]]) {
    const { result } = optimizeWants(stock, rows);
    assert.equal(result.partialPlan, false);
    assert.equal(result.cardTotal, 4);
    assert.deepEqual(result.selectedOffers.map(o => o.requiredQuantity).sort(), [1, 2]);
    assertListingCapacity(result.selectedOffers);
  }
}

// Compare all 343 nonempty language subsets for three wants with a brute-force
// maximum-fill oracle. Equal-sized candidate sets can require reassignment.
{
  const languages = ["English", "German", "French"];
  const stock = languages.map((language, i) => {
    const s = seller(language, [{ cardName: "Island", productId: "10", quantity: 1, price: i + 1 }]);
    s.items[0].language = language;
    return s;
  });
  const subsets = Array.from({ length: 7 }, (_, i) => languages.filter((_, j) => (i + 1) & (1 << j)));
  function maxFill(rows, used = []) {
    if (!rows.length) return 0;
    const [first, ...rest] = rows;
    return Math.max(maxFill(rest, used), ...first.filter(lang => !used.includes(lang))
      .map(lang => 1 + maxFill(rest, [...used, lang])));
  }
  for (const a of subsets) for (const b of subsets) for (const c of subsets) {
    const choices = [a, b, c];
    const rows = choices.map((allowed, i) => ({
      ...want("row" + i, i + 1), languageAny: false, languages: allowed
    }));
    const { result } = optimizeWants(stock, rows);
    assert.equal(result.selectedOffers.length, maxFill(choices), JSON.stringify(choices));
    assertListingCapacity(result.selectedOffers);
  }
}

// Search moves cannot move the flexible copy onto a listing already used by the exact row.
// A cheaper third listing is selected, and the final allocation still respects stock.
{
  const offer = (sellerIndex, itemIndex, unitPrice) => ({ sellerIndex, itemIndex, sellerName: `S${sellerIndex}`, cardName: "Island", quantity: 1, requiredQuantity: 1, unitPrice });
  const shared = offer(0, 0, 0.5);
  const current = offer(1, 0, 5);
  const alternate = offer(2, 0, 3);
  const exact = offer(0, 0, 1);
  const groups = [
    { requiredQuantity: 1, candidates: [shared, current, alternate] },
    { requiredQuantity: 1, candidates: [exact] }
  ];
  const moved = improveSelection({
    selection: [current, exact],
    groups,
    sellerCount: 3,
    scoreSelection: (selection) => {
      const total = selection.filter(Boolean).reduce((sum, entry) => sum + entry.unitPrice, 0);
      return { total, resolvedTotal: total, unresolvedCount: 0, sellerCount: new Set(selection.filter(Boolean).map((entry) => entry.sellerIndex)).size };
    },
    isBetterScore: (candidate, existing) => candidate.total < existing.total
  });
  assert.equal(moved.selection[0].sellerIndex, 2, "flexible row moves to the third listing");
  assert.equal(moved.selection[1].sellerIndex, 0, "exact row keeps the shared listing");
  assertListingCapacity(moved.selection, groups);
}

// Two wants rows can use two copies on one physical listing. Result merging folds them
// into one confirmed plan row with selected quantity two.
{
  const sellers = [seller("Two copies", [{ cardName: "Island", setName: "Alpha", productId: "10", quantity: 2, price: 1 }])];
  const { result } = optimizeWants(sellers, [want("any", 1), want("exact", 2, "product", 10)]);
  assert.equal(result.insufficientGroups.length, 0);
  assert.equal(result.selectedOffers.length, 1);
  assert.equal(result.selectedOffers[0].requiredQuantity, 2);
  assertListingCapacity(result.selectedOffers);
  const confirmed = await buildConfirmedPlan({ sellers }, result, { confirmedAt: "2026-12-21T07:00:00.000Z" });
  assert.equal(confirmed.rows[0].selectedQuantity, 2, "the confirmed row keeps the merged listing allocation");

  const mergedSlots = mergeUnitSlots([
    { sellerIndex: 0, itemIndex: 0, quantity: 2, requiredQuantity: 1, unitSlot: true, demandId: "one" },
    { sellerIndex: 0, itemIndex: 0, quantity: 2, requiredQuantity: 1, unitSlot: true, demandId: "two" }
  ]);
  assert.equal(mergedSlots.length, 1);
  assert.equal(mergedSlots[0].requiredQuantity, 2);
  assertListingCapacity(mergedSlots);
}

// Partial demand selects and prices only available copies; the shortage stays explicit.
{
  const sellers = [
    seller("Two dollar copy", [{ cardName: "Bolt", quantity: 1, price: 2 }]),
    seller("Three dollar copy", [{ cardName: "Bolt", quantity: 1, price: 3 }])
  ];
  const sourceGroups = __testing.buildOfferGroups(sellers);
  state.desiredQuantityByCard = { Bolt: 3 };
  state.variantPreferences = {};
  const result = __testing.optimizeCart(sellers, sourceGroups);
  assert.equal(result.selectedOffers.reduce((sum, offer) => sum + offer.requiredQuantity, 0), 2);
  assert.equal(result.insufficientGroups.length, 1);
  assert.equal(result.insufficientGroups[0].allocatedQuantity, 2);
  assert.equal(result.insufficientGroups[0].missingQuantity, 1);
  assert.equal(result.cardTotal, 5);
  assert.equal(result.partialPlan, true);
  assert.equal(result.totalIncomplete, true);
  assert.equal(result.savings, null);
  assert.ok(result.warnings.some((warning) => warning.includes("2 of 3 requested copies allocated") && warning.includes("1 missing")));
  assertListingCapacity(result.selectedOffers);
}

// Explicitly excluding every variant leaves an empty candidate set and an unresolved want.
{
  const sellers = [
    seller("Alpha", [{ cardName: "Ring", setName: "Alpha", collectorNumber: "1", quantity: 1, price: 1 }]),
    seller("Beta", [{ cardName: "Ring", setName: "Beta", collectorNumber: "2", quantity: 1, price: 2 }])
  ];
  const sourceGroups = __testing.buildOfferGroups(sellers);
  const cardName = sourceGroups[0].cardName;
  state.desiredQuantityByCard = { [cardName]: 1 };
  state.variantPreferences = { [cardName]: Object.fromEntries(sourceGroups[0].offers.map((offer) => [__testing.makeVariantKey(offer), "exclude"])) };
  const result = __testing.optimizeCart(sellers, sourceGroups);
  assert.equal(result.selectedOffers.length, 0);
  assert.equal(result.insufficientGroups.length, 1);
  assert.equal(result.insufficientGroups[0].missingQuantity, 1);
  assert.equal(result.savings, null);
}

console.log("✓ listing-capacity: joint allocation, moves, merging, partial totals, exclusions and confirmation");
