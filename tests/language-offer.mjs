// Prices by card language: what one page proves, the words of the Price Guide's switch and of a Watchlist row,
// and a watch that accepts English or German.
import assert from 'node:assert/strict';
import '../extension/cartforge-wants-parser.js';
import '../extension/cartforge-card-parser.js';
import '../extension/cartforge-stock-capture.js';
import '../extension/cartforge-card-sync.js';
import { fakeDocument } from './helpers/fake-dom.mjs';
import { languageOffer } from '../src/language-offer.mjs?v=20270101c1';
import { copyModel, languageModel, languageNodes } from '../src/panel-language-offer.mjs?v=20270101c1';
import { checkedHit, nextPage, targetFor, watchCheck } from '../src/watch-check.mjs?v=20270101c1';
import { acceptedLanguages, validateWatchEntry } from '../src/watchlist.mjs';
import { formFromWatch, watchEdits, watchFromForm, WATCH_FORM_DEFAULTS, watchlistModel } from '../src/panel-watchlist.mjs?v=20270101f1';
import { matchWatchOffers } from '../src/watchlist-offers.mjs';
import { compactPriceGuide } from '../src/price-guide-loader.mjs';

fakeDocument();
const now = Date.now(), ago = minutes => new Date(now - minutes * 60000).toISOString();
const records = [['Germany', 1.25], ['Spain', 6], ['Japan', 9]].map(([country, price]) => ({ country, method: 'Letter', price, tracked: false }));
const entryOf = (language = '') => ({ cardName: 'Invented Cavern', printing: { productId: '' }, finish: 'nonfoil', filters: language ? { language } : {} });
let article = 0;
const offer = (price, changes = {}) => ({ idArticle: String(++article), productId: '1', idExpansion: '990001', sellerName: 'Seller-A', sellerCountry: 'Germany', condition: 'Excellent', language: 'English', foil: false, extras: [], price, available: 1, ...changes });
const page = (entry, offers, changes = {}) => ({ [targetFor(entry, null).key]: { key: targetFor(entry, null).key, capturedAt: ago(1), countries: [], filterApplied: true, unfiltered: false, unread: 0, shown: 50, more: true, lastPrice: 90, offers, ...changes } });
const english = entryOf('English'), read = (offers, changes) => languageOffer(english, { records, now, readings: page(english, offers, changes) });

// The page: this language from every country. English and German are two readings, and neither is that of all languages.
assert.match(targetFor(english, null).url, /Cards\/Invented-Cavern\?language=1$/);
assert.match(targetFor(entryOf('German'), null).url, /\?language=3$/);
assert.equal(languageOffer(entryOf('German'), { records, now, readings: page(english, [offer(3)]) }), null, 'an English page says nothing about German copies');
assert.equal(languageOffer(entryOf(), { records, now, readings: page(english, [offer(3)]) }), null);
assert.equal(read([offer(3)], { capturedAt: ago(25 * 60) }), null, 'after a day it is read again');

const found = read([offer(14, { condition: 'Near Mint' }), offer(12), offer(10, { sellerCountry: 'Spain' }), offer(4, { extras: ['Signed'] }), offer(2, { foil: true })]);
assert.deepEqual([found.proven, found.offer.price, found.offer.total, found.better.price, found.sent.total], [true, 10, 16, 14, 13.25], 'the lowest price is not the least with shipping');
assert.deepEqual(found.range, { count: 3, low: 10, high: 14 });
assert.equal(read([offer(3), offer(4)]).range, null, 'two offers are no range');
// Unknown shipping must not hide the lowest offer, and import tax keeps one from being the cheapest delivered.
const far = read([offer(1, { sellerCountry: 'Atlantis' }), offer(2, { sellerCountry: 'Japan' }), offer(12)]);
assert.deepEqual([far.offer.price, far.offer.total, far.sent.price], [1, null, 12]);
for (const [changes, why] of [[{ filterApplied: false }, 'filter'], [{ filterApplied: false, unfiltered: true }, ''], [{ unread: 1 }, 'unread']]) assert.equal(read([offer(3)], changes).why, why);
assert.equal(read([]).why, 'more');

// The switch. A figure of one language only ever comes from an offer read, and "All" from the price list.
const guideModel = (language, offers = {}, run = null) => languageModel({ language, low: 7, entryOf, offers, run });
const words = model => languageNodes(model, () => {}).text;
assert.match(words(guideModel('')), /All from €7\.00English not readGerman not readA press on English or German reads one page/);
const one = guideModel('English', { English: found });
assert.deepEqual([one.big, one.caption], ['€10.00', 'Lowest English copy']);
assert.match(words(one), /English from €10\.00German not read.*Lowest English copy€10\.00Excellent, English, Spain€16\.00 delivered.*In Near Mint or better€14\.00.*Cheapest delivered, of the 50 read€12\.00.*The 3 cheapest cost €10\.00 to €14\.00/);
assert.equal(guideModel('German', { English: found }).big, 'Not read yet', 'the English price never stands for German');
const doubt = guideModel('English', { English: read([offer(3)], { filterApplied: false }) });
assert.equal(doubt.caption, 'Lowest English copy seen');
assert.match(words(doubt), /English seen €3\.00.*did not use the filter/);
assert.match(words(guideModel('English', { English: read([], { more: false }) })), /English none found.*Nobody offers an English copy right now/);
assert.match(words(guideModel('English', { English: far })), /shipping unknown/);
const { key } = targetFor(english, null);
assert.equal(guideModel('English', { English: found }, { key, active: true }).big, 'Reading…', 'no old figure while a new one is read');
assert.equal(guideModel('German', {}, { key, active: true }).copy.busy, true, 'one page at a time');
assert.match(words(guideModel('English', {}, { key, active: false, error: 'HTTP 403.' })), /HTTP 403/);
assert.doesNotMatch(words(guideModel('German', {}, { key, active: false, error: 'HTTP 403.' })), /403/);

