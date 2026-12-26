#!/usr/bin/env node
// Browser check of "Look for cheaper copies" on fixtures only (CI; no live Cardmarket): Wizard result and wants
// list → plan → one press → the cards' pages with their filters, one after the other → the stock of the best
// new sellers → the cheaper plan → a page that ignores the filter and Cardmarket asking to slow down.
// node scripts/package-extension.mjs --no-zip && node scripts/card-pages-e2e.cjs
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createShots } = require('./panel-e2e-tools.cjs');
const ROOT = path.resolve(__dirname, '..');
const EXT = path.join(ROOT, 'dist/kaikata-extension');
const ORIGIN = 'https://www.cardmarket.com', LIST = `${ORIGIN}/en/Magic/Wants/90000001`, WIZARD = `${ORIGIN}/en/Magic/Wants/ShoppingWizard/Result`;
const page = name => fs.readFileSync(path.join(ROOT, 'tests/fixtures', name), 'utf8');
const wantsHtml = page('pages-2026-12/wants-list.html'), wizardHtml = page('pages-2026-12/wizard-results.html'), cavern = page('pages-2026-12-25/card-cavern-of-souls.html');
const shots = createShots((name, ok, detail) => { console.log(`${ok ? '✓' : '✗'} ${name}${ok ? '' : ` — ${detail}`}`); if (!ok) process.exitCode = 1; });

