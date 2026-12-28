#!/usr/bin/env node
// Browser check of "Check in Germany" on fixtures only (CI; no live Cardmarket): a price hit → one press → the
// card's page, and the German page where the first shows no German copy → the delivered prices in the row and on Home.
// node scripts/package-extension.mjs --no-zip && node scripts/watch-check-e2e.cjs
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createShots } = require('./panel-e2e-tools.cjs');
const ROOT = path.resolve(__dirname, '..'), EXT = path.join(ROOT, 'dist/kaikata-extension');
const LIST = 'https://www.cardmarket.com/en/Magic/Wants/90000001';
const page = name => fs.readFileSync(path.join(ROOT, 'tests/fixtures', name), 'utf8');
const wantsHtml = page('pages-2026-12/wants-list.html'), cavern = page('pages-2026-12-25/card-cavern-of-souls.html');
const shots = createShots((name, ok, detail) => { console.log(`${ok ? '✓' : '✗'} ${name}${ok ? '' : ` — ${detail}`}`); if (!ok) process.exitCode = 1; });

// The real page, saying it used the filter of its address. All countries: the French sellers are Spanish, the cheapest for 38 €.
function cardPage(url, { name, germans = true }) {
  const list = key => (url.searchParams.get(key) || '').split(',').filter(Boolean).map(Number), countries = list('sellerCountry');
  let html = cavern.replace(/(name="filterSettings"[^>]*value=")[^"]*(")/, (_, before, after) => `${before}${JSON.stringify({ idCountries: countries, idLanguage: list('language'), condition: ['MT', 'NM', 'EX', 'GD', 'LP', 'PL', 'PO'].slice(0, Number(url.searchParams.get('minCondition')) || 7) }).replaceAll('"', '&quot;')}${after}`).replaceAll('Cavern of Souls', name);
  if (countries.length) return html;
  html = html.replaceAll('Item location: France', 'Item location: Spain');
  if (!germans) html = html.replaceAll('Item location: Germany', 'Item location: Spain');
  return html.replaceAll('40,00 €', '38,00 €');
}

(async () => {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'kaikata-watch-e2e-'));
  const context = await chromium.launchPersistentContext(profile, {
    channel: 'chromium', headless: true, viewport: { width: 360, height: 900 },
    args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`, '--host-resolver-rules=MAP * ~NOTFOUND']
  });
  try {
    const errors = [], asked = [];
    context.on('page', one => one.on('pageerror', error => errors.push(error.message)));
    await context.route(/^https?:/, route => {
      const url = new URL(route.request().url()), html = body => route.fulfill({ contentType: 'text/html; charset=utf-8', body });
      if (url.href === LIST) return html(wantsHtml);
      if (!/\/Cards\//.test(url.pathname) || route.request().resourceType() !== 'fetch') return route.abort();
      asked.push({ at: Date.now(), url });
      return html(/Cavern/.test(url.pathname) ? cardPage(url, { name: 'Cavern of Souls' }) : cardPage(url, { name: 'Phyrexian Tower', germans: false }));
    });
    const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker'), extId = new URL(worker.url()).host;
    const cardmarket = await context.newPage();
    await cardmarket.goto(LIST);
    const active = await worker.evaluate(async url => (({ id }) => ({ id, url }))((await chrome.tabs.query({ url }))[0]), LIST);
    const { compactPriceGuide } = await import('../src/price-guide-loader.mjs');
    const now = new Date().toISOString(), cards = [[1, 'Cavern of Souls', 38, 45], [2, 'Phyrexian Tower', 38, 44]];
    const guide = compactPriceGuide({ savedAt: Date.now(), priceGuide: { createdAt: now, priceGuides: cards.map(([idProduct, , low, trend]) => ({ idProduct, low, trend })) },
      productList: { createdAt: now, products: cards.map(([idProduct, name]) => ({ idProduct, name, idExpansion: 990001, idMetacard: 500 + idProduct })) } });
    const entries = cards.map(([id, cardName], index) => ({ id: `w${id}`, cardName, printing: { metacardId: String(500 + id), name: cardName }, finish: 'nonfoil', quantity: 1, targetCents: [4000, 4300][index], targetBasis: 'unit',
      filters: { condition: 'EX', language: 'English' }, paused: false, createdAt: now, updatedAt: now }));
    const panel = await context.newPage();
    await panel.addInitScript(tab => {
      const query = chrome.tabs?.query.bind(chrome.tabs);
      if (query) chrome.tabs.query = options => (options.active ? Promise.resolve([tab]) : query(options));
    }, active);
    await panel.goto(`chrome-extension://${extId}/app/panel.html`);
    await panel.waitForSelector('#panelHeader[aria-busy=false]');
    await panel.evaluate(value => chrome.storage.local.set(value), { kaikataPriceGuideV1: guide, kaikataWatchlistV1: { schemaVersion: 1, entries } });
    await panel.reload();
    await panel.waitForSelector('#panelHeader[aria-busy=false]');
    await panel.getByRole('button', { name: /^Watchlist.*2 cards reached your price/ }).click();
    const view = panel.locator('#panelWatchlist'), words = async one => (await one.innerText()).replace(/\s+/g, ' ');
    await view.getByRole('button', { name: 'Check 2 cards' }).waitFor();
    assert.equal(asked.length, 0, 'nothing is read before the press');
    await shots(panel, 'watch-check-1-before');
    await view.getByRole('button', { name: 'Check 2 cards' }).click();
    await view.getByText('Card 1 of 2').waitFor();
    await shots(panel, 'watch-check-2-reading');
    await view.getByText('1 of 2 is still cheap with shipping').waitFor({ timeout: 60000 });
    assert.deepEqual(asked.map(({ url }) => `${url.pathname.split('/').at(-1)}${url.search}`), ['Cavern-of-Souls?language=1&minCondition=3', 'Phyrexian-Tower?language=1&minCondition=3', 'Phyrexian-Tower?sellerCountry=7&language=1&minCondition=3']);
    for (const [index, one] of asked.entries()) if (index) assert.ok(one.at - asked[index - 1].at >= 1900, `pause before request ${index + 1}`);
    const row = name => view.locator('[data-panel-watch]', { hasText: name });
    assert.match(await words(row('Cavern of Souls')), /€42\.00 €2\.00 above, €4\.37 shipping your price €40\.00/);
    assert.match(await words(row('Phyrexian Tower')), /€42\.00 €1\.00 below, €4\.37 shipping your price €43\.00/);
    assert.match(await words(view), /1 card is at your price.*checked with shipping.*Too dear with shipping/);
    await row('Cavern of Souls').locator('> summary').click({ position: { x: 200, y: 45 } });
    assert.match(await words(row('Cavern of Souls').locator('.w-costs')), /Germany.*€42\.00.*€4\.37 €46\.37 Spain.*€38\.00.*€16\.42 €54\.42/);
    await shots(panel, 'watch-check-3-after');
    assert.equal(await panel.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), true, 'fits 360 px');
    await panel.locator('#panelGoHome').click();
    await panel.getByRole('button', { name: /^Watchlist.*1 card reached your price$/ }).waitFor();
    console.log('✓ one press: 3 pages with pauses, delivered prices in the rows, one hit left on Home');
    await panel.getByRole('button', { name: /^Watchlist/ }).click();
    if (!(await view.locator('details[data-key=watch-checked]').evaluate(node => node.open))) await view.locator('details[data-key=watch-checked] > summary').click();
    await view.getByLabel('Compare with a copy from').selectOption('France');
    await view.getByRole('button', { name: /^Check/ }).waitFor();
    assert.equal(asked.length, 3, 'another country alone reads nothing');
    await panel.reload();
    await panel.waitForSelector('#panelHeader[aria-busy=false]');
    await panel.getByRole('button', { name: /^Watchlist/ }).click();
    assert.equal(await view.getByLabel('Compare with a copy from').inputValue(), 'France');
    console.log('✓ the country is kept, without a request');
    // The Price Guide: one press, one page of German offers, whatever the condition.
    await panel.locator('#panelGoHome').click();
    await panel.getByRole('button', { name: /^Price Guide/ }).click();
    const guideView = panel.locator('#panelGuide'), pay = guideView.locator('[data-section=pay]');
    await guideView.locator('[data-section=watched]').getByRole('button', { name: /^Cavern of Souls/ }).click(); // also on the wants list
    await pay.getByRole('button', { name: 'Find the lowest copy from Germany' }).waitFor();
    assert.equal(asked.length, 3, 'opening a card reads nothing on Cardmarket');
    await pay.getByRole('button', { name: 'Find the lowest copy from Germany' }).click();
    await pay.getByRole('button', { name: 'Read again' }).waitFor({ timeout: 20000 });
    assert.deepEqual(asked.slice(3).map(({ url }) => url.search), ['?sellerCountry=7']);
    assert.match(await words(pay), /Lowest copy from Germany €\d+\.\d\d .*delivered.*Read at/);
    await pay.scrollIntoViewIfNeeded();
    await shots(panel, 'watch-check-4-price-guide');
    assert.equal(await panel.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), true, 'the Price Guide fits 360 px');
    console.log('✓ Price Guide: one page for the lowest copy from Germany');
    // One language: the press on it reads one page, "All" stays as it was, and going back and forth reads nothing more.
    const hero = guideView.locator('.pg-hero'), language = guideView.locator('.pg-language'), usual = await words(hero);
    await language.getByRole('button', { name: /^English/ }).click();
    await language.getByRole('button', { name: 'Read again' }).waitFor({ timeout: 20000 });
    assert.deepEqual(asked.slice(4).map(({ url }) => url.search), ['?language=1']);
    assert.match(await words(hero), /€38\.00 Lowest English copy All languages: usually €45\.00, offers from €38\.00/);
    assert.match(await words(language), /All from €38\.00 English from €38\.00 German not read.*Lowest English copy €38\.00 .*Spain.*delivered/);
    await language.scrollIntoViewIfNeeded();
    await shots(panel, 'language-1-english');
    assert.equal(await panel.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), true, 'one language fits 360 px');
    await language.getByRole('button', { name: /^All/ }).click();
    assert.equal(await words(hero), usual, 'the general view is back');
    await shots(panel, 'language-2-all');
    await language.getByRole('button', { name: /^English/ }).click();
    assert.equal(asked.length, 5, 'read once, no second request');
    await language.getByRole('button', { name: /^All/ }).click();
    console.log('✓ Price Guide: one language on a press, all languages as before');
    // A Watchlist row: the copies this watch accepts, whatever the price list says. English or German in one watch.
    await panel.evaluate(value => chrome.storage.local.set(value), { kaikataWatchPagesV1: {}, kaikataWatchlistV1: { schemaVersion: 1, entries: [{ ...entries[0], targetCents: 1000, filters: { condition: 'EX', languages: ['English', 'German'] } }] } });
    await panel.reload();
    await panel.waitForSelector('#panelHeader[aria-busy=false]');
    await panel.getByRole('button', { name: /^Watchlist/ }).click();
    await row('Cavern of Souls').locator('> summary').click({ position: { x: 200, y: 45 } });
    const copies = row('Cavern of Souls').locator('.w-copies');
    assert.match(await words(copies), /Reads one page of offers on Cardmarket: .*English or German/);
    await copies.getByRole('button', { name: 'Find the lowest copy you accept' }).click();
    await copies.getByRole('button', { name: 'Read again' }).waitFor({ timeout: 20000 });
    assert.deepEqual(asked.slice(5).map(({ url }) => url.search), ['?language=1,3&minCondition=3']);
    assert.match(await words(copies), /Lowest copy you accept €38\.00/);
    await copies.scrollIntoViewIfNeeded();
    await shots(panel, 'language-3-watchlist');
    await row('Cavern of Souls').getByRole('button', { name: 'Edit' }).click();
    assert.equal(await view.getByLabel('Language', { exact: true }).inputValue(), 'English,German');
    await shots(panel, 'language-4-form');
    assert.equal(await panel.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), true, 'the Watchlist fits 360 px');
    console.log('✓ Watchlist: English or German together, one press for one card');
    assert.deepEqual(errors, []);
    console.log('✓ no page errors');
  } finally {
    await context.close();
    fs.rmSync(profile, { recursive: true, force: true });
  }
})().catch(error => { console.error('✗', error); process.exitCode = 1; });
