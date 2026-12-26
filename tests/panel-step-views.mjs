// Cart, Lists and Watchlist views of the side panel: pure models for every state on the real
// 2026-12 cart, a smoke run of their DOM on a tiny fake document, and text contrast from the tokens.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { parseExtractedCartPayload } from '../src/importer.mjs?v=20261230a1';
import { buildDefaultDesiredQuantities, buildOfferGroups } from '../src/offer-groups.mjs?v=20261230a1';
import { adaptSelectedWants, wizardCaptureToCartPayload, chosenOnly, conditionChoice } from '../src/offer-demand-adapter.mjs?v=20261230a1';
import { compactPriceGuide } from '../src/price-guide-loader.mjs';
import { createWatchlistStore, WATCHLIST_KEY } from '../src/watchlist.mjs';
import { alertBox, badge, el, fold, icon, keyNumber, panelMoney, rowMark, sellerRow } from '../src/panel-view.mjs?v=20261230a1';
import { CONDITION_NAMES, FLAG_CODES, ICONS, conditionPill, flag, svgIcon } from '../src/panel-icons.mjs?v=20261230a1';
import { cartStepModel, classifyCartRead, drawCartStep } from '../src/panel-step-cart.mjs?v=20261230a1';
import { listsStepModel, wantsListIdOf } from '../src/panel-step-lists.mjs?v=20261230a1';
import { __testing } from '../src/app.mjs';
import { state, ui } from '../src/app-context.mjs?v=20261230a1';
import { fakeDocument } from './helpers/fake-dom.mjs';
import { WATCH_FORM_DEFAULTS, formFromWatch, formHint, formPrices, formState, guidePrices, initPanelWatchlist, priceGap, priceHistoryLine, printingOptions, searchCards, trendNote, watchEdits, watchFromForm, watchlistModel } from '../src/panel-watchlist.mjs?v=20261230a1';

const { optimizeCart } = __testing;
ui.render = () => {};
const read = path => fs.readFileSync(new URL(path, import.meta.url), 'utf8');
const shipping = JSON.parse(read('../shipping_data.json'));
const parsed = parseExtractedCartPayload(read('fixtures/real-cart-2026-12.txt'), shipping).parsed;
const CART = 'https://www.cardmarket.com/de/Magic/ShoppingCart', LIST = 'https://www.cardmarket.com/en/Magic/Wants/90000001';
const page = (type, url = '') => ({ type, url });
const NOW = Date.parse('2026-12-22T12:00:00Z');
// Drawn views read the clock themselves (a price hit lasts 24 hours), so the clock stands still here.
Date.now = () => NOW;

// ── money ─────────────────────────────────────────────────────────────────────────
assert.equal(panelMoney(324.13), '€324.13');
assert.equal(panelMoney(0), '€0.00');
assert.equal(panelMoney(null), 'Unknown');

// ── cart ───────────────────────────────────────────────────────────────────────────────────
let cart = cartStepModel({ activePage: page('other') });
assert.equal(cart.mode, 'empty');
assert.deepEqual(cart.options.map(o => [o.title, o.open]), [['On a wants list', false], ['Already in your cart', false]], 'the Wizard comes first');
assert.ok(cart.options.every(o => o.href.startsWith('https://www.cardmarket.com/en/Magic/')));
assert.deepEqual(cart.primary, { label: 'Read my cards', action: '', disabled: true, note: 'First open one of the two pages' });
cart = cartStepModel({ activePage: page('cart', CART) });
assert.deepEqual(cart.options.map(o => o.open), [false, true]);
assert.equal(cart.options[0].href, 'https://www.cardmarket.com/en/Magic/Wants/ShoppingWizard', 'links are the English pages');
assert.deepEqual([cart.primary.label, cart.primary.action, cart.primary.disabled, cart.primary.note], ['Read this cart', 'read-cart', false, 'Only reads the page. Buys nothing.'], 'said before the press');
cart = cartStepModel({ activePage: page('wizard') });
assert.deepEqual([cart.primary.label, cart.primary.action, cart.options[0].open], ['Read this Wizard result', 'read-wizard', true]);
assert.deepEqual(cartStepModel({ activePage: page('cart'), busy: true }).primary.disabled, true);
const changed = { tone: 'danger', text: 'Cardmarket page changed: 1 of 10 seller sections have no article rows.' };
cart = cartStepModel({ activePage: page('cart'), notice: changed });
assert.deepEqual(cart.notice, changed, 'a changed page is an error, not an empty state');

const cartRead = cartStepModel({ parsed, activePage: page('other') });
assert.deepEqual([cartRead.total, cartRead.label, cartRead.shipments], ['€336.53', 'your cart now', 10]);
assert.deepEqual(cartRead.results, { text: 'Cart', count: 1, age: '', more: null, dropped: '' });
assert.equal(cartRead.sellers.length, 10);
assert.deepEqual([cartRead.sellers[4].name, cartRead.sellers[4].country, cartRead.sellers[4].total], ['Seller06', 'Italy', '€17.88']);
assert.ok(cartRead.sellers.every(seller => seller.items.every(item => item.condition.length === 2)), 'conditions are the short codes of the pills');
assert.deepEqual([cartRead.primary.label, cartRead.primary.disabled, cartRead.reread], ['Read this wants list', true, null]);
const onCartPage = cartStepModel({ parsed, activePage: page('cart'), readAt: NOW - 13 * 60000, now: NOW });
assert.deepEqual([onCartPage.reread, onCartPage.results.age], [{ action: 'read-cart', label: 'Read again', disabled: false, more: false }, 'Read 13 min ago']);
assert.equal(cartStepModel({ parsed, activePage: page('cart'), editable: false }).reread, null, 'a finished step has no actions');
assert.equal(cartStepModel({ parsed: { ...parsed, sellers: [{ ...parsed.sellers[0], total: null }] } }).total, 'Unknown');

const payload = JSON.parse(parsed.rawText);
const readArgs = { payload, current: parsed, shippingData: shipping, confirmedPlan: { sessionId: 's', addRows: [] } };
assert.equal(classifyCartRead({ ...readArgs, confirmedPlan: null }), 'new');
assert.equal(classifyCartRead(readArgs), 'same');
assert.equal(classifyCartRead({ ...readArgs, payload: { ...payload, sellers: payload.sellers.slice(1) } }), 'changed');