// An offer whose language could not be read may be the cheapest one: the reader counts it.
{
  const stored = {}, row = (id, language) => ({ idArticle: id, sellerName: 'S', sellerCountry: 'Germany', price: 1, language, conditionCode: 'NM' });
  await globalThis.CartforgeCardSync.run({ parser: { parseCardPage: () => ({ meta: { cardName: 'Invented Cavern', filter: { countries: [], languages: [1], conditions: [] }, shown: 3, more: false, lastPrice: 1 }, offers: [row('1', 'English'), row('2', ''), row('3', 'German')] }) },
    isReadableOffer: () => true, targets: [targetFor(english, null)], maxPages: 1, fetchPage: async url => ({ status: 200, url, text: async () => '' }), sleep: async () => {}, storage: { get: async () => stored, set: async values => Object.assign(stored, values) } });
  const [saved] = Object.values(stored.kaikataWatchPagesV1);
  assert.deepEqual([saved.offers.map(({ idArticle }) => idArticle), saved.unread], [['1'], 1]);
}

// A watch for English or German. One language is stored as before.
const form = { ...WATCH_FORM_DEFAULTS, metacardId: '500', name: 'Invented Cavern', price: '8' };
assert.deepEqual([watchFromForm(form).filters, watchFromForm({ ...form, language: '' }).filters, watchFromForm({ ...form, language: 'English,German' }).filters],
  [{ condition: 'EX', language: 'English' }, { condition: 'EX' }, { condition: 'EX', languages: ['English', 'German'] }]);
const both = validateWatchEntry({ ...watchFromForm({ ...form, language: 'English,German' }), id: 'w1', paused: false, createdAt: ago(9), updatedAt: ago(9) });
assert.deepEqual([acceptedLanguages(both.filters), formFromWatch(both).language, watchEdits(both, { ...formFromWatch(both), language: 'German' }).filters], [['English', 'German'], 'English,German', { condition: 'EX', language: 'German' }]);
for (const filters of [{ languages: ['English'] }, { languages: ['English', 'English'] }, { languages: 'English' }, { language: 'English', languages: ['English', 'German'] }, { languages: ['English', ''] }, { languages: null }])
  assert.throws(() => validateWatchEntry({ ...both, filters }), { field: 'filters.languages' }, JSON.stringify(filters));
assert.match(targetFor(both, null).url, /language=1,3&minCondition=3$/);
const seen = language => matchWatchOffers({ ...both, printing: { productId: '1' } }, { capturedAt: ago(1), offers: [{ ...offer(5, { language }), conditionCode: 'NM' }] }, now).status;
assert.deepEqual(['English', 'German', 'Japanese', ''].map(seen), ['match', 'match', 'no-match', 'review']);

// Its row: the price list's figures stay, the copies it accepts stand apart.
const guideFrom = (minutes, low) => compactPriceGuide({ savedAt: now, priceGuide: { createdAt: ago(minutes), priceGuides: [{ idProduct: 1, low, trend: 12 }] }, productList: { createdAt: ago(minutes), products: [{ idProduct: 1, name: 'Invented Cavern', idExpansion: 990001, idMetacard: 500 }] } });
const rowOf = (guide, readings, changes = {}) => watchlistModel({ guide, entries: [both], readings, records, now, ...changes }).watches[0];
const pages = offers => Object.values(page(both, offers, { more: false }));
const row = rowOf(guideFrom(60, 9), pages([offer(9.5, { language: 'German' })]));
assert.match(row.sub, /English or German/);
assert.match(row.url, /language=1,3/);
assert.deepEqual([row.state, row.low, row.copies.rows[0].label, row.copies.rows[0].price, row.copies.good], ['watching', '€9.00', 'Lowest copy you accept', '€9.50', false]);
assert.match(rowOf(guideFrom(60, 9), pages([offer(7.5)])).copies.good, /at or below your price/);
assert.equal(copyModel(both, null, null, { what: 'copy you accept', reading: '', intro: 'x' }).button, 'Find the lowest copy you accept');

// A page read before the newest price list cannot end the hit of that list: the cheap offer may have come since.
const dear = pages([offer(11)]);
assert.equal(watchCheck(both, { readings: dear, records, now }).verdict, 'dear');
assert.equal(checkedHit(both, { guide: guideFrom(60, 6), readings: dear, records, now }).hit, null, 'read after the list: proven');
const newer = { guide: guideFrom(0.5, 6), readings: dear, records, now };
assert.ok(checkedHit(both, newer).hit);
assert.equal(nextPage(both, newer).key, targetFor(both, null).key, 'and the card can be checked again');
assert.equal(rowOf(newer.guide, dear).state, 'hit');
console.log('language-offer: all passed');
