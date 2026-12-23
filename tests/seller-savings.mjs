import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { computeSellerSavings, describeSellerSaving as describe, headline } from "../src/seller-savings.mjs";
import { mergeCandidateOffers } from "../src/candidates.mjs";
import { parseExtractedCartPayload } from "../src/importer.mjs";
import { __testing } from "../src/app.mjs";

function describeSellerSaving(...args) {
  const description = describe(...args);
  assert.doesNotMatch(description.detail, /cheaper/i);
  return description;
}

const offer = (sellerIndex, cardName, unitPrice, requiredQuantity = 1, source = "cart", itemIndex = 0) =>
  ({ sellerIndex, cardName, comparableCardName: cardName, unitPrice, requiredQuantity, quantity: 99, source, itemIndex });
const sellers = ["Seller04", "Seller10", "Seller09"].map(sellerName => ({ sellerName, sellerCountry: "Germany" }));
function plan(selectedTotal, selectedOffers, shippingValues = [1, 5, 5], extra = {}) {
  const indices = [...new Set(selectedOffers.map(o => o.sellerIndex))];
  return { selectedTotal, resolvedTotal: selectedTotal, unresolvedCount: 0, selectedOffers,
    usedSellers: indices.map(sellerIndex => ({ sellerIndex, seller: sellers[sellerIndex] })),
    sellerCosts: indices.map(sellerIndex => ({ sellerIndex, shippingValue: shippingValues[sellerIndex] })), ...extra };
}
function run(before, after, { cached = false, skip = false, newSeller = false } = {}) {
  const cart = { sellers, offerGroups: [] };
  const captures = [{ sellerName: newSeller ? "NewSeller" : "Seller04", sellerCountry: "France", offers: [{}] }];
  const mergedSellers = newSeller ? [...sellers, { sellerName: "NewSeller", sellerCountry: "Germany" }] : sellers;
  let runs = 0;
  const args = { cart, captures, mergeFor: () => ({ sellers: mergedSellers, offerGroups: [after], stats: { afterFilter: skip ? 0 : 1 } }),
    optimize: (_, groups) => { runs++; return groups.length ? after : before; }, cartResult: cached ? before : null };
  const snapshot = JSON.stringify({ before, after, cart, captures });
  const result = computeSellerSavings(args);
  assert.equal(JSON.stringify({ before, after, cart, captures }), snapshot, "Inputs remain unchanged");
  assert.equal(runs, (cached ? 0 : 1) + (skip ? 0 : 2));
  return result;
}
const before = plan(30, [offer(0, "A", 10, 3)]);
const after = plan(23.2, [offer(0, "A", 8.42, 3, "candidate")]);
const same = run(before, after);
assert.equal(same.planSaving, 6.8);
assert.match(same.note, /need not add up/);
assert.deepEqual(same.rows[0], { sellerName: "Seller04", country: "Germany", saving: 6.8, movedCopies: 3, movedCost: 25.26, estimate: false,
  reason: { kind: "same-shipping", droppedSellers: [], dearerBy: null, shippingDelta: 0 } });
assert.deepEqual(describeSellerSaving(same.rows[0]), { amount: "−€6.80", detail: "Move 3 cards here (€25.26), same shipping" });
assert.deepEqual(run(before, after, { cached: true }), same);

const dropBefore = plan(20, [offer(0, "Anchor", 1), offer(1, "A", 3.35, 2)]);
const dropAfter = plan(15.9, [offer(0, "Anchor", 1), offer(0, "A", 3.75, 2, "candidate")]);
const drop = run(dropBefore, dropAfter).rows[0];
assert.equal(drop.reason.kind, "drops-sellers");
assert.equal(drop.reason.dearerBy, 0.8);
assert.deepEqual(drop.reason.droppedSellers, ["Seller10"]);
assert.deepEqual(describeSellerSaving(drop), { amount: "−€4.10", detail: "Move 2 cards here (€7.50), €0.80 dearer, but Seller10 and its shipping drop out" });
assert.doesNotMatch(describeSellerSaving(drop).detail, /cheaper/i);
assert.equal(describeSellerSaving({ ...drop, reason: { ...drop.reason, droppedSellers: ["Seller10", "Seller09"] } }).detail,
  "Move 2 cards here (€7.50), €0.80 dearer, but Seller10 and Seller09 and their shipping drop out");
