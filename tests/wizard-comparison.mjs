import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { parseExtractedCartPayload } from '../src/importer.mjs';
import { wizardCaptureToCartPayload } from '../src/offer-demand-adapter.mjs';
import { compareWizardBasket } from '../src/wizard-comparison.mjs';
import { wizardComparisonTemplate } from '../src/view-wizard-comparison.mjs';
import { __testing } from '../src/app.mjs';

await import('../extension/cartforge-wants-parser.js');
await import('../extension/cartforge-wizard-parser.js');
const { parseWizardResults } = globalThis.CartforgeWizardParser;
const html = await readFile(new URL('./fixtures/pages-2026-12/wizard-results.html', import.meta.url), 'utf8');
const capturedAt = '2026-12-20T12:00:00.000Z';
const now = Date.parse('2026-12-21T08:00:00.000Z');
const data = parseWizardResults(html);
const payload = wizardCaptureToCartPayload({ kind: 'wizard', capturedAt, sourceUrl: 'fixture://wizard-results', data });
const parsedResult = parseExtractedCartPayload(JSON.stringify(payload));
assert.equal(parsedResult.ok, true);
assert.equal(parsedResult.parsed.wizardCapturedAt, capturedAt, 'import preserves the Wizard capture time');
assert.deepEqual(parsedResult.parsed.wizardSummary, data.summary, 'import preserves the original Wizard summary');

const state = __testing.state;
state.shippingData = [];
state.variantPreferences = {};
const fixtureGroups = __testing.buildOfferGroups(parsedResult.parsed.sellers);
state.desiredQuantityByCard = Object.fromEntries(fixtureGroups.map(group => [group.cardName, group.requiredQuantity]));
const fixtureResult = __testing.optimizeCart(parsedResult.parsed.sellers, fixtureGroups);
const fixtureComparison = compareWizardBasket({
  source: parsedResult.parsed.source,
  capturedAt: parsedResult.parsed.wizardCapturedAt,
  summary: parsedResult.parsed.wizardSummary,
  sellers: parsedResult.parsed.sellers,
  warnings: parsedResult.parsed.warnings,
  result: fixtureResult,
  demandGroups: fixtureGroups,
  now
});
assert.equal(fixtureComparison.original.sellerCount, 10);
assert.equal(fixtureComparison.original.copies, 30);
assert.equal(fixtureComparison.original.articleValue, 276.83);
assert.equal(fixtureComparison.original.shippingValue, 59.45);
assert.equal(fixtureComparison.original.totalKnown, 336.28);
assert.equal(fixtureComparison.selected.totalKnown, 336.28);
assert.equal(fixtureComparison.equivalentDemand, true);
assert.equal(fixtureComparison.reconciled, true);
assert.equal(fixtureComparison.complete, false, 'unknown Wizard trustee fees suppress savings');
assert.equal(fixtureComparison.savings, null);
assert.match(fixtureComparison.reasons.join(' '), /Trustee fees are missing/);
const fixtureView = wizardComparisonTemplate(fixtureComparison);
assert.match(fixtureView, /Original Wizard known amount/);
assert.match(fixtureView, /EUR 336\.28/);
assert.match(fixtureView, /trustee Unknown/);
assert.match(fixtureView, /Savings suppressed/);

function makeSeller(name, { price = 10, shipping = 2, trustee = 0, shippingOverride = shipping, productId = 'product-a', foil = false, language = 'English', condition = 'Near Mint' } = {}) {
  const item = {
    articleId: `${name}-article`, productId, cardName: 'Example Card', quantity: 1, price,
    foil, signed: false, altered: false, language, condition, setName: 'Example Set'
  };
  return {
    sellerName: name, sellerCountry: 'Germany', shippingMethod: 'Tracked Letter', trackingStatus: 'tracked',
    articleValue: price, shippingValue: shipping, shippingCostOverride: shippingOverride,
    shippingCostObserved: true, trusteeValue: trustee, trusteeUnknown: false,
    total: price + shipping, items: [item]
  };
}

function summaryFor(sellers) {
  return {
    shipments: sellers.length,
    articles: sellers.reduce((sum, seller) => sum + seller.items.reduce((n, item) => n + item.quantity, 0), 0),
    wantedArticles: sellers.reduce((sum, seller) => sum + seller.items.reduce((n, item) => n + item.quantity, 0), 0),
    articleValue: sellers.reduce((sum, seller) => sum + seller.articleValue, 0),
    shipping: sellers.reduce((sum, seller) => sum + seller.shippingValue, 0),
    total: sellers.reduce((sum, seller) => sum + seller.total, 0)
  };
}

function offerFor(seller, sellerIndex = 0, overrides = {}) {
  const item = seller.items[0];
  return {
    sellerIndex, itemIndex: 0, articleId: item.articleId, productId: item.productId,
    cardName: item.cardName, setName: item.setName, condition: item.condition,
    language: item.language, foil: item.foil, signed: item.signed, altered: item.altered,
    quantity: item.quantity, requiredQuantity: item.quantity, unitPrice: item.price,
    ...overrides
  };
}

function resultFor(offer, { shipping = 2, trustee = 0, shippingUnknown = false } = {}) {
  const articleValue = offer.unitPrice * offer.requiredQuantity;
  const knownShipping = shippingUnknown ? 0 : shipping;
  const selectedTotal = articleValue + knownShipping + trustee;
  return {
    selectedOffers: [offer], cardTotal: articleValue, selectedTotal,
    shippingTotal: knownShipping, trusteeTotal: trustee,
    totalIncomplete: shippingUnknown, shippingIncomplete: shippingUnknown, trusteeIncomplete: false,
    partialPlan: false, insufficientGroups: [],
    usedSellers: [{ sellerIndex: offer.sellerIndex, seller: { sellerName: 'Selected seller' } }],
    sellerCosts: [{
      sellerIndex: offer.sellerIndex, articleValue, shippingValue: shippingUnknown ? null : shipping,
      shippingUnknown, trusteeFeeValue: trustee, trusteeUnknown: false, cardmarketFeeValue: 0,
      totalCost: shippingUnknown ? Number.POSITIVE_INFINITY : shipping + trustee
    }]
  };
}