// ── lists ──────────────────────────────────────────────────────────────────────────────────
const sandbox = vm.createContext({ URL, console });
for (const file of ['cartforge-wants-parser.js', 'cartforge-wantslist-parser.js', 'cartforge-wizard-parser.js']) vm.runInContext(read(`../extension/${file}`), sandbox);
const parseWith = (pattern, fixture, url) => {
  const api = Object.entries(sandbox).find(([key]) => pattern.test(key))[1];
  return JSON.parse(JSON.stringify(Object.values(api).find(value => typeof value === 'function')(read(`fixtures/pages-2026-12/${fixture}`), url)));
};
const listData = parseWith(/wantslist/i, 'wants-list.html', LIST);
const capture = { schemaVersion: 1, kind: 'wants-list', sourceUrl: LIST, capturedAt: '2026-12-22T10:00:00Z', data: listData };
const offerGroups = buildOfferGroups(parsed.sellers);
const desired = buildDefaultDesiredQuantities(offerGroups);
const entry = { id: '90000001', name: listData.name, capture };
const view = extra => ({ busy: false, lists: [entry], selectedId: '90000001', overrides: {}, applied: null, saveError: '', error: '', ...extra });
const lists = extra => listsStepModel({ parsed, offerGroups, desired, captures: view(), activePage: page('other'), now: NOW, ...extra });

assert.deepEqual([wantsListIdOf(LIST), wantsListIdOf('https://www.cardmarket.com/en/Magic/Wants'), wantsListIdOf('')], ['90000001', '', '']);
let list = lists({ captures: view({ lists: [] }) });
assert.equal(list.mode, 'unread');
assert.deepEqual(list.primary, { label: 'Read this wants list', action: 'read-list', disabled: true, note: 'First open your wants list', skip: { label: 'Go on without a list', action: 'skip-list', disabled: false } });
const linked = { ...parsed, wantsListIds: ['90000001'] };
list = lists({ parsed: linked, activePage: page('cart', CART) });
assert.deepEqual([list.fromCart, list.name, list.href], [true, listData.name, 'https://www.cardmarket.com/en/Magic/Wants/90000001'], "the name comes from the cart's seller link");
assert.equal(lists({ parsed: linked, captures: view({ lists: [], selectedId: '' }) }).name, 'List 90000001', 'an unseen list is named by its number');
assert.deepEqual(list.stored, { label: `Use ${listData.name}`, age: 'Read 2 h ago' });
assert.equal(lists({ now: NOW + 86400000 }).stored, null, 'an old copy is not offered');
list = lists({ parsed: linked, activePage: page('wants-list', LIST) });
assert.deepEqual([list.onPage, list.otherList, list.primary.disabled, list.primary.note], [true, false, false, 'Only reads the page. Buys nothing.']);
assert.equal(lists({ activePage: page('wants-list', 'https://www.cardmarket.com/en/Magic/Wants') }).primary.disabled, true, 'the overview is not a list');
assert.equal(lists({ parsed: { ...parsed, wantsListIds: ['7'] }, activePage: page('wants-list', LIST) }).otherList, true);
assert.equal(lists({ captures: view({ error: 'Cardmarket page changed.' }) }).errors[0].text, 'Cardmarket page changed.');

// The real fixture's wants all resolve since condition codes and product IDs match (PR 105).
// Blank two minimum conditions so the review states still have rows to show.
const reviewData = { ...listData, wants: listData.wants.map((want, index) => index < 2 ? { ...want, minCondition: null } : want) };
const applyWith = (overrides, data = reviewData) => {
  const all = adaptSelectedWants({ capture: { data }, offerGroups, overrides: chosenOnly(overrides) });
  const result = adaptSelectedWants({ capture: { data }, offerGroups, overrides });
  return { demandGroups: result.groups, desired: result.desiredQuantityByCard,
    captures: view({ overrides, applied: { capture: { ...capture, data }, entries: all.ambiguities } }) };
};
assert.equal(lists(applyWith({}, listData)).review, 0, 'every real fixture want matches a cart copy');
list = lists(applyWith({}));
assert.equal(list.mode, 'read');
assert.equal(list.meta, '12 cards, 30 copies, read 2 h ago');
assert.equal(list.stale, false);
assert.equal(lists({ ...applyWith({}), now: NOW + 86400000 }).stale, true, 'Old after 24 hours');
const flagged = list.rows.filter(row => row.review);
assert.ok(flagged.length > 1);
assert.equal(list.review, flagged.length);
assert.deepEqual([list.primary.disabled, list.primary.note], [true, `Answer the ${flagged.length} questions above first`]);
assert.ok(flagged.every(row => row.question === 'which condition is still fine?' && row.answer === 'Any is fine'), 'asked in plain words');
assert.ok(flagged.every(row => row.why && row.details.some(part => part.unknown)), 'each flagged row names its reason and marks the unknown detail');
// The usual rule is said once, in words; a row only shows what differs from it.
{
  const calm = lists(applyWith({}, listData));
  assert.equal(calm.rule, 'Excellent or better, English, any printing');
  assert.deepEqual(calm.rows.find(row => row.name === 'Ancient Tomb').details, []);
  assert.deepEqual(calm.rows.find(row => row.name === 'Swamp (V.1)').details.map(part => part.text), ['Near Mint or better', 'Any language', 'Reality Fracture: Extras Version 1', 'Foil']);
  assert.deepEqual(calm.rows.find(row => row.name === 'Hardened Scales').details.map(part => part.text), ['Secret Lair Drop Series: Totally TubuLair Superdrop']);
  assert.doesNotMatch(JSON.stringify(calm), /EX\+|NM\+/);
  assert.equal(calm.absent.length, 0);
}
// A missing minimum condition can be chosen instead of accepting any copy.
{
  const [first, second] = flagged;
  assert.deepEqual([first.conditions, first.chosen], [['MT', 'NM', 'EX', 'GD', 'LP', 'PL', 'PO'], '']);
  const groupOf = (overrides) => applyWith(overrides).demandGroups.find(group => group.wantId === first.key);
  const chosen = lists(applyWith({ [first.key]: [conditionChoice('EX')] })), row = chosen.rows.find(item => item.key === first.key);
  assert.deepEqual([row.review, row.chosen, chosen.review], [false, 'EX', flagged.length - 1]);
  assert.match(row.details.map(part => part.text).join(), /^$|Excellent/, 'the chosen rule, not "Condition unknown"');
  assert.equal(groupOf({ [first.key]: [conditionChoice('EX')] }).selectedWant.minCondition, 'EX', 'the plan and seller stock follow the choice');
  // A minimum above every copy leaves them out and says so.
  const strict = applyWith({ [second.key]: [conditionChoice('MT')] });
  assert.equal(strict.demandGroups.find(group => group.wantId === second.key).offers.length, 0);
  assert.match(lists(strict).rows.find(item => item.key === second.key).why, /No copy in your cart fits/);
  // A condition read from the list is never replaced.
  const read = adaptSelectedWants({ capture: { data: listData }, offerGroups, overrides: { [first.key]: [conditionChoice('GD')] } });
  assert.equal(read.groups.find(group => group.wantId === first.key).selectedWant.minCondition, listData.wants.find(want => String(want.idWant) === first.key).minCondition);
}
// Accepting row by row: disabled until the very last one.
const entries = applyWith({}).captures.applied.entries, overrides = {};
flagged.forEach((row, index) => {
  overrides[row.key] = entries.find(item => item.key === row.key).reasons;
  const next = lists(applyWith({ ...overrides }));
  assert.equal(next.primary.disabled, index < flagged.length - 1, `after ${index + 1} accepted`);
  assert.equal(next.review, flagged.length - index - 1);
});
const done = lists(applyWith(overrides));
assert.deepEqual([done.primary.label, done.primary.note], ['Make a plan', 'Next: find a cheaper way to buy these cards. Buys nothing.']);
assert.equal(done.short, done.rows.filter(row => row.why).length);
assert.ok(done.rows.filter(row => row.why).every(row => /No copy in your cart fits/.test(row.why)), 'uncovered wants are named, not hidden');
// Wants the cart does not hold are listed apart: nothing to accept, nothing added to the plan.
const absentData = { ...listData, wants: [listData.wants[1], { ...listData.wants[0], idWant: 'x1', row: 98, cardName: 'Not In This Cart' }, { ...listData.wants[3], idWant: 'x2', row: 99, idProduct: '1' }] };
const absent = lists(applyWith({}, absentData));
assert.deepEqual([absent.rows.length, absent.absent.map(row => row.name), absent.review], [1, ['Not In This Cart', 'Hardened Scales'], 0]);
assert.equal(absent.absentTitle, '2 cards of your list are not in your cart');
assert.equal(absent.primary.disabled, false);
assert.equal(applyWith({}, absentData).demandGroups.filter(group => !group.notOnList).length, 1, 'the other groups are cart cards the list does not name');
assert.equal(absent.kept.length, applyWith({}, absentData).demandGroups.length - 1, 'and they are shown');
assert.deepEqual(lists({ captures: view({ saveError: 'Not saved.', readErrors: [{ text: 'Could not look.' }] }) }).errors,
  [{ text: 'Not saved.', retry: true }, { text: 'Could not look.', retry: false }]);
