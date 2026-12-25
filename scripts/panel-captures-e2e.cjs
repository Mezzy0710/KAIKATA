#!/usr/bin/env node
// Browser check of a Wizard plan in the side panel, on fixtures only (CI; no live Cardmarket):
// automatic list reading → Wizard result → recognized list → failures and retries → stock → plan
// (estimate) → confirm → add → cart → remove → done → reload.
// node scripts/package-extension.mjs --no-zip && node scripts/panel-captures-e2e.cjs
// Like panel-e2e.cjs, opens panel.html as a tab and pins only the active-tab query.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { createShots, editCart, plannedCuts } = require('./panel-e2e-tools.cjs');
const ROOT = path.resolve(__dirname, '..');
const EXT = path.join(ROOT, 'dist/kaikata-extension');
const ORIGIN = 'https://www.cardmarket.com';
const LIST = `${ORIGIN}/en/Magic/Wants/90000001`;
const WIZARD = `${ORIGIN}/en/Magic/Wants/ShoppingWizard/Result`;
const CART = `${ORIGIN}/en/Magic/ShoppingCart`;
const KEY = 'kaikataPageCapturesV1';
const page = name => fs.readFileSync(path.join(ROOT, 'tests/fixtures/pages-2026-12', name), 'utf8');
const wantsHtml = page('wants-list.html'), wizardHtml = page('wizard-results.html'), 
  // One card of this cart is another article than the Wizard's; make it the same one.
  fullCart = page('cart.html').replaceAll('Seller11', 'Seller03').replaceAll('16,00 €', '16,95 €').replaceAll('data-price="16"', 'data-price="16.95"');
// Every want of the fixture matches a copy. Blank one minimum condition for the Accept flow.
const unclearHtml = wantsHtml.replace('<span class="badge ">EX', '<span class="badge ">');
const emptyCart = '<html><body><h1>Shopping Cart</h1><p>Your shopping cart is empty.</p></body></html>';
// Every seller still sells what the Wizard chose. Seller01 also sells the dearest card of the list for less.
const parsers = vm.createContext({ URL });
for (const name of ['wants-parser', 'wantslist-parser', 'wizard-parser']) vm.runInContext(fs.readFileSync(path.join(ROOT, `extension/cartforge-${name}.js`), 'utf8'), parsers);
const chosen = seller => parsers.CartforgeWizardParser.parseWizardResults(wizardHtml).sellers.find(entry => entry.sellerName === seller)?.articles || [];
const stockRow = ({ id, set, card, price, count }) => `
  <div id="stockRow${id}" class="row g-0 article-row"><div class="col-sellerProductInfo col"><div class="row g-0">
    <div class="col-icon small"><span class="icon" data-bs-original-title="${set}"></span></div>
    <div class="col-seller"><a href="/en/Magic/Products/Singles/Set/Card">${card}</a></div>
    <div class="product-attributes col"><a class="article-condition condition-ex" data-bs-original-title="Excellent"><span class="badge">EX</span></a><span class="icon" data-bs-original-title="English"></span></div>
  </div></div><div class="col-offer col-auto"><span class="color-primary">${price.toFixed(2).replace('.', ',')} €</span><span class="item-count">${count}</span></div></div>`;
const stockPage = seller => {
  const rows = chosen(seller).map(article => ({ id: article.idArticle, set: article.expansion, card: article.cardName, price: article.unitPrice, count: article.quantity }));
  if (seller === 'Seller01') rows.push({ id: 555, set: 'Ultimate Masters', card: 'Ancient Tomb', price: 70, count: 1 });
  return `<html><body><h1>${seller} Singles</h1><span>${rows.length} Hits</span><span>Page 1 of 1</span>${rows.map(stockRow).join('')}</body></html>`;
};
const shots = createShots((name, ok, detail) => { console.log(`${ok ? '✓' : '✗'} ${name}${ok ? '' : ` — ${detail}`}`); if (!ok) process.exitCode = 1; });