function compare(sellers, result, options = {}) {
  return compareWizardBasket({
    source: 'wizard-capture', capturedAt, summary: summaryFor(sellers), sellers,
    result, now, ...options
  });
}

// A total-level equality can hide opposite per-seller model errors.
{
  const sellers = [
    makeSeller('Seller A', { shippingOverride: 3 }),
    makeSeller('Seller B', { shippingOverride: 1 })
  ];
  const offers = sellers.map((seller, index) => offerFor(seller, index));
  const selected = {
    selectedOffers: offers, cardTotal: 20, selectedTotal: 24,
    totalIncomplete: false, shippingIncomplete: false, trusteeIncomplete: false,
    partialPlan: false, insufficientGroups: [],
    sellerCosts: sellers.map((seller, sellerIndex) => ({
      sellerIndex, articleValue: 10, shippingValue: 1, shippingUnknown: false,
      trusteeFeeValue: 0, trusteeUnknown: false, cardmarketFeeValue: 0, totalCost: 1
    }))
  };
  const comparison = compare(sellers, selected);
  assert.equal(sellers.reduce((sum, seller) => sum + seller.total, 0), selected.selectedTotal);
  assert.equal(comparison.complete, false);
  assert.match(comparison.reasons.join(' '), /Seller A: the original Wizard basket does not re-score/);
  assert.match(comparison.reasons.join(' '), /Seller B: the original Wizard basket does not re-score/);
}

// Complete baskets support positive, zero, and negative differences.
{
  const original = makeSeller('Original');
  const originalOffer = offerFor(original);
  const scenarios = [
    { label: 'positive saving', selectedPrice: 8, expected: 2 },
    { label: 'zero difference', selectedPrice: 10, expected: 0 },
    { label: 'negative saving', selectedPrice: 12, expected: -2 }
  ];
  for (const scenario of scenarios) {
    const selected = resultFor({ ...originalOffer, unitPrice: scenario.selectedPrice });
    const comparison = compare([original], selected);
    assert.equal(comparison.complete, true, scenario.label);
    assert.equal(comparison.savings, scenario.expected, scenario.label);
  }
}

// Quantities and every comparison-critical identity attribute must agree.
{
  const original = makeSeller('Original');
  const originalOffer = offerFor(original);
  const doubled = resultFor({ ...originalOffer, requiredQuantity: 2, quantity: 2, unitPrice: 10 }, { shipping: 2 });
  assert.equal(compare([original], doubled).equivalentDemand, false, 'mismatched quantities are blocked');
  for (const change of [
    { productId: 'other-product' }, { foil: true }, { language: 'German' },
    { condition: 'Played' }, { signed: true }, { altered: true }
  ]) {
    assert.equal(compare([original], resultFor({ ...originalOffer, ...change })).equivalentDemand, false, JSON.stringify(change));
  }
}

// Active explicit restrictions must preserve each original source row exactly once.
{
  const original = makeSeller('Original');
  const originalOffer = offerFor(original);
  const validGroup = { cardName: 'Example demand', requiredQuantity: 1, offers: [originalOffer] };
  assert.equal(compare([original], resultFor(originalOffer), { demandGroups: [validGroup] }).complete, true);
  const excludedGroup = { ...validGroup, offers: [] };
  const restricted = compare([original], resultFor(originalOffer), { demandGroups: [excludedGroup] });
  assert.equal(restricted.complete, false);
  assert.match(restricted.reasons.join(' '), /active offer restrictions/);
}

// Stale, partial, missing-fee, and changed-shipping data never produce savings.
{
  const original = makeSeller('Original');
  const originalOffer = offerFor(original);
  const result = resultFor(originalOffer);
  const stale = compare([original], result, { capturedAt: '2026-12-19T07:59:59.999Z' });
  assert.equal(stale.complete, false);
  assert.match(stale.reasons.join(' '), /older than 24 hours/);
  const partial = compare([original], result, { warnings: ['Missing article quantity.'] });
  assert.equal(partial.complete, false);
  assert.match(partial.reasons.join(' '), /parser warnings/);
  const unknownTrustee = makeSeller('Original', { trustee: null });
  unknownTrustee.trusteeUnknown = true;
  const missingFee = compare([unknownTrustee], resultFor(offerFor(unknownTrustee)));
  assert.equal(missingFee.complete, false);
  assert.match(missingFee.reasons.join(' '), /Trustee fees are missing/);
  const changedShipment = compare([original], resultFor(originalOffer, { shippingUnknown: true }));
  assert.equal(changedShipment.complete, false);
  assert.equal(changedShipment.selected.shippingUnknown, true);
  assert.match(changedShipment.reasons.join(' '), /no Wizard shipping is extrapolated/);
}

// Malformed dates and summaries render safe, explicit unknown values.
{
  const original = makeSeller('Original');
  const incomplete = compare([original], resultFor(offerFor(original)), { capturedAt: null, summary: null });
  const markup = wizardComparisonTemplate(incomplete);
  assert.match(markup, /Date unavailable/);
  assert.match(markup, /Savings suppressed/);
  assert.match(markup, /The Wizard summary is missing/);
  assert.equal(compareWizardBasket({ source: 'cart', sellers: [original] }), null);
}

console.log('✓ Wizard comparison: per-seller reconciliation, equivalent demands, stale/partial/unknown costs, and complete deltas');