// A list in another tab never looks like a problem with what is on screen; in the tab in front it is one.
{
  const readErrors = [{ url: 'https://www.cardmarket.com/en/Magic/Wants/77', text: 'This wants list could not be read. Reload that tab.' }];
  const errors = (extra) => lists({ captures: view({ readErrors }), ...extra }).errors;
  const [other] = errors({ parsed: { sellers: [], source: 'wizard-capture' } });
  assert.deepEqual([other.tone, other.strong], ['info', 'Your Wizard result is fine.']);
  assert.match(other.text, /^A wants list in another Cardmarket tab could not be read\. Reload that tab, or close it/);
  assert.equal(errors({ parsed: { sellers: [] } })[0].strong, 'Your cart is fine.');
  assert.deepEqual(errors({ activePage: { type: 'wants-list', url: readErrors[0].url } }), [{ text: readErrors[0].text, retry: false }]);
}
assert.deepEqual(lists(applyWith({}, { ...listData, warnings: ['Row count differs.'] })).notes, ['Row count differs.']);
// Quantities: editable while the step is current or reopened for editing, read-only when finished.
assert.ok(list.rows.filter(row => row.qtyKey).every(row => row.editQty));
assert.ok(lists({ ...applyWith({}), editable: false }).rows.every(row => !row.editQty));
const onlyCart = lists({ accepted: true });
assert.deepEqual([onlyCart.mode, onlyCart.rows.length, onlyCart.primary.disabled], ['cart-only', offerGroups.length, false]);
assert.ok(onlyCart.rows.every(row => row.editQty));
assert.equal(lists({ ...applyWith({}), captures: view({ ...applyWith({}).captures, lists: [{ ...entry, capture: { ...capture, capturedAt: '2026-12-22T11:00:00Z' } }] }) }).newer, true);

const wizardData = parseWith(/wizard/i, 'wizard-results.html', 'https://www.cardmarket.com/en/Magic/Wants/ShoppingWizard/Result');
const wizard = parseExtractedCartPayload(JSON.stringify(wizardCaptureToCartPayload({ data: wizardData, sourceUrl: 'x' })), shipping).parsed;
// The Wizard's own total: its shipping prices include the trustee fee.
const wizardRead = cartStepModel({ parsed: wizard });
assert.deepEqual([wizardRead.total, wizardRead.label, wizardRead.shipments], ['€336.28', 'your Wizard result', 10]);
assert.equal(wizardRead.total, panelMoney(wizardRead.sellers.reduce((sum, seller) => sum + Number(seller.total.slice(1)), 0)), 'the seller rows add up to it');
{
  state.shippingData = shipping;
  state.desiredQuantityByCard = buildDefaultDesiredQuantities(buildOfferGroups(wizard.sellers));
  const result = optimizeCart(wizard.sellers, buildOfferGroups(wizard.sellers));
  assert.equal(wizardRead.total, panelMoney(result.comparisonTotal), 'the plan without stock compares with the same total');
}
// The screen: source, key number, results read, questions, folds, one button.
{
  const groups = buildOfferGroups(wizard.sellers), wanted = buildDefaultDesiredQuantities(groups);
  const withList = (data, extra = {}) => {
    const all = adaptSelectedWants({ capture: { data }, offerGroups: groups, overrides: {} });
    return cartStepModel({ parsed: wizard, offerGroups: groups, demandGroups: all.groups, desired: all.desiredQuantityByCard, now: NOW,
      captures: view({ applied: { capture: { ...capture, data }, entries: all.ambiguities } }), ...extra });
  };
  const blank = count => ({ ...listData, wants: listData.wants.map((want, index) => index < count ? { ...want, minCondition: null } : want) });
  for (const [count, note] of [[0, 'Next: find a cheaper way to buy these cards. Buys nothing.'], [1, 'Answer the question above first'], [2, 'Answer the 2 questions above first']]) {
    const model = withList(blank(count));
    assert.equal(model.lists.rows.filter(row => row.review).length, count);
    assert.deepEqual([model.primary.label, model.primary.disabled, model.primary.note], ['Make a plan', count > 0, note], `${count} questions`);
  }
  for (const recognized of [null, { kind: 'several', ids: ['90000001'] }, { kind: 'old', ids: ['90000001'] }]) {
    const model = cartStepModel({ parsed: wizard, offerGroups: groups, desired: wanted, captures: view({ recognized }), now: recognized?.kind === 'old' ? NOW + 86400000 : NOW });
    assert.equal(model.lists.mode, 'unread');
    assert.deepEqual([model.primary.label, model.primary.disabled, model.primary.note], ['Read this wants list', true, 'First open your wants list'], recognized?.kind || 'unknown list');
  }
  const open = cartStepModel({ parsed: wizard, offerGroups: groups, captures: view(), activePage: page('wants-list', LIST), now: NOW });
  assert.deepEqual([open.primary.label, open.primary.action, open.primary.disabled], ['Read this wants list', 'read-list', false]);
  assert.deepEqual([cartStepModel({ parsed: wizard, accepted: true, offerGroups: groups, desired: wanted }).primary.disabled], [false]);
  // A second result is for Wizard results only; a result older than 24 hours is said to be left out.
  const result = (hours, name) => ({ capturedAt: new Date(NOW - hours * 3600000).toISOString(), sourceUrl: '', data: { sellers: [{ sellerName: name, articles: [{ idArticle: '1', quantity: 1 }] }] } });
  const two = withList(listData, { wizardResults: [result(1, 'Other')] });
  assert.equal(two.results.text, '2 Wizard results');
  assert.deepEqual(two.results.more, { here: false, open: 'https://www.cardmarket.com/en/Magic/Wants/ShoppingWizard', earlier: 'https://www.cardmarket.com/en/Magic/Wants/ShoppingWizard/Results' });
  assert.equal(two.results.dropped, '');
  const stale = withList(listData, { wizardResults: [result(25, 'Other')] });
  assert.deepEqual([stale.results.text, stale.results.dropped], ['1 Wizard result', '1 result is over 24 hours old and no longer used.']);
  assert.equal(cartStepModel({ parsed, now: NOW, wizardResults: [result(1, 'Other')] }).results.more, null, 'a real cart takes no Wizard results');
}
// The list a Wizard result was made from: said when it was found, asked when several fit.
{
  const wizardGroups = buildOfferGroups(wizard.sellers), used = adaptSelectedWants({ capture: { data: listData }, offerGroups: wizardGroups });
  const found = { capture, entries: used.ambiguities };
  const wizardLists = extra => lists({ parsed: wizard, offerGroups: wizardGroups, ...extra });
  const other = { id: '90000002', name: 'Other list', capture: { ...capture, data: { ...listData, id: '90000002' } } };
  const one = wizardLists({ demandGroups: used.groups, desired: used.desiredQuantityByCard, captures: view({ lists: [entry, other], applied: found, recognized: { kind: 'one', ids: ['90000001'] } }) });
  assert.deepEqual([one.mode, one.found, one.canChange], ['read', 'KAIKATA recognized it, because it fits your Wizard result.', true]);
  const change = wizardLists({ demandGroups: used.groups, captures: view({ lists: [entry, other], applied: found, choosing: true }) });
  assert.deepEqual([change.mode, change.keep, change.choices.length], ['unread', listData.name, 2]);
  const several = wizardLists({ captures: view({ lists: [entry, other], recognized: { kind: 'several', ids: ['90000001', '90000002'] } }) });
  assert.deepEqual([several.mode, several.question.options.map(option => [option.name, option.usable])], ['unread', [[listData.name, true], ['Other list', true]]]);
  const old = wizardLists({ now: NOW + 86400000, captures: view({ recognized: { kind: 'old', ids: ['90000001'] } }) });
  assert.deepEqual([old.mode, old.question.options[0].usable, old.targetId, old.stored], ['unread', false, '90000001', null]);
}
assert.ok(lists({ parsed: wizard, offerGroups: buildOfferGroups(wizard.sellers), accepted: true }).rows.every(row => !row.editQty), 'a Wizard result fixes its own counts');

