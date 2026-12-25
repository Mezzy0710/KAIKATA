// KAIKATA reads Cardmarket in English only (docs/german-cardmarket-plan.md, step 1): a German address goes
// through every reading path, so a path added later cannot forget the rule.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { detectPageType, englishUrl } from '../src/page-type.mjs';
import { createExtensionHost } from '../src/host.mjs';
import { restoreCaptures } from '../src/page-captures.mjs';
import { cardmarketUrl } from '../src/panel-view.mjs';
import { createStore, PANEL_STATE_KEY } from '../src/store.mjs';

const dir = new URL('../extension/', import.meta.url);
const read = name => readFile(new URL(name, dir), 'utf8');
const GERMAN = 'This page is in German. KAIKATA can only read Cardmarket in English.';
const site = (lang, path) => `https://www.cardmarket.com/${lang}/Magic/${path}`;

// The rule itself: the address first, the page's own language as a second check.
const rule = {};
vm.runInNewContext(await read('cartforge-language.js'), rule);
const { refusal } = rule.CartforgeLanguage;
assert.equal(refusal(site('en', 'ShoppingCart'), 'en'), null);
assert.equal(refusal(site('en', 'ShoppingCart'), 'en-GB'), null);
assert.equal(refusal(site('en', 'ShoppingCart'), ''), null);
assert.equal(refusal(site('de', 'ShoppingCart'), 'de').error, GERMAN);
assert.equal(refusal(site('de', 'ShoppingCart'), '').code, 'language');
assert.equal(refusal(site('en', 'ShoppingCart'), 'de').code, 'language');
assert.equal(refusal(site('pl', 'ShoppingCart'), '').error, 'This page is not in English. KAIKATA can only read Cardmarket in English.');

// Every content script group loads the rule before anything that reads.
const manifest = JSON.parse(await read('manifest.json'));
for (const entry of manifest.content_scripts) assert.equal(entry.js[0], 'cartforge-language.js', entry.js.join());

// Runs one manifest group on a page. Reading the page or storing anything fails the test.
async function run(script, url, { allowDom = false } = {}) {
  const entry = manifest.content_scripts.find(one => one.js.includes(script));
  const listeners = [], written = [], touched = [];
  const touch = name => () => { touched.push(name); return null; };
  const document = {
    documentElement: { lang: 'de', get outerHTML() { touched.push('outerHTML'); return ''; } },
    body: null, readyState: 'complete', getElementById: touch('getElementById'), querySelector: touch('querySelector'),
    querySelectorAll: () => { touched.push('querySelectorAll'); return []; }, createElement: touch('createElement'),
    addEventListener: touch('addEventListener')
  };
  const area = { get: (_keys, done) => { touched.push('storage.get'); done?.({}); return Promise.resolve({}); },
    set: value => { written.push(value); return Promise.resolve(); }, remove: () => Promise.resolve() };
  const context = vm.createContext({ URL, console, setTimeout, clearTimeout, document,
    location: { href: url, pathname: new URL(url).pathname }, fetch: () => assert.fail('no requests'),
    MutationObserver: class { observe() { touched.push('observe'); } disconnect() {} },
    chrome: { storage: { local: area, onChanged: { addListener() {} } }, runtime: { onMessage: { addListener: fn => listeners.push(fn) } } } });
  // As in Chrome: the group for every Magic page (the parsers) comes first, then the page's own.
  for (const name of new Set([...manifest.content_scripts[0].js, ...entry.js])) vm.runInContext(await read(name), context);
  const send = message => new Promise(resolve => {
    for (const listener of listeners) listener(message, {}, answer => resolve(JSON.parse(JSON.stringify(answer))));
    setTimeout(() => resolve(undefined), 50);
  });
  if (!allowDom) await new Promise(resolve => setTimeout(resolve, 10));
  return { send, written, touched };
}