const single = { ...same.rows[0], movedCopies: 1, reason: { ...same.rows[0].reason, kind: "fills-shipment" } };
assert.equal(describeSellerSaving(single).detail, "Move 1 card here (€25.26), fits in the same letter");
assert.equal(describeSellerSaving(single, n => `${n.toFixed(2)} EUR`).amount, "−6.80 EUR");
assert.equal(run(before, plan(23, after.selectedOffers, [2])).rows[0].reason.kind, "fills-shipment");
// New shipments include both new sellers and cart sellers omitted by the baseline.
for (const newSeller of [false, true]) {
  const index = newSeller ? 3 : 0;
  const row = run(plan(20, [offer(1, "A", 10, 2)]),
    plan(15, [offer(1, "A", 10), offer(index, "A", 1, 1, "candidate")], [2, 5, 5, 2]),
    { newSeller }).rows[0];
  assert.equal(row.reason.kind, "new-shipment");
  assert.equal(row.reason.newShipping, 2);
  assert.equal(row.saving, 5);
  assert.deepEqual(describeSellerSaving(row), { amount: "−€5.00", detail: "Move 1 card here (€1.00), including a new shipment (€2.00)" });
  // Dropping another seller still takes precedence over starting a shipment.
  const dropped = run(plan(20, [offer(1, "A", 10)]),
    plan(15, [offer(index, "A", 1, 1, "candidate")], [2, 5, 5, 2]),
    { newSeller }).rows[0];
  assert.equal(dropped.reason.kind, "drops-sellers");
  describeSellerSaving(dropped);
}
const lower = run(before, plan(25, after.selectedOffers, [0.5])).rows[0];
assert.equal(lower.reason.kind, "lowers-total");
assert.equal(lower.saving, 5);
assert.deepEqual(describeSellerSaving(lower), { amount: "−€5.00", detail: "Move 3 cards here (€25.26)" });
const unused = run(before, plan(28, before.selectedOffers)).rows[0];
assert.equal(unused.movedCopies, 0);
assert.equal(unused.reason.kind, "no-change");
assert.equal(unused.saving, 0);
assert.deepEqual(describeSellerSaving(unused), { amount: "—", detail: "No change to your total" });
for (const options of [{}, { skip: true }, { cached: true, skip: true }]) {
  const row = run(before, before, options).rows[0];
  assert.equal(row.reason.kind, "no-change");
  assert.deepEqual(describeSellerSaving(row), { amount: "—", detail: "No change to your total" });
}
assert.equal(run(before, plan(35, after.selectedOffers)).planSaving, 0);
for (const extra of [
  { partialPlan: true }, { totalIncomplete: true }, { unresolvedCount: 1 },
  { insufficientGroups: [{ missingQuantity: 1 }] },
  { insufficientGroups: [{ desiredQuantity: 3, allocatedQuantity: 2 }] },
  { resolvedTotal: NaN, selectedTotal: Infinity }
]) {
  for (const [left, right] of [[{ ...before, ...extra }, after], [before, { ...after, ...extra }]]) {
    const result = run(left, right);
    assert.equal(result.rows[0].saving, null);
    assert.equal(result.rows[0].reason.kind, "unknown");
    assert.equal(result.planSaving, null);
    assert.match(describeSellerSaving(result.rows[0]).detail, /^Saving unknown: /);
    assert.equal(describeSellerSaving(result.rows[0]).amount, "—");
  }
}
// Split copies: a retained cart copy must not count as replaced. An unrelated
// price move must not make these stock copies look more expensive.
const splitBefore = plan(40, [offer(0, "A", 2, 3), offer(1, "B", 20)]);
const splitAfter = plan(30, [offer(0, "A", 2), offer(0, "A", 2.4, 2, "candidate", "cand:1"), offer(1, "B", 1)]);
assert.equal(run(splitBefore, splitAfter).rows[0].reason.dearerBy, 0.8);
assert.equal(headline([drop, drop, drop, { saving: null }], 12.4, 6), "You can probably save about €12.40. Stock at 3 of 6 sellers lowers your total.");
assert.equal(headline([{ saving: 0 }, { saving: null }, { saving: 0.005 }], 2, 6),
  "You can probably save about €2.00. Stock from several sellers together lowers your total.");