(async () => {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'kaikata-captures-e2e-'));
  const context = await chromium.launchPersistentContext(profile, {
    channel: 'chromium', headless: true, viewport: { width: 420, height: 900 },
    args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`, '--host-resolver-rules=MAP * ~NOTFOUND']
  });
  try {
    const errors = [];
    context.on('page', p => p.on('pageerror', e => errors.push(e.message)));
    let listHtml = wantsHtml, wizardBody = wizardHtml, cartHtml = emptyCart, requests = 0;
    await context.route(/^https?:/, route => {
      const request = route.request(), url = new URL(request.url());
      const html = body => route.fulfill({ contentType: 'text/html', body });
      if (['fetch', 'xhr'].includes(request.resourceType())) requests++;
      if (request.url() === LIST) return html(listHtml);
      if (request.url() === WIZARD) return html(wizardBody);
      if (/\/ShoppingCart$/.test(url.pathname)) return html(cartHtml);
      const seller = url.pathname.match(/\/Users\/([^/]+)\/Offers\/Singles$/)?.[1];
      return seller ? html(stockPage(decodeURIComponent(seller))) : route.abort();
    });
    const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker');
    const extId = new URL(worker.url()).host;
    const stored = key => worker.evaluate(async name => (await chrome.storage.local.get(name))[name], key);
    const tabId = async url => worker.evaluate(async at => (await chrome.tabs.query({ url: at }))[0].id, url);
    let active = { id: null, url: LIST };
    const openPanel = async (before = () => {}) => {
      const next = await context.newPage();
      await next.addInitScript(tab => {
        if (location.protocol !== 'chrome-extension:') return;
        const query = chrome.tabs.query.bind(chrome.tabs);
        window.__activePage = tab;
        const activated = [];
        chrome.tabs.onActivated.addListener = listener => activated.push(listener);
        window.__fireActive = () => activated.forEach(listener => listener());
        chrome.tabs.query = options => options.active ? Promise.resolve([window.__activePage]) : query(options);
      }, active);
      await next.addInitScript(before);
      await next.goto(`chrome-extension://${extId}/app/panel.html`);
      await next.waitForSelector('#panelHeader[aria-busy=false]');
      assert.equal(await next.locator('#panelHome').isVisible(), true, 'the panel opens on Home');
      return next;
    };
    const enter = target => target.getByRole('button', { name: /Cart Optimizer/ }).click();
    const activate = async (target, url) => {
      active = { id: await tabId(url), url };
      await target.evaluate(tab => { window.__activePage = tab; window.__fireActive(); }, active);
    };
    const primaryIs = (target, label, enabled = true) => target.waitForFunction(({ label, enabled }) => {
      const button = document.querySelector('#panelPrimary');
      return button.textContent === label && button.disabled !== enabled;
    }, { label, enabled }, { timeout: 15000 });
    const text = async locator => (await locator.innerText()).replace(/\s+/g, ' ');

    // An open wants list is read by itself.
    const wants = await context.newPage();
    await wants.goto(LIST);
    active.id = await tabId(LIST);
    let panel = await openPanel();
    let captures = await stored(KEY);
    assert.equal(Object.keys(captures.lists).length, 13);
    assert.equal(Object.values(captures.lists).filter(list => !list.capture).length, 12);
    const listName = captures.lists['90000001'].name;
    assert.equal(captures.lists['90000001'].capture.data.cardCount, 30);
    console.log('✓ the open wants list is read and stored, 13 lists known');

    // Wizard result: the list it was made from is recognized.
    const wizardPage = await context.newPage();
    await wizardPage.goto(WIZARD);
    await enter(panel);
    await activate(panel, WIZARD);
    await primaryIs(panel, 'Read this Wizard result');
    await panel.click('#panelPrimary');
    const lists = panel.locator('#panelCartView');
    await primaryIs(panel, 'Make a plan');
    const read = await text(lists);
    assert.match(read, /€337[.]17 .*your Wizard result, estimate/);
    assert.match(read, /1 Wizard result read/);
    assert.match(read, /10 sellers with shipping/);
    await lists.locator('[data-key="cart-list"]').evaluate(node => { node.open = true; });
    await lists.getByText(`Using ${listName}, it matches your Wizard result.`).waitFor();
    assert.match(await text(lists), /12 wants · 30 copies/);
    assert.match(await text(lists), /Your usual rule: Excellent or better, English, any printing/);
    assert.equal(await lists.locator('[data-accept-want]').count(), 0);
    await primaryIs(panel, 'Make a plan');
    await shots(panel, 'step-1-cart-wizard');
    await lists.getByRole('button', { name: 'Change list' }).click();
    await lists.getByRole('button', { name: `Keep ${listName}` }).click();
    // The fold is new again, so it is closed again.
    await lists.locator('[data-key="cart-list"] > summary').click();
    await lists.getByRole('button', { name: 'Change list' }).waitFor();
    console.log('✓ the Wizard result finds its wants list, which can be changed');

    // Failures show in Cart; what was stored before is kept.
    listHtml = '<html><body><h1>Login / changed markup</h1></body></html>';
    await wants.reload();
    await lists.locator('.alert-danger').filter({ hasText: 'An open wants list could not be read.' }).waitFor();
    assert.equal((await stored(KEY)).lists['90000001'].capture.data.cardCount, 30);
    listHtml = wantsHtml;
    await wants.reload();
    await panel.waitForFunction(() => !document.querySelector('#panelCartView .alert-danger'));
    await panel.evaluate(() => { window.__realSet = chrome.storage.local.set.bind(chrome.storage.local); chrome.storage.local.set = async () => { throw new Error('test quota'); }; });
    await wants.reload();
    await lists.locator('.alert-danger').filter({ hasText: 'Your wants lists are not saved: test quota.' }).waitFor();
    await panel.evaluate(() => { chrome.storage.local.set = window.__realSet; });
    await lists.getByRole('button', { name: 'Try again' }).click();
    await panel.waitForFunction(() => !document.querySelector('#panelCartView .alert-danger'));
    wizardBody = '<html><h1>No results yet</h1></html>';
    await wizardPage.reload();
    await panel.waitForTimeout(600); // the panel saves 400 ms after its last change
    assert.equal((await stored(KEY)).wizard.data.summary.total, 336.28);
    // A failed load must not write an empty state over the stored lists.
    const before = await stored(KEY);
    await wants.close();
    const failed = await openPanel(() => {
      if (location.protocol !== 'chrome-extension:') return;
      window.__realGet = chrome.storage.local.get.bind(chrome.storage.local);
      chrome.storage.local.get = key => key === 'kaikataPageCapturesV1' ? Promise.reject(new Error('test read failure')) : window.__realGet(key);
    });
    assert.match(await text(failed.locator('.tile').first()), /Cart Optimizer.*Step 1 of 3/s, 'a saved cart waits on Home');
    await enter(failed);
    await failed.locator('.alert-danger').filter({ hasText: 'Your saved wants lists could not be loaded.', visible: true }).first().waitFor();
    assert.deepEqual(await stored(KEY), before);
    await failed.evaluate(() => { chrome.storage.local.get = window.__realGet; });
    await failed.getByRole('button', { name: 'Try again' }).first().click();
    await failed.locator('#panelCartView').getByText(listName).first().waitFor();
    await failed.close();
    console.log('✓ unreadable page, full storage and failed load are shown in Cart and can be retried');

    // A newer read with an unclear row: the primary waits until the row is accepted.
    listHtml = unclearHtml;
    const wantsAgain = await context.newPage();
    await wantsAgain.goto(LIST);
    await lists.getByRole('button', { name: 'Use the newer read of this list' }).click();
    const accept = lists.locator('[data-accept-want]');
    await accept.first().waitFor();
    for (let open = await accept.count(); open > 0; open -= 1) {
      assert.equal(await panel.locator('#panelPrimary').isDisabled(), true);
      assert.equal(await panel.locator('#panelPrimaryNote').innerText(), `Answer the ${open === 1 ? 'question' : 'questions'} first`);
      await accept.first().click();
      await panel.waitForFunction(count => document.querySelectorAll('#panelCartView [data-accept-want]').length === count, open - 1);
    }
    await primaryIs(panel, 'Make a plan');
    assert.equal(requests, 0, 'reading open pages adds no request');
    console.log('✓ rows that need review still need review');

    // Seller stock, then the plan with an estimated total.
    await panel.click('#panelPrimary');
    await primaryIs(panel, 'Look for better offers');
    const plan = panel.locator('#panelPlanView');
    assert.match(await text(plan), /^€337[.]17 10 your Wizard result, estimate shipments Your 10 shipments/);
    await panel.click('#panelPrimary');
    await panel.waitForFunction(() => { const node = document.querySelector('#panelPrimary'); return node.textContent === 'Use this plan' && !node.disabled; }, null, { timeout: 90000 });
    const planText = await text(plan);
    assert.match(planText, /^€\d+\.\d\d \d+ €\d+\.\d\d saved estimate/);
    assert.match(planText, /All 10 sellers read/);
    assert.match(planText, /Your \d+ shipments \+1/);
    await shots(panel, 'step-2-plan-wizard');
    const sellerRow = plan.locator('.s-row').first();
    await sellerRow.locator('summary').click();
    const inside = await text(sellerRow);
    assert.match(inside, /Seller01.*In your plan 1? ?×? ?Ancient Tomb €70\.00.*New.*Kept/);
    await shots(panel, 'step-2-plan-seller');
    // Scrolled down, the numbers stay in sight in one line.
    await panel.evaluate(() => scrollTo(0, 400));
    await panel.locator('.p-mini.on').waitFor();
    assert.match(await text(panel.locator('.p-mini')), /^€\d+\.\d\d €\d+\.\d\d saved \d+ shipments?$/);
    if (process.env.E2E_SHOT) await panel.screenshot({ path: path.join(process.env.E2E_SHOT, 'step-2-plan-mini.png') });
    await panel.evaluate(() => scrollTo(0, 0));
    await sellerRow.locator('summary').click();
    const total = (await panel.locator('#panelPlanView .p-key').innerText()).match(/€\d+\.\d\d/)[0];
    await panel.click('#panelPrimary');
    const add = panel.locator('#panelAddView');
    await add.getByText('Seller 1 of 1').waitFor();
    const confirmed = (await stored('cartforgeConfirmedPlanV3')).plan;
    assert.equal(confirmed.source, 'wizard-capture');
    assert.equal(total, `€${confirmed.totals.selectedTotal.toFixed(2)}`, 'screen and confirmed plan show the same total');
    assert.match(await text(add), /0 of 1 copy in cart Seller01 .*Ancient Tomb.*ADD ×1/);
    console.log('✓ Wizard plan: estimated total and saving, the same number when confirmed');

    // Done adding opens the cart. Nothing of the Wizard result is in it yet.
    const opened = context.waitForEvent('page');
    await panel.click('#panelPrimary');
    const cart = await opened;
    await cart.waitForLoadState();
    assert.equal(cart.url(), CART);
    await cart.waitForSelector('#cartforge-cardmarket-extractor');
    const check = panel.locator('#panelCheckView');
    await check.getByText('Put your Wizard result into your Cardmarket cart first.').waitFor();
    assert.match(await check.getByRole('link', { name: /Open the Wizard result/ }).getAttribute('href'), /ShoppingWizard/);
    await activate(panel, CART);
    await primaryIs(panel, 'Read cart again');
    await panel.click('#panelPrimary');
    await check.getByText('Put your Wizard result into your Cardmarket cart first.').waitFor();
    await shots(panel, 'step-6-check-wizard');

    // The Wizard result is in the cart, then the added card, then the removals.
    const inCart = async edit => { cartHtml = await editCart(panel, fullCart, edit); await cart.reload(); await cart.waitForSelector('#cartforge-cardmarket-extractor'); };
    const added = { seller: 'Seller01', from: '2226977109', id: '555', price: 70 };
    await inCart({});
    await check.getByText('1 of 1 removal left').waitFor();
    await panel.click('#panelPrimary');
    await check.getByText('Missing from your cart').waitFor();
    assert.doesNotMatch(await text(check), /matches the plan/);
    await inCart({ add: [added] });
    await panel.waitForFunction(() => !document.querySelector('#panelCheckView').textContent.includes('Missing from your cart'));
    assert.match(await text(check), /1 of 1 removal left/);
    await inCart({ ...plannedCuts(confirmed), add: [added] });
    await check.getByText('Your cart matches the plan').waitFor();
    assert.match(await text(check), /saved \(estimate\)/);
    assert.equal((await stored('cartforgeConfirmedPlanV3')).plan.optimizationSessionId, confirmed.optimizationSessionId);
    await panel.click('#panelPrimary');
    assert.match(await text(panel.locator('.tile').first()), /Plan done · €\d+\.\d\d saved \(estimate\)/);
    await panel.waitForTimeout(800);
    await panel.close();
    panel = await openPanel();
    await panel.waitForFunction(() => /Plan done · €/.test(document.querySelector('.tile').textContent));
    await enter(panel);
    await panel.locator('#panelCheckView').getByText('Your cart matches the plan').waitFor();
    console.log('✓ Wizard plan: confirm, put in cart, add, remove, done, and still done after a reload');

    const appTab = await context.newPage();
    await appTab.goto(`chrome-extension://${extId}/app/index.html`);
    await appTab.waitForSelector('#cartInput');
    assert.equal(await appTab.locator('#panelHeader, #panelBar, #stepFlow').evaluateAll(nodes => nodes.some(node => node.getClientRects().length)), false);
    assert.deepEqual(errors, []);
    console.log('✓ the app tab has no panel screens, no page errors');
  } catch (error) {
    // CI is the only place this runs: say what each open panel showed.
    for (const page of context.pages().filter(item => item.url().endsWith('/app/panel.html'))) {
      console.log('Panel diagnostic', JSON.stringify(await page.evaluate(async () => {
        const saved = (await chrome.storage.local.get('kaikataPanelStateV1')).kaikataPanelStateV1;
        const shown = node => Boolean(node?.getClientRects().length);
        return {
          savedAt: saved?.savedAt, openStep: saved?.state?.openStep, listsAccepted: saved?.state?.listsAccepted, wantsApplied: saved?.state?.wantsApplied?.listId,
          home: shown(document.querySelector('#panelHome')), steps: [...document.querySelectorAll('.seg')].map(node => [node.dataset.stage, node.dataset.status, node.hasAttribute('aria-current')]),
          primary: document.querySelector('#panelPrimary')?.textContent, viewing: shown(document.querySelector('#panelViewing')),
          text: [...document.querySelectorAll('.step-card')].filter(shown).map(node => node.innerText.slice(0, 1200)),
          alerts: [...document.querySelectorAll('.alert')].filter(shown).map(node => node.textContent.slice(0, 120)),
          buttons: [...document.querySelectorAll('button')].filter(shown).map(node => `${node.textContent.slice(0, 40)}${node.matches(':disabled') ? ' (disabled)' : ''}`)
        };
      }).catch(reason => reason.message)));
    }
    throw error;
  } finally { await context.close(); fs.rmSync(profile, { recursive: true, force: true }); }
})().catch(error => { console.error(error); process.exitCode = 1; });