const refused = { ok: false, code: 'language', error: GERMAN };
for (const [script, url, message] of [
  ['content-script.js', site('de', 'ShoppingCart'), { type: 'KAIKATA_READ_CART' }],
  ['content-script.js', site('de', 'ShoppingCart'), { type: 'KAIKATA_CHECK_CART', plan: { rows: [] } }],
  ['page-capture-content.js', site('de', 'Wants/90000001'), { type: 'KAIKATA_READ_PAGE', kind: 'wants-list' }],
  ['page-capture-content.js', site('de', 'Wants/ShoppingWizard/Results/1'), { type: 'KAIKATA_READ_PAGE', kind: 'wizard' }],
  ['stock-capture-content.js', site('de', 'Users/Seller01/Offers/Singles?idWantslist=1'), { type: 'KAIKATA_CAPTURE_WANTS_STOCK', mode: 'page' }]
]) {
  const page = await run(script, url);
  assert.deepEqual(await page.send(message), refused, `${script} ${message.type} ${message.kind || ''}`);
  assert.deepEqual(page.written, [], `${script} stores nothing`);
  assert.ok(!page.touched.includes('outerHTML'), `${script} reads nothing`);
}
{
  // The cart page starts nothing: no panel, no marks, no cart snapshot.
  const cart = await run('content-script.js', site('de', 'ShoppingCart'));
  assert.deepEqual([cart.touched, cart.written], [[], []]);
  // The wants and product pages get no Watch buttons, so no German card name is stored.
  for (const url of [site('de', 'Wants/90000001'), site('de', 'Products/Singles/Alpha/Blitzschlag')]) {
    const watch = await run('watchlist-content.js', url);
    assert.deepEqual([watch.touched, watch.written], [[], []], url);
  }
  // "Show" says so as well.
  const seller = await run('wants-page.js', site('de', 'Users/Seller01/Offers/Singles'), { allowDom: true });
  assert.deepEqual(await seller.send({ type: 'KAIKATA_FIND_OFFER', articleId: '1', sellerName: 'Seller01' }), refused);
}

// The panel's button: the same page, only the language changed, and only for a page in another language.
assert.equal(englishUrl(site('de', 'Wants/ShoppingWizard/Results/1?a=b#c')), site('en', 'Wants/ShoppingWizard/Results/1?a=b#c'));
assert.equal(englishUrl(site('en', 'ShoppingCart')), '');
assert.equal(englishUrl('https://example.com/de/Magic'), '');
assert.equal(detectPageType(site('de', 'ShoppingCart')).language, 'de');
{
  const updates = [];
  let url = site('de', 'ShoppingCart');
  const host = createExtensionHost({ chrome: { storage: { local: {}, onChanged: { addListener() {}, removeListener() {} } }, runtime: {},
    tabs: { query: async () => [{ id: 4, url }], update: async (id, change) => updates.push([id, change]) } } });
  assert.equal((await host.openInEnglish()).ok, true);
  url = site('en', 'ShoppingCart');
  assert.equal((await host.openInEnglish()).ok, false);
  assert.deepEqual(updates, [[4, { url: site('en', 'ShoppingCart') }]]);
}

// Links KAIKATA opens, "Show" among them, are the English pages; the game stays.
assert.equal(cardmarketUrl('Wants', site('de', 'ShoppingCart')), site('en', 'Wants'));
assert.equal(cardmarketUrl('Wants', 'https://www.cardmarket.com/de/Pokemon/ShoppingCart'), 'https://www.cardmarket.com/en/Pokemon/Wants');

// Stored before this rule from a German page: not used. English readings stay.
{
  const list = (id, lang) => ({ id, name: `List ${id}`, capture: { schemaVersion: 1, kind: 'wants-list', capturedAt: '2026-12-25T10:00:00.000Z',
    sourceUrl: site(lang, `Wants/${id}`), data: { id, warnings: [], lists: [], wants: [] } } });
  const wizard = lang => ({ schemaVersion: 1, kind: 'wizard', capturedAt: '2026-12-25T10:00:00.000Z',
    sourceUrl: site(lang, `Wants/ShoppingWizard/Results/${lang}`), data: { warnings: [], sellers: [] } });
  const state = restoreCaptures({ schemaVersion: 1, lists: { 1: list('1', 'de'), 2: list('2', 'en') }, wizard: wizard('de'), wizards: [wizard('de'), wizard('en')] });
  assert.equal(state.lists['1'].capture, null);
  assert.ok(state.lists['2'].capture);
  assert.equal(state.wizard, null);
  assert.deepEqual(state.wizards.map(one => one.sourceUrl), [wizard('en').sourceUrl]);
}
{
  const saved = url => ({ [PANEL_STATE_KEY]: { schemaVersion: 1, state: { cartText: 'cart', cardmarketCartUrl: url } } });
  const load = url => createStore({ storage: { get: async () => saved(url) } }).loadPanelState();
  assert.equal(await load(site('de', 'ShoppingCart')), null);
  assert.ok(await load(site('en', 'ShoppingCart')));
}
console.log('✓ english-only: every reading path refuses a German page, stores nothing, and the panel offers the English one');