// ── watchlist ──────────────────────────────────────────────────────────────────────────────
const guide = compactPriceGuide({
  savedAt: NOW - 86400000,
  priceGuide: { createdAt: '2026-12-21T02:46:53+0100', priceGuides: [{ idProduct: 1, low: 29.5, trend: 31.2 }, { idProduct: 2, low: 40, trend: 45, 'low-foil': 90, 'trend-foil': 99 }, { idProduct: 3, low: 1, trend: 2 }] },
  productList: { createdAt: '2026-12-22T02:46:53+0100', products: [{ idProduct: 1, name: 'Cavern of Souls (V.1)', idExpansion: 10, idMetacard: 500 }, { idProduct: 2, name: 'Cavern of Souls', idExpansion: 11, idMetacard: 500 }, { idProduct: 3, name: 'Soul Cavern', idExpansion: 10, idMetacard: 501 }] }
});
assert.deepEqual(searchCards(guide, 'cavern'), [{ metacardId: '500', name: 'Cavern of Souls' }, { metacardId: '501', name: 'Soul Cavern' }]);
assert.deepEqual(searchCards({ ...guide, names: undefined }, 'cavern'), [], 'a guide saved before 2.9.0 has no names');
assert.deepEqual(guidePrices(guide, { metacardId: '500' }), { low: 29.5, trend: 31.2, productId: '1' });
const split = compactPriceGuide({ savedAt: NOW, priceGuide: { createdAt: '2026-12-22T02:46:53+0100', priceGuides: [{ idProduct: 7, low: 28.5, trend: 40 }, { idProduct: 8, low: 33, trend: 15.34 }, { idProduct: 9, low: 2, trend: 3 }] }, productList: { createdAt: '2026-12-22T02:46:53+0100', products: [{ idProduct: 7, name: 'Kitten', idExpansion: 10, idMetacard: 700 }, { idProduct: 8, name: 'Kitten', idExpansion: 11, idMetacard: 700 }] } });
assert.deepEqual(guidePrices(split, { metacardId: '700' }), { low: 28.5, trend: 40, productId: '7' }, 'both figures are of one printing');
assert.deepEqual(guidePrices(guide, { productId: '2' }, true), { low: 90, trend: 99, productId: '2' });
assert.deepEqual(guidePrices(null, { productId: '2' }), { low: null, trend: null, productId: '2' });
const seenSets = { lists: [{ capture: { data: { wants: [{ idProduct: 3, expansion: 'Known Set' }] } } }] };
assert.deepEqual(printingOptions(guide, '500', false, seenSets), [['2', 'Ice Age · usually €45.00'], ['1', 'Fourth Edition · usually €31.20']], 'sets are named, newest first');
const newSet = compactPriceGuide({ savedAt: NOW, priceGuide: { createdAt: '2026-12-22T02:46:53+0100', priceGuides: [] }, productList: { createdAt: '2026-12-22T02:46:53+0100', products: [{ idProduct: 3, name: 'New Card', idExpansion: 999999, idMetacard: 600 }, { idProduct: 4, name: 'New Card', idExpansion: 999998, idMetacard: 600 }] } });
assert.deepEqual(printingOptions(newSet, '600', false, seenSets), [['3', 'Known Set · usually Unknown'], ['4', 'Set unknown · usually Unknown']], 'a set newer than the list takes the name a read page gave it');

