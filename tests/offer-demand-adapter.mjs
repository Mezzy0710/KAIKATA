import assert from 'node:assert/strict';
import { adaptSelectedWants, candidateOfferEligible, wizardCaptureToCartPayload } from '../src/offer-demand-adapter.mjs';
import { parseExtractedCartPayload } from '../src/importer.mjs';
import { estimateSellerCost } from '../src/seller-cost.mjs';
import { mergeCandidateOffers } from '../src/candidates.mjs';
import { makeVariantKey, normalizeOfferKey } from '../src/offer-groups.mjs';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const offer = (overrides = {}) => ({
  cardName: 'Island', comparableCardName: 'Island', productId: '101', setName: 'Alpha',
  language: 'English', condition: 'Near Mint', quantity: 3, unitPrice: 1.25,
  foil: false, signed: false, altered: false, extras: [], ...overrides
});
const base = [{ cardName: 'Island', offers: [offer(), offer({ productId: '202', setName: 'Beta', language: 'German', foil: true })] }];
const want = (overrides = {}) => ({ idWant: 'w1', row: 1, cardName: 'Island', quantity: 2, idProduct: 101, productPath: 'product', expansion: 'Alpha', languageAny: false, languages: ['English'], minCondition: 'Good', foil: 'no', signed: 'no', altered: 'no', warnings: [], ...overrides });
let result = adaptSelectedWants({ capture: { data: { wants: [want()], warnings: [] } }, offerGroups: base });
assert.equal(result.groups.length, 1);
assert.equal(result.groups[0].offers.length, 1);
assert.equal(result.desiredQuantityByCard[result.groups[0].cardName], 2);
assert.equal(result.ambiguities.length, 0);
assert.equal(result.groups[0].selectedWant.idWant, 'w1', 'required demand retains the selected restrictions for fetched stock');

const fetched = {
  idArticle: '77', sellerName: 'FreshSeller', sellerCountry: 'Germany', wantsListId: '90000001',
  productId: '101', cardName: 'Island', expansion: 'Alpha', condition: 'Near Mint',
  language: 'English', foil: false, signed: false, altered: false, extras: [], price: 0.75, available: 2
};
const candidateContext = mergeCandidateOffers({
  cartSellers: [], offerGroups: result.groups,
  candidateSellers: [{ sellerName: 'FreshSeller', sellerCountry: 'Germany', wantsListId: '90000001', capturedAt: '2026-12-21T18:00:00Z', offers: [fetched, { ...fetched, idArticle: '78', productId: '202' }] }],
  cardKey: normalizeOfferKey, variantKey: makeVariantKey,
  candidateEligible: ({ group, offer }) => candidateOfferEligible({ want: group.selectedWant, offer, allowedUnknownReasons: group.allowedUnknownWantReasons })
});
assert.equal(candidateContext.stats.afterFilter, 1, 'fetched stock enters the existing demand group only when its printing and restrictions match');
assert.equal(candidateContext.stats.excludedByDemand, 1, 'a mismatched exact printing is rejected');
assert.equal(candidateContext.offerGroups[0].offers.at(-1).productId, '101');

result = adaptSelectedWants({ capture: { wants: [want({ quantity: null, foil: null })], warnings: [] }, offerGroups: base });
assert.equal(result.groups.filter(group => group.wantId).length, 0, 'invalid quantities block the demand');
// The row is named for review, but its card stays in the plan as the cart has it: leaving it out
// would count its price as a saving.
assert.deepEqual(result.groups.map(group => [group.cardName, group.notOnList, group.offers.length]), [['Island', true, 2]], 'the cart keeps the card of a row that cannot be used');
assert.equal(result.desiredQuantityByCard.Island, base[0].requiredQuantity);
{
  const two = adaptSelectedWants({ capture: { wants: [want({ quantity: null }), want({ idWant: 'w2', row: 2 })], warnings: [] }, offerGroups: base });
  assert.deepEqual(two.groups.map(group => group.wantId), ['w2'], 'a second, usable row for the same card is the demand; nothing is counted twice');
}
assert.ok(result.ambiguities[0].reasons.some(reason => /quantity/.test(reason)));