assert.equal(headline([], 0, 6), "Your sellers' stock does not lower your total.");
assert.equal(headline([], null, 6), null);

// Real December cart, eight existing sellers, realistic off-cart stock volume.
__testing.state.shippingData = JSON.parse(await readFile(new URL("../shipping_data.json", import.meta.url), "utf8"));
__testing.state.variantPreferences = {};
const text = await readFile(new URL("./fixtures/real-cart-2026-12.txt", import.meta.url), "utf8");
const realSellers = parseExtractedCartPayload(text, __testing.state.shippingData).parsed.sellers;
const offerGroups = __testing.buildOfferGroups(realSellers);
__testing.state.desiredQuantityByCard = Object.fromEntries(offerGroups.map(g => [g.cardName, g.requiredQuantity]));
const captures = realSellers.slice(0, 8).map((seller, s) => ({
  sellerName: seller.sellerName, sellerCountry: seller.sellerCountry,
  offers: [...offerGroups.map((g, c) => ({ idArticle: String(1000 * (s + 1) + c), cardName: g.cardName, price: 1 + ((s * 7 + c * 13) % 40), available: 30, condition: "Near Mint", language: "English" })),
    ...Array.from({ length: 150 }, (_, c) => ({ idArticle: String(1000 * (s + 1) + 500 + c), cardName: `Other card ${c}`, price: 1, available: 1 }))]
}));
let realRuns = 0;
const realArgs = {
  cart: { sellers: realSellers, offerGroups }, captures,
  mergeFor: subset => mergeCandidateOffers({ cartSellers: realSellers, offerGroups, candidateSellers: subset,
    cardKey: __testing.normalizeOfferKey, variantKey: __testing.makeVariantKey, variantPreferences: {} }),
  optimize: (...args) => { realRuns++; return __testing.optimizeCart(...args); }
};
const realStockRow = (sellerName, cardName, price, available) => computeSellerSavings({ ...realArgs,
  captures: [{ sellerName, sellerCountry: "Germany", offers: [
    { idArticle: "99001", cardName, price, available, condition: "Near Mint", language: "English" }
  ] }]
}).rows[0];
const newShipment = realStockRow("NewSeller", "Swamp (V.1)", 0.01, 7);
assert.equal(newShipment.reason.kind, "new-shipment");
assert.equal(newShipment.movedCopies, 7);
assert.equal(newShipment.saving, 1.03);
assert.equal(describeSellerSaving(newShipment).amount, "−€1.03");
assert.match(describeSellerSaving(newShipment).detail, /new shipment/);
const dearer = realStockRow("Seller02", "Hardened Scales", 15, 1);
assert.equal(dearer.reason.kind, "drops-sellers");
assert.equal(dearer.reason.dearerBy, 0.55);
assert.deepEqual(dearer.reason.droppedSellers, ["Seller01"]);
assert.equal(dearer.saving, 0.63);
assert.equal(describeSellerSaving(dearer).amount, "−€0.63");
assert.equal(dearer.estimate, false, "Cart imports with known trustee are not estimates");
assert.equal(describeSellerSaving(dearer).estimate, undefined);

// Wizard imports: trustee unknown everywhere. Kevin (22 Dec 2026): estimate the fee with the
// trustee rule and label the result, instead of hiding every saving.
const wizardSellers = realSellers.map(seller => ({ ...seller, trusteeUnknown: true }));
const wizardSnapshot = JSON.stringify(wizardSellers);
const wizardArgs = { ...realArgs, cart: { sellers: wizardSellers, offerGroups },
  mergeFor: subset => mergeCandidateOffers({ cartSellers: wizardSellers, offerGroups, candidateSellers: subset,
    cardKey: __testing.normalizeOfferKey, variantKey: __testing.makeVariantKey, variantPreferences: {} }) };
