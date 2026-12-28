// The lowest copy from Germany in the Price Guide: what one page proves, the words, and the one press.
import assert from 'node:assert/strict';
import '../extension/cartforge-wants-parser.js';
import '../extension/cartforge-card-parser.js';
import '../extension/cartforge-stock-capture.js';
import '../extension/cartforge-card-sync.js';
import fs from 'node:fs';
import { fakeDocument } from './helpers/fake-dom.mjs';
import { germanOffer, germanTarget } from '../src/german-offer.mjs?v=20270101c1';
import { germanModel, germanNodes } from '../src/panel-german-offer.mjs?v=20270101c1';
import { createOfferCheck } from '../src/panel-offer-check.mjs?v=20270101c1';
import { WATCH_PAGES_KEY } from '../src/watch-check.mjs?v=20270101c1';

fakeDocument();
const now = Date.now(), records = [{ country: 'Germany', method: 'Letter', price: 1.25, tracked: false }, { country: 'Germany', method: 'Registered', price: 3.95, tracked: true }];
const any = { cardName: 'Invented Cavern', printing: { productId: '' }, finish: 'nonfoil', filters: {} };
const offer = (price, changes = {}) => ({ idArticle: String(Math.round(price * 100)), productId: '1', idExpansion: '990001', sellerName: 'Seller-A', sellerCountry: 'Germany', condition: 'Excellent', language: 'German', foil: false, extras: [], price, available: 1, ...changes });
const { key } = germanTarget(any);
const read = (offers, changes = {}, entry = any) => germanOffer(entry, { records, now, readings: { a: { key: germanTarget(entry).key, capturedAt: new Date(now - 1000).toISOString(), countries: ['Germany'], filterApplied: true, unfiltered: false, unread: 0, shown: 50, more: true, lastPrice: 90, offers, ...changes } } });

// The address: Germany, and nothing else unless the card on screen asks for it.
assert.match(germanTarget(any).url, /Cards\/Invented-Cavern\?sellerCountry=7$/);
assert.match(germanTarget({ ...any, printing: { productId: '12' }, finish: 'foil' }).url, /Products\?idProduct=12&sellerCountry=7&isFoil=Y$/);

const lowest = read([offer(14, { condition: 'Near Mint' }), offer(12), offer(9, { extras: ['Signed'] }), offer(8, { foil: true }), offer(7, { sellerCountry: 'France' })]);
assert.deepEqual([lowest.proven, lowest.offer.price, lowest.offer.total, lowest.better.price], [true, 12, 13.25, 14]);
assert.equal(read([offer(12, { condition: 'Mint' })]).better, null, 'one line when the lowest is Near Mint or better');
assert.equal(read([offer(12)], {}, { ...any, printing: { productId: '2' } }).offer, null, 'another printing is not the one on screen');
// The proof. The page of another country filter proves nothing, a page without any filter does.
assert.deepEqual([read([offer(12)], { filterApplied: false }).why, read([offer(12)], { filterApplied: false, unfiltered: true }).why, read([offer(12)], { unread: 1 }).why], ['filter', '', 'unread']);
assert.deepEqual([read([]).why, read([], { more: false }).proven], ['more', true]);
assert.equal(read([offer(12)], { capturedAt: new Date(now - 25 * 3600e3).toISOString() }), null, 'after a day it is read again');

const words = (result, run = null) => germanNodes(germanModel(any, result, run), () => {}).text;
assert.match(words(null), /one page of offers.*Find the lowest copy from Germany/);
assert.match(words(lowest), /Lowest copy from Germany€12\.00Excellent, German, from Seller-A€13\.25 delivered.*In Near Mint or better€14\.00.*estimate.*Read again/);
assert.match(words(read([offer(12)], { filterApplied: false })), /Lowest copy from Germany seen€12\.00.*did not use the filter KAIKATA asked for, so a cheaper copy can be missing/);
assert.match(words(read([], { more: false })), /No German seller offers this card right now/);
assert.match(words(read([])), /None of the 50 cheapest offers read.*more offers than the page shows/);

// With a language chosen the words say both: the language of the card and the country of the seller.
assert.match(germanNodes(germanModel({ ...any, filters: { language: 'English' } }, null, null), () => {}).text, /Find the lowest English copy from Germany/);