// The wants list has condition codes, offers have full names (or codes).
const eligible = (wantFields, offerFields) => candidateOfferEligible({ want: want(wantFields), offer: offer(offerFields) });
assert.equal(eligible({ minCondition: 'EX' }, { condition: 'Near Mint' }), true);
assert.equal(eligible({ minCondition: 'EX' }, { condition: 'EX' }), true);
assert.equal(eligible({ minCondition: 'NM' }, { condition: 'Excellent' }), false, 'a worse copy stays out');
assert.equal(eligible({ minCondition: 'NM' }, { condition: 'Mint' }), true);
assert.equal(eligible({ minCondition: 'MT' }, { condition: 'NM' }), false);
assert.equal(eligible({ minCondition: 'PO' }, { condition: 'LP' }), true);
assert.equal(eligible({ minCondition: 'EX' }, { condition: 'Shiny' }), false, 'an unreadable condition still needs an override');
// Set names differ by page ("Extras Version 1", "Extras", "V.1"); an equal product ID is the printing.
assert.equal(eligible({ expansion: 'Alpha: Extras Version 1' }, { setName: 'V.1' }), true);
assert.equal(eligible({ expansion: 'Alpha' }, { setName: '' }), true);
assert.equal(eligible({}, { productId: '202' }), false, 'another printing stays out');
assert.equal(eligible({}, { productId: '' }), false, 'without an ID the printing is unknown');

// A seller page read with no special marks on the offer (extras: []) shows it is neither signed nor altered.
{
  const plain = { ...fetched, idArticle: '78', extras: [] };
  delete plain.signed; delete plain.altered;
  const row = adaptSelectedWants({ capture: { data: { wants: [want()], warnings: [] } }, offerGroups: base }).groups[0].selectedWant;
  assert.equal(candidateOfferEligible({ want: row, offer: plain }), true, 'a plain stock offer passes "signed: no" and "altered: no"');
  assert.equal(candidateOfferEligible({ want: row, offer: { ...plain, extras: ['Signed'] } }), false, 'a signed one does not');
  assert.equal(candidateOfferEligible({ want: row, offer: { ...plain, extras: null } }), false, 'extras that were not read stay unknown');
}

const unknown = [{ cardName: 'Island', offers: [offer({ language: '', condition: '', foil: null, signed: null, altered: null, extras: null })] }];
result = adaptSelectedWants({ capture: { wants: [want()], warnings: [] }, offerGroups: unknown });
assert.equal(result.groups[0].offers.length, 0, 'unknown fields never pass silently');
assert.ok(result.ambiguities[0].reasons.length >= 4);
result = adaptSelectedWants({ capture: { wants: [want()], warnings: [] }, offerGroups: unknown, overrides: { w1: result.ambiguities[0].reasons } });
assert.equal(result.groups[0].offers.length, 1, 'only a recorded user override admits unknown fields');
assert.equal(result.ambiguities.length, 0);

result = adaptSelectedWants({ capture: { wants: [want({ productPath: null })], warnings: [] }, offerGroups: [
  { cardName: 'Island (V.1)', offers: [offer()] }, { cardName: 'Island (V.2)', offers: [offer({ productId: '202' })] }
] });
assert.equal(result.groups.filter(group => group.wantId).length, 0);
assert.deepEqual(result.groups.map(group => group.notOnList), [true, true], 'both versions stay as the cart has them');
assert.match(result.ambiguities[0].reasons.join(' '), /printing rule/);