const unknownOnly = __testing.optimizeCart(wizardSellers, offerGroups);
assert.equal(unknownOnly.totalIncomplete, true, "Fixture premise: unknown trustee marks the total incomplete");
const wizard = computeSellerSavings({ ...wizardArgs, cartResult: unknownOnly, captures: [{ sellerName: "Seller02", sellerCountry: "Germany", offers: [
  { idArticle: "99002", cardName: "Hardened Scales", price: 15, available: 1, condition: "Near Mint", language: "English" }] }] });
assert.equal(JSON.stringify(wizardSellers), wizardSnapshot, "Wizard sellers are not mutated");
assert.equal(wizard.estimate, true);
assert.equal(wizard.rows[0].estimate, true);
assert.equal(wizard.rows[0].reason.kind, "drops-sellers");
assert.equal(typeof wizard.rows[0].saving, "number");
assert.ok(wizard.rows[0].saving > 0);
assert.equal(describeSellerSaving(wizard.rows[0]).estimate, true);
assert.match(headline(wizard.rows, wizard.planSaving, 1), /\(estimate\)\. Stock at 1 of 1 sellers/);
assert.equal(headline(wizard.rows, wizard.planSaving, 1, undefined, { estimate: false }).includes("estimate"), false);
const wizardPartial = computeSellerSavings({ ...wizardArgs, cart: { sellers: wizardSellers, offerGroups: offerGroups.map(g => ({ ...g })) },
  captures: [] });
assert.equal(wizardPartial.estimate, true);
realRuns = 0;
const start = performance.now();
const real = computeSellerSavings(realArgs);
const elapsed = performance.now() - start;
assert.equal(realRuns, 10, "N sellers require N+2 optimizer runs");
assert.ok(elapsed < 1500, `Eight sellers took ${elapsed.toFixed(0)} ms (budget 1500 ms)`);
assert.deepEqual(computeSellerSavings(realArgs), real, "Deterministic output");
assert.equal(real.rows.length, 8);
real.rows.forEach(row => describeSellerSaving(row));
assert.ok(real.rows.some(r => r.saving > 0));
assert.ok(real.planSaving > 0);
for (let i = 1; i < real.rows.length; i++) assert.ok((real.rows[i - 1].saving ?? -Infinity) >= (real.rows[i].saving ?? -Infinity));
const badCaptures = captures.map(c => ({ ...c, offers: c.offers.map(o => ({ ...o, price: 10000 })) }));
const nothing = computeSellerSavings({ ...realArgs, captures: badCaptures });
assert.equal(nothing.planSaving, 0);
assert.ok(nothing.rows.every(r => r.saving <= 0));
const empty = computeSellerSavings({ ...realArgs, captures: [] });
assert.deepEqual(empty.rows, []);
assert.equal(empty.planSaving, 0);
realRuns = 0;
const offCart = computeSellerSavings({ ...realArgs, captures: captures.map(c => ({ ...c, offers: c.offers.filter(o => o.cardName.startsWith("Other card")) })) });
assert.equal(realRuns, 1, "Off-cart-only captures skip every stock optimizer run");
assert.ok(offCart.rows.every(row => row.reason.kind === "no-change" && row.saving === 0));
assert.equal(offCart.planSaving, 0);
assert.equal(headline([], 2, 6, n => `${n.toFixed(2)} EUR`), "You can probably save about 2.00 EUR. Stock from several sellers together lowers your total.");
assert.equal(describeSellerSaving({ ...same.rows[0], reason: { kind: "unknown" } }).amount, "—");
console.log(`Seller savings: logic, copy, completeness, quantities and determinism passed; real December cart + 8 sellers: ${elapsed.toFixed(0)} ms, ${real.planSaving} EUR plan saving.`);