assert.deepEqual({ ...WATCH_FORM_DEFAULTS }, { query: '', metacardId: '', name: '', printing: 'any', productId: '', condition: 'EX', language: 'English', finish: 'nonfoil', price: '' });
const filled = { ...WATCH_FORM_DEFAULTS, metacardId: '500', name: 'Cavern of Souls', price: '28,00' };
assert.throws(() => watchFromForm(WATCH_FORM_DEFAULTS), /Choose a card/);
assert.throws(() => watchFromForm({ ...filled, price: '0' }), /above €0/);
assert.throws(() => watchFromForm({ ...filled, printing: 'one' }), /Choose a printing/);
const now0 = formPrices(guide, filled);
assert.deepEqual([now0.low, now0.trend, formPrices(guide, WATCH_FORM_DEFAULTS)], [29.5, 31.2, null]);
assert.equal(formHint(now0, '28,00'), '5% below the cheapest copy now. KAIKATA tells you when it gets there.');
assert.match(formHint(now0, '29.50'), /^That is already possible: the cheapest copy costs €29\.50\. It may be in a condition or language you don’t accept\.$/);
assert.match(formHint(now0, ''), /without shipping\.$/);
assert.equal(formHint({ low: null, trend: 3 }, '2'), '', 'no claim without a lowest offer');
assert.equal(formHint(now0, '100', 4), '', 'a total with shipping is not compared with one card');
assert.deepEqual([formState(WATCH_FORM_DEFAULTS), formState({ ...filled, price: '' })], [{ disabled: true, note: 'First choose a card' }, { disabled: true, note: 'Then type your price' }]);
assert.deepEqual([formState(filled).disabled, formState(filled, { enabled: true }).note], [false, 'It shows up here and as a Chrome notification.']);

const memory = {};
const storage = { async get(keys) { return Object.fromEntries([].concat(keys).filter(key => key in memory).map(key => [key, structuredClone(memory[key])])); }, async set(values) { Object.assign(memory, structuredClone(values)); } };
const store = createWatchlistStore({ storage, now: () => NOW });
const any = await store.add(watchFromForm(filled));
assert.deepEqual([any.added, any.entry.printing, any.entry.targetCents], [true, { metacardId: '500', name: 'Cavern of Souls' }, 2800], 'saved without a product ID');
const one = (await store.add(watchFromForm({ ...filled, printing: 'one', productId: '1', price: '30' }))).entry;
const paused = (await store.add(watchFromForm({ ...filled, printing: 'one', productId: '2' }))).entry;
await store.setPaused(paused.id, true);
const saved = await store.load();
const alerts = { enabled: false, crossings: { [JSON.stringify([one.id, 'offer', 'a1'])]: { ruleId: one.id, unitCents: 2950, below: true, observedAt: NOW - 1000 } }, history: [{ ruleId: one.id, kind: 'offer', seller: 'Seller06', unitCents: 2950, targetCents: 3000, observedAt: NOW - 1000 }] };
const watch = watchlistModel({ guide, entries: saved, alerts, now: NOW });
assert.deepEqual(watch.watches.map(item => item.state), ['hit', 'watching', 'paused']);
assert.deepEqual([watch.watches[0].low, watch.watches[0].trend, watch.watches[0].seen], ['€29.50', '€31.20', true]);
assert.match(watch.watches[0].hit, /Seller06.*€29\.50/);
assert.deepEqual([watch.watches[1].condition, watch.watches[1].sub], ['EX', 'Excellent or better, English, any printing, not foil']);
assert.deepEqual([watch.guide.text, watch.guide.stale, watch.primary.label, watch.title], ['Prices are from yesterday', false, 'Watch a card', 'Watchlist']);
assert.deepEqual(watch.watches.map(item => [item.status, item.limit, item.bar, item.tone]), [
  ['Seen at a seller, €0.50 below your price', 'your price €30.00', 65, 'good'], ['€1.50 above your price', 'your price €28.00', 70, ''], ['Paused', 'your price €28.00', 94, '']]);
// The lowest offer of the guide is a price hit too. The row says what the guide does not know.
const unseen = watchlistModel({ guide, entries: [{ ...saved[0], targetCents: 3300 }], now: NOW }).watches[0];
assert.deepEqual([unseen.state, unseen.status, unseen.tone, unseen.shown], ['hit', '€3.50 below your price', 'good', '€29.50']);
assert.deepEqual([unseen.seen, unseen.hit], [false, '']);
// An offer that was read counts for 24 hours, a guide day for 36.
const later = hours => { const row = watchlistModel({ guide, entries: [saved[1]], alerts, now: NOW + hours * 3600000 }).watches[0]; return [row.state, row.status]; };
assert.deepEqual(later(0), ['hit', 'Seen at a seller, €0.50 below your price']);
assert.deepEqual(later(48), ['watching', 'Was €0.50 below your price'], 'old prices are no price hit');
assert.equal(watchlistModel({ guide, entries: [{ ...saved[1], targetCents: 2900 }], alerts, now: NOW }).watches[0].state, 'watching', 'your price was lowered since the offer was compared');
assert.equal(trendNote(28.5, 34.15), '', '17% apart is normal');
assert.match(trendNote(45.99, 15.34), /200% above the usual price.*out of date/);
assert.match(trendNote(10, 20), /50% below the usual price.*condition or another language/);
assert.equal(trendNote(null, 20) + trendNote(20, null), '');
assert.deepEqual([priceGap(28, 2800), priceGap(28.01, 2800), priceGap(14, 2800)], ['at your price', '€0.01 above your price', '€14.00 below your price']);
const bulk = watchlistModel({ guide, entries: [{ ...saved[0], targetBasis: 'delivered', quantity: 4 }], now: NOW }).watches[0];
assert.deepEqual([bulk.bar, bulk.status, bulk.limit], [null, 'Compared when KAIKATA reads a seller', 'your price €28.00 for 4 with shipping'], 'one card is not compared with a delivered total');
assert.equal(watchlistModel({ guide, entries: [{ ...saved[0], targetCents: 100 }], now: NOW }).watches[0].bar, 100, 'the bar stops at the end');
assert.equal(watchlistModel({ guide, now: NOW + 2 * 86400000 }).guide.stale, true, 'Old after 2 days');
assert.equal(watchlistModel({ formOpen: true, now: NOW }).primary.label, 'Watch this card');
assert.equal(watchlistModel({ now: NOW }).guide.loaded, false);
// The product list is only as new as the last download on a press.
assert.deepEqual((({ text, newNames }) => [text, newNames])(watchlistModel({ guide, now: NOW + 15 * 86400000 }).guide), ['Prices are from 16 days ago', true]);
assert.equal(watchlistModel({ guide: { ...guide, savedAt: NOW }, now: NOW }).guide.text, 'Prices are from yesterday', 'The day of the prices counts, not when they were written');
const historyLine = over => { const { text, tone, action } = priceHistoryLine({ state: 'ready', share: 0, firstDay: '2026-09-22', lastDay: '2026-12-20', missing: [], problem: '', daily: true, ...over }, true); return [text, tone, action]; };
const nothing = { firstDay: '', lastDay: '' };
assert.deepEqual(historyLine({ ...nothing, state: 'empty' }), ['No price history yet', '', 'Load']);
assert.equal(priceHistoryLine({ ...nothing, state: 'empty', missing: [], daily: true }, false).action, '', 'the card names come first');
assert.deepEqual(historyLine({ state: 'loading', share: 0.424 }), ['Loading price history, 42%', '', '']);
assert.match(historyLine({}).join('|'), /^Price history from 22 Sept? to 20 Dec\|good\|$/);
assert.deepEqual(historyLine({ missing: ['2026-12-21'] }), ['Price history up to 20 Dec. 21 Dec is missing.', 'warn', 'Try again']);
assert.deepEqual(historyLine({ state: 'failed', problem: 'offline', missing: ['2026-12-21', '2026-12-22', '2026-12-23'] }), ['Newer prices could not be loaded. 21 Dec to 23 Dec are missing.', 'warn', 'Try again']);
assert.deepEqual(historyLine({ ...nothing, state: 'failed', problem: 'damaged' }), ['The price history could not be loaded.', 'warn', 'Try again']);
assert.match(historyLine({ state: 'failed', problem: 'version' })[0], /KAIKATA needs an update/);
assert.match(historyLine({ ...nothing, state: 'failed', problem: 'storage' })[0], /Chrome could not save the price history/);