const wizard = wizardCaptureToCartPayload({ sourceUrl: 'https://cardmarket.test/wizard', data: {
  warnings: ['fixture warning'], sellers: [{ sellerName: 'Seller', country: 'Germany', articleValue: 2.5, shipping: 1.2, total: 3.7, articles: [
    { idArticle: '9', idProduct: 101, cardName: 'Island', expansion: 'Alpha', idExpansion: 4, condition: 'Near Mint', language: 'English', quantity: 2, unitPrice: 1.25, foil: false, extras: [] }
  ] }]
} });
assert.equal(wizard.source, 'wizard-capture');
assert.equal(wizard.sellers[0].shippingValue, 1.2);
assert.equal(wizard.sellers[0].shippingCostOverride, 1.2);
assert.equal(wizard.sellers[0].trusteeValue, null);
assert.equal(wizard.sellers[0].trusteeUnknown, false, 'its shipping price includes the fee');
assert.equal(wizard.sellers[0].items[0].quantity, 2);
assert.deepEqual(wizard.warnings, ['fixture warning']);
assert.throws(() => wizardCaptureToCartPayload({ data: { sellers: [] } }), /no seller rows/);
const fixtureContext = {};
for (const name of ['cartforge-wants-parser', 'cartforge-wantslist-parser', 'cartforge-wizard-parser']) {
  vm.runInNewContext(await readFile(new URL(`../extension/${name}.js`, import.meta.url), 'utf8'), fixtureContext);
}
const wizardHtml = await readFile(new URL('fixtures/pages-2026-12/wizard-results.html', import.meta.url), 'utf8');
const wizardData = JSON.parse(JSON.stringify(fixtureContext.CartforgeWizardParser.parseWizardResults(wizardHtml)));
const fullPayload = wizardCaptureToCartPayload({ data: wizardData, sourceUrl: 'fixture://wizard' });
const parsedWizard = parseExtractedCartPayload(JSON.stringify(fullPayload));
assert.equal(parsedWizard.ok, true);
assert.equal(parsedWizard.parsed.sellerCount, 10);
assert.equal(parsedWizard.parsed.sellers.flatMap(seller => seller.items).reduce((sum, item) => sum + item.quantity, 0), 30);
assert.equal(parsedWizard.parsed.sellers[0].trusteeUnknown, false);
// A panel saved before 3.2.2 called the fee unknown.
assert.equal(parseExtractedCartPayload(JSON.stringify({ ...fullPayload, sellers: fullPayload.sellers.map(seller => ({ ...seller, trusteeUnknown: true })) })).parsed.sellers[0].trusteeUnknown, false);
assert.equal(parsedWizard.parsed.sellers[0].shippingCostOverride, wizardData.sellers[0].shipping);
assert.equal(parsedWizard.parsed.sellers[0].trusteeValue, null);
const cost = estimateSellerCost(parsedWizard.parsed.sellers[0], 0, parsedWizard.parsed.sellers[0].items.map((item, itemIndex) => ({
  sellerIndex: 0,
  itemIndex,
  articleId: item.articleId,
  productId: item.productId,
  cardName: item.cardName,
  setName: item.setName,
  collectorNumber: item.collectorNumber,
  language: item.language,
  condition: item.condition,
  foil: item.foil,
  signed: item.signed,
  altered: item.altered,
  requiredQuantity: item.quantity,
  quantity: item.quantity,
  unitPrice: item.price
})), []);
assert.equal(cost.trusteeSource, 'in_shipping');
assert.equal(cost.trusteeFeeValue, 0, 'never added a second time');
assert.equal(cost.shippingValue, wizardData.sellers[0].shipping, 'observed Wizard shipping is preserved');
const listHtml = await readFile(new URL('fixtures/pages-2026-12/wants-list.html', import.meta.url), 'utf8');
const listData = JSON.parse(JSON.stringify(fixtureContext.CartforgeWantsListParser.parseWantsList(listHtml, 'https://cardmarket.test/en/Magic/Wants/90000001')));
const offersByName = new Map();
for (const seller of wizardData.sellers) for (const article of seller.articles) {
  const key = article.cardName;
  if (!offersByName.has(key)) offersByName.set(key, []);
  offersByName.get(key).push({ ...article, sellerName: seller.sellerName, unitPrice: article.unitPrice, quantity: article.quantity, setName: article.expansion, productId: article.idProduct, language: article.language, condition: article.condition, foil: article.foil, extras: article.extras || [] });
}
const fixtureGroups = [...offersByName].map(([cardName, offers]) => ({ cardName, offers }));
const fixtureAdapted = adaptSelectedWants({ capture: { data: listData }, offerGroups: fixtureGroups });
assert.deepEqual(fixtureAdapted.ambiguities, [], 'the real list matches its own Wizard result: codes compare with full names, IDs prove the printing');
assert.ok(fixtureAdapted.groups.every(group => group.offers.reduce((sum, item) => sum + item.quantity, 0) >= group.requiredQuantity), 'every want is covered, the three Swamps included');
assert.equal(fixtureAdapted.groups.length, listData.wants.length, 'every want row creates an explicit demand, even if blocked');
assert.ok(fixtureAdapted.ambiguities.every(entry => Array.isArray(entry.reasons) && entry.reasons.length), 'fixture uncertainty is represented, never silently dropped');
console.log('✓ offer-demand-adapter: per-want quantity, exact printing, restrictions, visible unknowns, explicit override, 2026 fixtures, Wizard costs with the trustee fee in the shipping price');