// What the reader stores, from a saved page: with the filter, without any, and with another one.
const html = fs.readFileSync(new URL('./fixtures/pages-2026-12-25/card-cavern-of-souls.html', import.meta.url), 'utf8');
const saying = filter => html.replace(/(name="filterSettings"[^>]*value=")[^"]*(")/, (_, a, b) => `${a}${JSON.stringify(filter).replaceAll('"', '&quot;')}${b}`);
const cavern = { ...any, cardName: 'Cavern of Souls' };
for (const [filter, applied, unfiltered] of [[{ idCountries: [7] }, true, false], [{}, false, true], [{ condition: ['MT', 'NM', 'EX', 'GD', 'LP', 'PL', 'PO'], idCountries: [7] }, true, false], [{ condition: ['MT', 'NM'], idCountries: [7] }, false, false], [{ idCountries: [12] }, false, false]]) {
  const stored = {};
  const result = await globalThis.CartforgeCardSync.run({ parser: globalThis.CartforgeCardParser, isReadableOffer: globalThis.CartforgeStockCapture.isReadableOffer, targets: [germanTarget(cavern)], maxPages: 1,
    fetchPage: async url => ({ status: 200, url, text: async () => saying(filter) }), sleep: async () => {}, storage: { get: async () => stored, set: async values => Object.assign(stored, values) } });
  const [page] = Object.values(stored[WATCH_PAGES_KEY]);
  assert.deepEqual([result.pagesFetched, page.filterApplied, page.unfiltered, page.unread], [1, applied, unfiltered, 0]);
  const found = germanOffer(cavern, { readings: stored[WATCH_PAGES_KEY], records });
  assert.equal(found.proven, applied || unfiltered);
  assert.ok(found.offer.price > 0);
}

// The page of a single printing (saved 26 Dec 2026): no hidden field, and the rows do not name the product.
{
  const stored = {}, page = fs.readFileSync(new URL('./fixtures/pages-2026-12-25/card-hardened-scales.html', import.meta.url), 'utf8');
  const idProduct = page.match(/name="idProduct"[^>]*value="(\d+)"|value="(\d+)"[^>]*name="idProduct"/).slice(1).find(Boolean);
  const scales = { ...any, cardName: 'Hardened Scales', printing: { productId: idProduct } };
  const all = page.replace(/(<select[^>]*name="minCondition"[\s\S]*?<\/select>)/g, block => block.replace(/ selected(="[^"]*")?/g, '').replace(/(<option[^>]*value="7")/, '$1 selected'))
    .replace(/<input[^>]*name="language\[[^>]*>/g, box => box.replace(/ checked(="[^"]*")?/, ''));
  for (const [html, proven] of [[page, false], [all, true]]) {
    await globalThis.CartforgeCardSync.run({ parser: globalThis.CartforgeCardParser, isReadableOffer: globalThis.CartforgeStockCapture.isReadableOffer, targets: [germanTarget(scales)], maxPages: 1,
      fetchPage: async url => ({ status: 200, url, text: async () => html }), sleep: async () => {}, storage: { get: async () => stored, set: async values => Object.assign(stored, values) } });
    const found = germanOffer(scales, { readings: stored[WATCH_PAGES_KEY], records });
    assert.equal(found.proven, proven, 'a page limited to English and Excellent does not prove the lowest of all');
    assert.ok(found.offer.price > 0, 'the copies of this printing are found');
  }
}

// The press: one request at a time, an error is said, the stored page is read again.
const stored = {}, asked = [];
let answer = { ok: true, cards: [{ state: 'read' }] }, tab = { tabId: 4, url: 'https://www.cardmarket.com/en/Magic' };
const check = createOfferCheck({ redraw() {}, host: {
  storage: { get: async () => stored }, getActivePage: async () => tab, cancelSellerStockSync: async options => asked.push(options),
  runCardPages: async options => { asked.push(options); stored[WATCH_PAGES_KEY] = { [key]: { key } }; return answer; }
} });
const press = () => check.check((...known) => germanTarget(any, ...known), 'Offers read');
await Promise.all([press(), press()]);
assert.equal(asked.length, 1);
assert.deepEqual([asked[0].maxPages, asked[0].targets.length, /^guide-/.test(asked[0].runId)], [1, 1, true]);
assert.deepEqual([check.run().active, check.run().error, Object.keys(check.readings())], [false, '', [key]]);
answer = { ok: false, cards: [], stoppedReason: 'The page returned HTTP 403.', refused: { url: 'https://www.cardmarket.com/en/Magic/Cards/X' } };
await press();
assert.match(words(null, check.run()), /HTTP 403.*Open the page/);
assert.doesNotMatch(germanNodes(germanModel({ ...any, cardName: 'Other' }, null, check.run()), () => {}).text, /403/, 'an error stays with its card');
tab = { url: 'https://example.com' };
await press();
assert.match(check.run().error, /Open any Cardmarket tab/);
assert.equal(asked.length, 2, 'without a Cardmarket tab nothing is asked');
console.log('german-offer: all passed');