// The real page as the page of any card: its heading, its prices (42 € becomes `from`) and the filter it says it used.
function cardPage(url, { name, from, obeys = true, article }) {
  const asked = key => (url.searchParams.get(key) || '').split(',').filter(Boolean).map(Number);
  const filter = { idCountries: obeys ? asked('sellerCountry') : [], idLanguage: obeys ? asked('language') : [], condition: obeys ? ['MT', 'NM', 'EX', 'GD', 'LP', 'PL', 'PO'].slice(0, Number(url.searchParams.get('minCondition') || 0)) : [] };
  return cavern.replace(/(name="filterSettings"[^>]*value=")[^"]*(")/, (_, before, after) => `${before}${JSON.stringify(filter).replaceAll('"', '&quot;')}${after}`)
    .replaceAll('Cavern of Souls', name).replace(/Seller(\d\d)/g, 'Shop$1').replace(/(\d+),(\d\d) €/g, (_, whole, cents) => `${(Number(`${whole}.${cents}`) / 42 * from).toFixed(2).replace('.', ',')} €`)
    .replace(/articleRow(\d+)/g, (_, id) => `articleRow${article}${id.slice(1)}`);
}

(async () => {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'kaikata-cards-e2e-'));
  const context = await chromium.launchPersistentContext(profile, {
    channel: 'chromium', headless: true, viewport: { width: 420, height: 900 },
    args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`, '--host-resolver-rules=MAP * ~NOTFOUND']
  });
  try {
    const errors = [], asked = [], mode = { obeys: true, status: 200 };
    context.on('page', one => one.on('pageerror', error => errors.push(error.message)));
    await context.route(/^https?:/, route => {
      const url = new URL(route.request().url()), html = (body, status = 200) => route.fulfill({ status, contentType: 'text/html; charset=utf-8', headers: status === 403 ? { 'cf-mitigated': 'challenge' } : {}, body });
      if (url.href === LIST) return html(wantsHtml);
      if (url.href === WIZARD) return html(wizardHtml);
      if (!['fetch', 'xhr'].includes(route.request().resourceType())) return route.abort();
      asked.push({ at: Date.now(), path: url.pathname, url });
      const seller = url.pathname.match(/\/Users\/([^/]+)\/Offers\/Singles$/)?.[1];
      if (seller) return html(`<html><body><h1>${seller} Singles</h1><span>0 Hits</span><span>Page 1 of 1</span></body></html>`);
      if (/\/Cards\/Cavern-of-Souls$/.test(url.pathname)) return html(cardPage(url, { name: 'Cavern of Souls', from: 25, article: 3 }), mode.status);
      if (/\/Cards\/Nykthos/.test(url.pathname)) return html(cardPage(url, { name: 'Nykthos, Shrine to Nyx', from: 30, article: 4 }), mode.status);
      if (/\/Swamp-V\d$/.test(url.pathname)) return html(cardPage(url, { name: `Swamp <span>(V.${url.pathname.at(-1)})</span>`, from: 90, obeys: mode.obeys, article: 5 }), mode.status);
      return html('<html><body>Not found</body></html>', 404);
    });
    const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker'), extId = new URL(worker.url()).host;
    const stored = key => worker.evaluate(async name => (await chrome.storage.local.get(name))[name], key);
    const wants = await context.newPage(), wizard = await context.newPage();
    await wants.goto(LIST); await wizard.goto(WIZARD);
    const active = await worker.evaluate(async url => (({ id }) => ({ id, url }))((await chrome.tabs.query({ url }))[0]), WIZARD);
    const panel = await context.newPage();
    await panel.addInitScript(tab => {
      const query = chrome.tabs?.query.bind(chrome.tabs);
      if (query) chrome.tabs.query = options => (options.active ? Promise.resolve([tab]) : query(options));
    }, active);
    await panel.goto(`chrome-extension://${extId}/app/panel.html`);
    await panel.waitForSelector('#panelHeader[aria-busy=false]');
    await panel.getByRole('button', { name: /Cart Optimizer/ }).click();
    const primaryIs = label => panel.waitForFunction(text => { const node = document.querySelector('#panelPrimary'); return node.textContent === text && !node.disabled; }, label, { timeout: 60000 });
    const plan = panel.locator('#panelPlanView'), cards = plan.locator('.p-cards'), words = async one => (await one.innerText()).replace(/\s+/g, ' '), total = async () => Number((await words(plan.locator('.p-key'))).match(/€(\d+\.\d\d)/)[1]);
    await primaryIs('Read this Wizard result'); await panel.click('#panelPrimary');
    await primaryIs('Make a plan'); await panel.click('#panelPrimary');
    await primaryIs('Look for better offers');
    await panel.click('#panelPrimary'); // the sellers of the order first, as a user would
    await primaryIs('Use this plan');
    asked.length = 0;

    await cards.getByRole('button', { name: /^Check \d+ cards$/ }).waitFor();
    assert.equal(asked.length, 0, 'nothing is read before the press');
    const before = await total();
    assert.match(await words(cards), /Look for cheaper copies 5 cards could cost less from another seller\. Reads their pages, then the stock of the best new sellers: about .* min\./);
    await cards.locator('summary').first().click();
    assert.match(await words(cards), /Nykthos, Shrine to Nyx €57\.83 Card €35\.00, parcel €22\.83/);
    assert.match(await words(cards), /Swamp \(V\.1\) €3\.29 €3\.29, in a parcel that costs €\d+\.\d\d for 3 cards/);
    await shots(panel, 'cards-1-before');

    await cards.getByRole('button', { name: /^Check/ }).click();
    await cards.getByText('card 1 of 5').waitFor();
    await cards.getByText('card 2 of 5').waitFor({ timeout: 10000 });
    await shots(panel, 'cards-2-reading');
    await panel.waitForFunction(() => /saved with what was found/.test(document.querySelector('#panelPlanView .p-cards').textContent), null, { timeout: 120000 });
    await primaryIs('Use this plan');
    const pages = asked.filter(({ path: at }) => !/\/Users\//.test(at)), sellers = asked.filter(({ path: at }) => /\/Users\//.test(at));
    assert.equal(pages.length, 5);
    assert.match(pages[0].url.search, /^\?sellerCountry=7,[\d,]*&language=1&minCondition=3$/);
    assert.ok(sellers.length >= 1 && sellers.length <= 10, `${sellers.length} seller pages`);
    assert.ok(asked.indexOf(sellers[0]) >= 5, 'the sellers come after the cards');
    for (const [index, one] of asked.entries()) if (index) assert.ok(one.at - asked[index - 1].at >= 1900, `pause before request ${index + 1}: ${one.at - asked[index - 1].at} ms`);
    const after = await total(), text = await words(cards);
    assert.ok(after < before - 20, `${before} → ${after}`);
    assert.ok(text.includes(`€${(before - after).toFixed(2)} saved with what was found`), text);
    assert.match(text, /Cavern of Souls Now €2\d\.\d\d from Shop\d+/);
    assert.match(text, /Swamp \(V\.1\) Nothing cheaper in 50 offers/);
    await shots(panel, 'cards-3-after');
    const found = plan.locator('.s-row', { hasText: 'Cavern of Souls' }).first();
    await found.locator('summary').first().click();
    assert.match(await words(found), /Found on the card's page\. Read just now\. ([^.]*, )?[\d,]+ sales/);
    await shots(panel, 'cards-4-seller');
    assert.equal(Object.keys(await stored('kaikataCardPagesV1')).length, 5);
    console.log(`✓ one press: 5 card pages, ${sellers.length} sellers, ${before.toFixed(2)} → ${after.toFixed(2)} €`);

    // The panel is opened again: the plan and the pages are still there.
    await panel.waitForTimeout(600);
    await panel.reload();
    await panel.waitForSelector('#panelHeader[aria-busy=false]');
    await panel.getByRole('button', { name: /Cart Optimizer/ }).click();
    await primaryIs('Use this plan');
    assert.equal(await total(), after);
    console.log('✓ the same plan after a reload, without a request');

    // A day later the filter is ignored for versions, then Cardmarket asks to slow down.
    for (const change of [{ obeys: false, status: 200 }, { obeys: true, status: 429 }, { obeys: true, status: 403 }]) {
      Object.assign(mode, change); asked.length = 0;
      await worker.evaluate(async () => { await chrome.storage.local.remove('kaikataCardPagesV1'); });
      await panel.reload();
      await panel.waitForSelector('#panelHeader[aria-busy=false]');
      await panel.getByRole('button', { name: /Cart Optimizer/ }).click();
      await cards.getByRole('button', { name: /^Check/ }).click();
      await cards.locator('.alert').waitFor({ timeout: 120000 });
      const alert = await words(cards.locator('.alert').first());
      if (change.status === 429) {
        assert.match(alert, /Reading stopped early.*slow down/);
        assert.equal(asked.length, 1, 'no request after the first refusal');
      } else if (change.status === 403) {
        assert.match(alert, /Reading stopped early\. Cardmarket asked for a security check \(HTTP 403\)\. Open the page.*Open the page/);
        assert.match(await cards.locator('.alert a').getAttribute('href'), /^https:\/\/www\.cardmarket\.com\/en\/Magic\//);
        assert.doesNotMatch(await words(cards), /No cheaper plan|Not read/, 'nothing was read, so there is no result');
        await shots(panel, 'cards-6-refused');
        await cards.getByRole('button', { name: /^Check/ }).click();
        await cards.locator('.alert-danger').waitFor();
        assert.equal(asked.length, 1, 'pressed again at once: no second request');
      } else {
        assert.match(alert, /did not use the filter/);
        assert.equal(asked.filter(({ path: at }) => /Swamp/.test(at)).length, 1, 'no more pages of the kind that ignores it');
        await shots(panel, 'cards-5-filter');
      }
    }
    console.log('✓ an ignored filter, a security check and a refusal are said, and end what they have to');
    assert.deepEqual(errors, []);
    console.log('✓ no page errors');
  } finally {
    await context.close();
    fs.rmSync(profile, { recursive: true, force: true });
  }
})().catch(error => { console.error('✗', error); process.exitCode = 1; });