// ── DOM smoke run (no browser): every state draws, text stays text ──────────────────────────
const { Node } = fakeDocument();
const calls = [], run = (action, detail) => calls.push([action, detail]);
const byText = (root, tag, text) => root.querySelectorAll(tag).find(node => node.text === text);
const drawnText = (draw, model) => { const root = new Node('div'); draw(root, model, run); return root; };

let root = drawnText(drawCartStep, cartStepModel({ activePage: page('cart') }));
assert.match(root.text, /Buy your Magic cards for less.*1Cart.*2Plan.*3Apply.*only if you say yes.*Where are your cards now\?.*On a wants list.*Wizard ↗.*Already in your cart.*Open$/);
assert.match(drawnText(drawCartStep, cart).text, /Cardmarket page changed/);
root = drawnText(drawCartStep, cartStepModel({ activePage: page('other'), storageError: 'Could not restore saved captures.' }));
await byText(root, 'button', 'Try again').fire('click');
assert.equal(calls.pop()[0], 'retry', 'a storage failure is visible on the Cart step too');
root = drawnText(drawCartStep, { ...cartRead, sellers: [{ ...cartRead.sellers[0], name: '<img src=x>' }] });
assert.match(root.text, /<img src=x>/);
assert.ok(root.querySelectorAll('img').every(node => node.className === 'flag'), 'seller names are text; the only images are flags');
assert.equal(root.querySelector('details').open, false);
// The same screen with a wants list: questions up front, every card in the fold.
const screen = extra => cartStepModel({ parsed, offerGroups, desired, now: NOW, ...extra });
root = drawnText(drawCartStep, screen({ parsed: linked, captures: view() }));
assert.match(root.text, /€336\.53.*your cart now.*One more thing: your wants list.*only suggests copies you accept.*Your cart was filled from.*Open this wants list ↗.*Who your cart buys from.*10 sellers/);
assert.doesNotMatch(root.text, /pickup/i);
root = drawnText(drawCartStep, screen(applyWith({})));
assert.match(root.text, new RegExp(`${flagged[0].name}: which condition is still fine\\?.*Pick the worst condition you would accept.*Any is fine.*\\d+ cards to buy.*Set one to 0.*${listData.name}`));
assert.deepEqual(root.querySelectorAll('details').filter(node => node.open).length, 1, 'the first question is open, everything else waits closed');
await byText(root, 'button', 'Any is fine').fire('click');
assert.deepEqual(calls.pop(), ['accept', { key: flagged[0].key }]);
await byText(root, 'button', 'GDGood').fire('click');
assert.deepEqual(calls.pop(), ['condition', { key: flagged[0].key, code: 'GD' }]);
await byText(drawnText(drawCartStep, screen(applyWith({ [flagged[0].key]: [conditionChoice('GD')] }))), 'button', 'Change condition').fire('click');
assert.deepEqual(calls.pop(), ['condition', { key: flagged[0].key, code: null }]);
root = drawnText(drawCartStep, screen(applyWith({})));
const input = root.querySelector('input'); input.value = '4'; await input.fire('change');
assert.equal(calls.pop()[0], 'quantity');
const keptRow = { ...list.rows.find(row => row.editQty), key: 'kept-x', name: 'Only in the cart' };
const full = screen(applyWith({}));
assert.doesNotMatch(drawnText(drawCartStep, { ...full, lists: { ...full.lists, kept: [] } }).text, /but not on this list/);
assert.match(drawnText(drawCartStep, { ...full, lists: { ...full.lists, kept: [keptRow] } }).text, /In your cart, but not on this list[\s\S]*Only in the cart/);
root = drawnText(drawCartStep, screen({ ...applyWith({}), editable: false }));
// The camera only shows a picture, so a finished step keeps it.
assert.equal(root.querySelectorAll('input').length + root.querySelectorAll('button').filter(node => node.className !== 'cam').length, 0, 'a finished step only shows');
drawnText(drawCartStep, screen({ accepted: true })); drawnText(drawCartStep, screen(applyWith(overrides)));
root = drawnText(drawCartStep, screen({ captures: view({ saveError: 'Could not save.' }), storageError: 'Could not save.', editable: false }));
assert.equal(root.text.match(/Could not save\./g).length, 1, 'a failed save is said once');
assert.equal(byText(root, 'button', 'Try again'), undefined, 'no dead retry button in a read-only step');

const holder = new Node('main'), toasts = [];
let watchView = null;
const refresh = async () => watchView.update({ guide, entries: (await storage.get(WATCHLIST_KEY))[WATCHLIST_KEY].entries, alerts });
const priceCalls = [], priceListeners = [], prices = {
  now: { state: 'empty', share: 0, firstDay: '', lastDay: '', missing: [], problem: '', daily: true },
  status: () => prices.now, update: async options => { priceCalls.push(options); }, historyFor: async () => ({ days: [], cards: {} }), setDaily: async value => { priceCalls.push(value); }, onChange: listener => priceListeners.push(listener)
};
watchView = initPanelWatchlist({ host: { storage }, prices, view: holder, onHome() {}, toast: text => toasts.push(text), refresh });
await refresh();
assert.match(holder.text, /^Watchlist.*1 card reached your price.*Seen at a seller.*What do these prices mean.*You accept.*Pause.*Waiting for a better price.*above your price.*Paused.*Resume.*Prices are from.*Price history.*Load the names again/);
await byText(holder, 'button', 'Load').fire('click');
assert.deepEqual(priceCalls, [{ force: true }]);
assert.ok(!holder.querySelectorAll('input').some(node => ['panelPricesDaily', 'panelCardPictures'].includes(node.id)), 'the switches are in the Price Guide');
prices.now = { ...prices.now, state: 'loading', share: 0.5 };
priceListeners[0]();
assert.match(holder.text, /Loading, 50%/);
await byText(holder, 'button', 'Watch a card').fire('click');
const title = () => holder.querySelector('h2').text;
assert.deepEqual([title(), holder.querySelector('h2').tagName], ['Watch a card', 'H2']);
const form = holder.querySelector('form'), fields = form.querySelectorAll('input');
assert.doesNotMatch(form.text, /product id(?! needed)/i);
fields[0].value = 'soul cav'; await fields[0].fire('input');
await byText(form, 'button', 'Soul Cavern').fire('click');
assert.match(form.text, /Cheapest copy now€1\.00Usual price€2\.00/);
assert.ok(watch.watches.every(item => /^https:\/\/www\.cardmarket\.com\/en\/Magic\/Products\?idProduct=\d+&language=1&minCondition=3&isFoil=N$/.test(item.url)), 'the name leads to the offers, filtered');
assert.equal(holder.querySelectorAll('a').filter(node => node.className === 'w-link').length, 3);
await byText(holder, 'button', 'Watch this card').fire('click'); await form.submitted;
assert.match(form.text, /Enter a price above €0/, 'also when the closed button is passed by');
assert.equal(byText(holder, 'button', 'Watch this card').disabled, true);
fields.at(-1).value = '0.80'; await fields.at(-1).fire('input');
await byText(holder, 'button', 'Watch this card').fire('click'); await form.submitted;
assert.deepEqual([(await store.load()).at(-1).printing.metacardId, toasts.at(-1), holder.querySelector('form')], ['501', 'KAIKATA watches Soul Cavern for you', null]);
await byText(holder, 'button', 'Delete').fire('click');
assert.match(holder.text, /Stop watching this card\?/);
assert.equal((await store.load()).length, 4, 'delete asks first');

// Editing a saved watch: every setting opens filled in, only what the user changes is changed.
assert.deepEqual(formFromWatch(one, guide), { query: 'Cavern of Souls', metacardId: '500', name: 'Cavern of Souls', printing: 'one', productId: '1', condition: 'EX', language: 'English', finish: 'nonfoil', price: '30.00' });
const special = { ...one, quantity: 4, targetBasis: 'delivered', printing: { productId: '1', expansion: 'Known Set' }, filters: { condition: 'NM', sellerCountry: 'DE', reputationMin: 98 } };
const same = watchEdits(special, formFromWatch(special, guide));
assert.deepEqual([same.printing, same.targetCents, same.filters], [special.printing, 3000, special.filters], 'settings without a field survive');
assert.equal('quantity' in same || 'targetBasis' in same || 'paused' in same, false);
assert.deepEqual(watchEdits(special, { ...formFromWatch(special, guide), printing: 'any' }).printing, { metacardId: '500', name: 'Cavern of Souls' });
assert.throws(() => watchEdits(special, { ...formFromWatch(special), printing: 'any' }), /Choose a printing/, 'no guess without the daily prices');

await byText(holder, 'button', 'Keep it').fire('click');
const watchBox = id => holder.querySelectorAll('details').find(node => node.dataset.panelWatch === id);
const saveForm = async () => { const open = holder.querySelector('form'); await byText(holder, 'button', 'Save changes').fire('click'); await open.submitted; return open; };
await byText(watchBox(one.id), 'button', 'Edit').fire('click');
let edit = holder.querySelector('form');
assert.match(edit.text, /Cavern of Souls/);
assert.equal(title(), 'Change this watch');
const priceInput = edit.querySelectorAll('input').at(-1);
assert.equal(byText(edit, 'button', 'Change'), undefined, 'the card stays');
priceInput.value = '25'; await priceInput.fire('input');
await saveForm();
const edited = (await store.load()).find(entry => entry.id === one.id);
assert.deepEqual([edited.targetCents, edited.printing, edited.createdAt, toasts.at(-1), holder.querySelector('form')], [2500, one.printing, one.createdAt, 'Changes saved', null]);
assert.equal((await store.load()).length, 4, 'an edit adds no watch');
await byText(watchBox(one.id), 'button', 'Edit').fire('click');
await byText(holder.querySelector('form'), 'button', 'Any printing').fire('click');
edit = await saveForm();
assert.match(edit.text, /already watch this card/, 'two watches cannot become the same');
await byText(holder, 'button', 'Back').fire('click');
assert.ok(byText(holder, 'button', 'Watch a card'));
assert.equal(title(), 'Watchlist');

// ── building blocks of the three-step design ───────────────────────────────────────────────
for (const country of Object.keys(shipping).filter(key => !key.startsWith('_'))) {
  const node = flag(country);
  assert.equal(node.alt, country);
  assert.ok(fs.existsSync(new URL(`../extension/app/${node.src}`.replace('/app/../', '/'), import.meta.url)), `${country}: ${node.src} is bundled`);
}
assert.equal(Object.keys(FLAG_CODES).length, fs.readdirSync(new URL('../extension/app-assets/flags', import.meta.url)).length, 'no unused flag');
for (const unknown of ['', null, 'Atlantis', 'Unknown country', 'constructor']) {
  const node = flag(unknown);
  assert.deepEqual([node.tagName, node.className, node.attributes['aria-label']], ['SPAN', 'flag flag-unknown', 'Country unknown'], 'never a guess');
}
assert.deepEqual(['nm', 'M', 'PO', 'XX', ''].map(code => [conditionPill(code).text, conditionPill(code).title]),
  [['NM', 'Near Mint'], ['MT', 'Mint'], ['PO', 'Poor'], ['?', 'Condition unknown'], ['?', 'Condition unknown']]);
for (const name of Object.keys(ICONS)) assert.deepEqual([svgIcon(name).children.length > 0, svgIcon(name).attributes['aria-hidden']], [true, 'true'], name);
// Every icon a view asks for exists: an unknown name would silently draw nothing.
for (const file of fs.readdirSync(new URL('../src/', import.meta.url)).filter(name => name.startsWith('panel-'))) {
  for (const [, name] of read(`../src/${file}`).matchAll(/(?:\bicon|svgIcon|badge\('[a-z]+',|glyph:) ?\(?'([a-z]+)'/g)) assert.ok(ICONS[name], `${file}: icon "${name}"`);
}
assert.equal(icon('').children.length, 0, 'a badge without an icon has an empty slot');
assert.equal(badge('success', 'check', 'Fresh').text + alertBox('info', '', 'Note').text, 'FreshNote', 'icons add no text');

const longName = 'A-seller-with-a-very-long-name-that-never-fits';
const seller = sellerRow({ key: 'one', name: longName, country: 'Germany', marks: [rowMark('new', 2), rowMark('partial')], shipping: '€1.15', total: '€42.32', body: [el('p', '', 'Offers')] });
assert.deepEqual([seller.tagName, seller.dataset.key, seller.open], ['DETAILS', 'one', false], 'mountView keeps it open or closed');
assert.deepEqual(seller.children[0].children.map(cell => cell.className), ['flag', 's-name', 's-marks', 's-ship', 's-total', 'more'], 'the same columns, in the same order');
assert.deepEqual([seller.children[0].children[1].title, seller.text], [longName, `${longName}2 new2 newPartly readshipping €1.15€42.32Offers`]);
const plain = sellerRow({ name: 'Shop', country: '' });
assert.deepEqual([plain.tagName, plain.children[0].children.length, plain.text], ['DIV', 5, 'Shop'], 'empty cells keep their place; no body, no chevron');
assert.deepEqual(['new', 'out', 'partial', 'saved'].map(kind => rowMark(kind, 1).title), ['1 new', '1 out', 'Partly read', '1 shipment fewer']);
assert.equal(keyNumber({ value: '€213.63', label: '€2.79 saved', side: 8, sideLabel: ['shipments, ', el('b', '', '1 fewer')] }).text, '€213.63€2.79 saved8shipments, 1 fewer');
assert.equal(keyNumber({ value: '3', label: 'changes left' }).children.length, 2, 'without a second figure');
const folded = fold('list', { glyph: 'list', label: 'Mono Black', note: '9 of 11 cards ready' }, [el('p', '', 'Rows')]);
assert.deepEqual([folded.open, folded.dataset.key, folded.text], [false, 'list', 'Mono Black9 of 11 cards readyRows']);

// ── contrast ≥ 4.5:1 for every text/background pair of the three views, light and dark ──────
const css = read('../styles.css');
const tokensOf = pattern => Object.fromEntries([...css.matchAll(pattern)].flatMap(rule => [...rule[1].matchAll(/(--[\w-]+):\s*([^;]+);?/g)].map(([, name, value]) => [name, value.trim()])));
const light = tokensOf(/\nbody\.surface-panel\{([^}]*)\}/g), dark = { ...light, ...tokensOf(/\nbody\.surface-panel\[data-mode=dark\]\{([^}]*)\}/g) };
function rgb(value, tokens) {
  const mix = value.match(/^color-mix\(in srgb,\s*(.+?) (\d+)%,\s*(.+)\)$/);
  if (mix) { const a = rgb(mix[1], tokens), b = rgb(mix[3], tokens), share = mix[2] / 100; return a.map((part, i) => part * share + b[i] * (1 - share)); }
  if (value.startsWith('var(')) return rgb(tokens[value.slice(4, -1)], tokens);
  assert.match(value, /^#[0-9a-f]{6}$/i, value);
  return [1, 3, 5].map(at => Number.parseInt(value.slice(at, at + 2), 16));
}
const luminance = color => color.map(part => part / 255).map(c => c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4).reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i], 0);
const contrast = (text, back, tokens) => { const [a, b] = [luminance(rgb(text, tokens)), luminance(rgb(back, tokens))].sort((x, y) => y - x); return (a + 0.05) / (b + 0.05); };
const v = name => `var(--${name})`, toned = name => `color-mix(in srgb,var(--${name}) 85%,var(--foreground))`;
const pairs = [
  ...['background', 'card', 'muted', 'accent', 'success-soft', 'warning-soft', 'info-soft', 'destructive-soft'].map(back => [v('foreground'), v(back)]), // text, chips, neutral badges, alerts, buttons
  [v('muted-foreground'), v('card')], [v('muted-foreground'), v('background')], // hints, meta, notes, placeholders
  [v('primary-foreground'), v('primary')], [v('primary-foreground'), v('destructive')],
  [v('success'), v('card')], [toned('success'), v('card')],
  ...['success', 'warning', 'info', 'destructive'].map(tone => [toned(tone), v(`${tone}-soft`)]), // badges, unknown chips, alert glyphs
  [v('primary-hover'), v('brand-soft')], [v('primary-hover'), v('card')], // ADD, Resume
  [v('popover-foreground'), v('popover')],
  [v('muted-foreground'), v('muted')], [v('info'), v('background')], // opened rows, the focus ring
  [toned('success'), v('muted')], [toned('destructive'), v('muted')], [toned('warning'), v('muted')], // marks on an opened row
  ...Object.keys(CONDITION_NAMES).map(code => [css.match(/\.cond\{[^}]*;color:(#\w{6})/)[1], css.match(new RegExp(`\\.cond-${code.toLowerCase()}\\{background:(#\\w{6})`))[1]])
];
for (const [mode, tokens] of [['light', light], ['dark', dark]]) {
  for (const [text, back] of pairs) {
    const ratio = contrast(text, back, tokens);
    assert.ok(ratio >= 4.5, `${mode}: ${text} on ${back} is ${ratio.toFixed(2)}:1`);
  }
}
// What shows that something is a field, how far a run is, or what is chosen needs 3:1 (WCAG 1.4.11).
const shapes = [[v('field'), v('card')], [v('field'), v('background')], [v('primary'), v('card')], [v('primary'), v('border')], [v('success'), v('border')], [v('ring'), v('card')], [v('ring'), v('background')], [v('ring'), v('muted')]];
for (const [mode, tokens] of [['light', light], ['dark', dark]]) for (const [shape, back] of shapes) {
  const ratio = contrast(shape, back, tokens);
  assert.ok(ratio >= 3, `${mode}: ${shape} on ${back} is ${ratio.toFixed(2)}:1`);
}
assert.match(css, /surface-panel \.p-input\{[^}]*border:1px solid var\(--field\)/);
// The tokens are the approved prototype's.
const prototype = read('../prototypes/three-step-panel.html');
const theirs = pattern => Object.fromEntries([...prototype.match(pattern)[1].matchAll(/--([\w-]+):(?:var\(--setpri,)?(#\w+)/g)].map(([, name, value]) => [name, value.toUpperCase().replace(/^#(\w)(\w)(\w)$/, '#$1$1$2$2$3$3')]));
for (const [mode, tokens, pattern] of [['light', light, /\n\.panel,\.doc\{(--bg:[^}]*)\}/], ['dark', dark, /\[data-panel=dark\] :is\(\.panel,\.doc\)\{([^}]*)\}/]]) {
  const approved = theirs(pattern);
  for (const [name, own] of Object.entries({ bg: 'background', card: 'card', fg: 'foreground', muted: 'muted', mfg: 'muted-foreground', line: 'border', input: 'input', pri: 'primary', 'pri-fg': 'primary-foreground', ok: 'success', warn: 'warning', bad: 'destructive', info: 'info', pop: 'popover', 'pop-fg': 'popover-foreground' })) {
    assert.equal(tokens[`--${own}`].toUpperCase(), approved[name], `${mode} --${own}`);
  }
}
console.log(`✓ panel-step-views: cart, lists, watchlist models and DOM; ${pairs.length} colour pairs ≥ 4.5:1 in both modes`);
