#!/usr/bin/env node
// Browser check of a Wizard plan in the side panel, on fixtures only (CI; no live Cardmarket):
// automatic list reading → Wizard result → recognized list → failures and retries → stock → plan
// (estimate) → use it → Wizard result in the cart → sold card → plan without it → add → remove → matches → reload.
// node scripts/package-extension.mjs --no-zip && node scripts/panel-captures-e2e.cjs
// Like panel-e2e.cjs, opens panel.html as a tab and pins only the active-tab query.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { createShots, editCart, pricedCart, plannedCuts, routePictures, checkCameras } = require('./panel-e2e-tools.cjs');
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
const stockRow = ({ id, set, card, price, count, product = id }) => `
  <div id="stockRow${id}" class="row g-0 article-row"><div class="col-sellerProductInfo col"><div class="row g-0">
    <div class="col-thumbnail col-auto"><span data-bs-title='<img src="https://product-images.s3.cardmarket.com/1/1/${product}/x.jpg">'></span></div>
    <div class="col-icon small"><span class="icon" data-bs-original-title="${set}"></span></div>
    <div class="col-seller"><a href="/en/Magic/Products/Singles/Set/Card">${card}</a></div>
    <div class="product-attributes col"><a class="article-condition condition-ex" data-bs-original-title="Excellent"><span class="badge">EX</span></a><span class="icon" data-bs-original-title="English"></span></div>
  </div></div><div class="col-offer col-auto"><span class="color-primary">${price.toFixed(2).replace('.', ',')} €</span><div class="amount-container"><span class="item-count">${count}</span></div>
    <form data-ajax-action="ShoppingCart_Add_AddArticlesFromUserOffers"><button type="submit">Put in cart</button></form></div></div>`;
// Cardmarket's own answer to its button: fewer copies in the row, one more in the cart at the top.
const press = `document.addEventListener('submit', event => {
  event.preventDefault();
  setTimeout(() => {
    const count = event.target.closest('.article-row').querySelector('.item-count'), badge = document.querySelector('#cart .main-nav-badge');
    count.textContent = Number(count.textContent) - 1; badge.textContent = Number(badge.textContent) + 1;
    document.querySelector('#cart b').textContent = '999,00 €';
  }, 50);
});`;
// The second dearest card is offered for less, too, until somebody else buys it.
const second = { id: 556, card: 'Force of Will', sold: false, gone: false }; // gone: also at the seller of the Wizard result
const stockPage = (seller, { copies = 0, only = '' } = {}) => {
  const rows = chosen(seller).map(article => ({ id: article.idArticle, set: article.expansion, card: article.cardName, price: article.unitPrice, count: article.quantity, product: article.idProduct }));
  if (seller === 'Seller01') rows.push({ id: 555, set: 'Ultimate Masters', card: 'Ancient Tomb', price: 70, count: 2 }, ...(second.sold ? [] : [{ id: second.id, set: second.set, card: second.card, price: second.price, count: 1 }]));
  if (second.gone) rows.splice(0, rows.length, ...rows.filter(row => row.card !== second.card));
  if (seller === second.dearerAt) rows.push({ id: 557, set: second.set, card: second.card, price: second.dearer, count: 1 }); // never in the plan by itself
  if (only) rows.splice(0, rows.length, ...rows.filter(row => only.toLowerCase() === row.card.replace(/ \(V\.\d+\)$/, '').toLowerCase()));
  return `<html><body><a id="cart"><span class="main-nav-badge">${copies}</span><b>1,00 €</b></a><script>${press}</script><h1>${seller} Singles</h1><span>${rows.length} Hits</span><span>Page 1 of 1</span>${rows.map(stockRow).join('')}</body></html>`;
};
{ // Taken from the Wizard fixture: the dearest English card in Excellent after Ancient Tomb, of another seller.
  const all = parsers.CartforgeWizardParser.parseWizardResults(wizardHtml).sellers.flatMap(seller => seller.articles.map(article => ({ seller: seller.sellerName, ...article })));
  const pick = all.filter(one => one.seller !== 'Seller01' && one.cardName !== 'Ancient Tomb' && one.quantity === 1).sort((a, b) => b.unitPrice - a.unitPrice)[0];
  Object.assign(second, { card: pick.cardName, set: pick.expansion, price: Math.round(pick.unitPrice * 60) / 100, dearer: pick.unitPrice + 30, dearerAt: pick.seller === 'Seller03' ? 'Seller05' : 'Seller03' });
}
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
    let listHtml = wantsHtml, wizardBody = wizardHtml, cartHtml = emptyCart, requests = 0, copiesInCart = 0; const opened = [];
    await context.route(/^https?:/, route => {
      const request = route.request(), url = new URL(request.url());
      const html = body => route.fulfill({ contentType: 'text/html; charset=utf-8', body });
      if (['fetch', 'xhr'].includes(request.resourceType())) requests++;
      if (request.url() === LIST) return html(listHtml);
      if (request.url() === WIZARD) return html(wizardBody);
      if (/\/ShoppingCart$/.test(url.pathname)) return html(cartHtml);
      const seller = url.pathname.match(/\/Users\/([^/]+)\/Offers\/Singles$/)?.[1];
      if (seller && request.isNavigationRequest()) opened.push(url.href);
      return seller ? html(stockPage(decodeURIComponent(seller), { copies: copiesInCart, only: url.searchParams.get('name') || '' })) : route.abort();
    });
    const pictures = await routePictures(context);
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
    // KAIKATA's own tab, as the browser would report it when it is in front.
    const follow = async (target, pattern) => {
      let tab;
      for (let tries = 0; tries < 60 && !pattern.test(tab?.url || ''); tries += 1) {
        await target.waitForTimeout(100);
        tab = await worker.evaluate(async () => { const id = (await chrome.storage.session.get('kaikataCardmarketTabV1')).kaikataCardmarketTabV1; return id ? { id, url: (await chrome.tabs.get(id)).url } : null; });
      }
      assert.match(tab.url, pattern);
      active = { id: tab.id, url: tab.url };
      await target.evaluate(value => { window.__activePage = value; window.__fireActive(); }, active);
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
    assert.match(read, /€336[.]28 .*your Wizard result/);
    assert.match(read, /12 cards to buy/);
    assert.match(read, /From your wants list: Excellent or better, English, any printing/);
    assert.match(read, /Who the Wizard buys from 10 sellers, with prices and shipping/);
    await lists.locator('[data-key="cart-source"]').evaluate(node => { node.open = true; });
    await lists.getByText('KAIKATA recognized it, because it fits your Wizard result.').waitFor();
    assert.match(await text(lists), /12 cards, 30 copies/);
    assert.equal(await lists.locator('[data-accept-want]').count(), 0);
    await primaryIs(panel, 'Make a plan');
    await shots(panel, 'step-1-cart-wizard');
    assert.deepEqual(pictures, [], 'no picture is asked for before a camera is used');
    const inList = await checkCameras(panel, '#panelCartView');
    assert(inList >= 12, `cameras in the card list: ${inList}`);
    console.log(`✓ ${inList} card pictures from the Cart list fit at 360 px`);
    await lists.getByRole('button', { name: 'Use another' }).click();
    await panel.getByRole('button', { name: `Keep ${listName}` }).click();
    await lists.getByRole('button', { name: 'Use another' }).waitFor();
    console.log('✓ the Wizard result finds its wants list, which can be changed');

    // Failures show in Cart; what was stored before is kept.
    listHtml = '<html><body><h1>Login / changed markup</h1></body></html>';
    await wants.reload();
    await lists.locator('.alert').filter({ hasText: 'in another Cardmarket tab could not be read.' }).waitFor();
    assert.equal((await stored(KEY)).lists['90000001'].capture.data.cardCount, 30);
    listHtml = wantsHtml;
    await wants.reload();
    // The note goes once the list was read and stored again; before that the storage must not fail.
    await lists.locator('.alert').filter({ hasText: 'in another Cardmarket tab could not be read.' }).waitFor({ state: 'detached' });
    await panel.evaluate(() => { window.__realSet = chrome.storage.local.set.bind(chrome.storage.local); chrome.storage.local.set = async () => { throw new Error('test quota'); }; });
    await wants.reload();
    await lists.locator('.x-need').filter({ hasText: 'Your wants lists are not saved: test quota.' }).waitFor();
    await panel.evaluate(() => { chrome.storage.local.set = window.__realSet; });
    await lists.getByRole('button', { name: 'Try again' }).click();
    await panel.waitForFunction(() => !/are not saved/.test(document.querySelector('#panelCartView').textContent));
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
    await failed.locator('.x-need').filter({ hasText: 'Your saved wants lists could not be loaded.', visible: true }).first().waitFor();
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
    await lists.getByRole('button', { name: /^Good for / }).first().click();
    await panel.waitForFunction(() => !document.querySelector('#panelCartView [data-accept-want]'));
    await lists.getByRole('button', { name: 'Change condition' }).click();
    await accept.first().waitFor();
    for (let open = await accept.count(); open > 0; open -= 1) {
      assert.equal(await panel.locator('#panelPrimary').isDisabled(), true);
      assert.equal(await panel.locator('#panelPrimaryNote').innerText(), `Answer the ${open === 1 ? 'question' : `${open} questions`} above first`);
      await accept.first().evaluate(node => { node.closest('details').open = true; });
      await accept.first().click();
      await panel.waitForFunction(count => document.querySelectorAll('#panelCartView [data-accept-want]').length === count, open - 1);
    }
    await primaryIs(panel, 'Make a plan');
    assert.equal(requests, 0, 'reading open pages adds no request');
    console.log('✓ rows that need review still need review');

    // Seller stock, then the plan with an estimated total.
    await panel.click('#panelPrimary');
    await primaryIs(panel, 'Find a cheaper way');
    const plan = panel.locator('#panelPlanView');
    assert.match(await text(plan), /^€336[.]28 your Wizard result details 10 shipments Can this order get cheaper\?.*Sellers with many of your cards .*press “Load sellers with most cards” there.* Your Wizard result shipping total/);
    await panel.click('#panelPrimary');
    await panel.waitForFunction(() => { const node = document.querySelector('#panelPrimary'); return node.textContent === 'Use this plan' && !node.disabled; }, null, { timeout: 90000 });
    const planText = await text(plan);
    assert.match(planText, /^€\d+\.\d\d €\d+\.\d\d less[^.]* estimate \d+ shipments/);
    assert.match(planText, /1\d sellers compared/);
    const inPlan = await checkCameras(panel, '#panelPlanView');
    assert(inPlan >= 14, `cameras in Plan: ${inPlan}`); // every offer, also the ones read from seller pages
    console.log(`✓ ${inPlan} card pictures from the Plan offers fit at 360 px`);
    assert.match(planText, /Buy from \d+ sellers/);
    await shots(panel, 'step-2-plan-wizard');
    const sellerRow = plan.locator('.s-row').first();
    await sellerRow.locator('summary').click();
    const inside = await text(sellerRow);
    assert.match(inside, /Seller01.*In your plan 1? ?×? ?Ancient Tomb €70\.00.*New.*Kept/);
    await shots(panel, 'step-2-plan-seller');
    // Scrolled down, the numbers stay in sight in one line.
    await panel.evaluate(() => scrollTo(0, 400));
    await panel.locator('.p-mini.on').waitFor();
    assert.match(await text(panel.locator('.p-mini')), /^€\d+\.\d\d €\d+\.\d\d less(, not certain)? \d+ shipments?$/);
    if (process.env.E2E_SHOT) await panel.screenshot({ path: path.join(process.env.E2E_SHOT, 'step-2-plan-mini.png') });
    await panel.evaluate(() => scrollTo(0, 0));
    await sellerRow.locator('summary').click();
    const total = (await panel.locator('#panelPlanView .p-key').innerText()).match(/€\d+\.\d\d/)[0];
    await panel.click('#panelPrimary');
    let confirmed = (await stored('cartforgeConfirmedPlanV3')).plan;
    const first = confirmed.optimizationSessionId, addsOf = one => one.rows.filter(row => row.decision === 'add').map(row => row.articleId).sort().join();
    assert.equal(confirmed.source, 'wizard-capture');
    assert.equal(total, `€${confirmed.totals.selectedTotal.toFixed(2)}`, 'screen and confirmed plan show the same total');
    assert.equal(addsOf(confirmed), `555,${second.id}`);
    console.log('✓ Wizard plan: estimated total and saving, the same number when confirmed');

    // First the Wizard result: which cards to untick, then its page in KAIKATA's one tab.
    const apply = panel.locator('#panelApplyView');
    await activate(panel, LIST);
    await panel.waitForFunction(() => /^Add \d+ cards for me$/.test(document.querySelector('#panelPrimary').textContent));
    assert.match(await text(apply), /^0 of \d+ cards in your cart €\d+[.]\d\d expected total.*KAIKATA can fill your cart for you Takes about \d min.*From these sellers.*Seller01 0 of \d/);
    await shots(panel, 'step-3-apply-start');
    await panel.click('#panelSkip'); // "I add them myself"
    await primaryIs(panel, 'Check my cart');
    await apply.locator('[data-key="apply-wizard"] > summary').click();
    assert.match(await text(apply), /Add the cards yourself.*\d+ cards at once from your Wizard result.*Untick these in the Wizard result first/);
    assert.equal(await apply.locator('[data-key="apply-wizard"] .c-row').count(), 2, 'by hand, two cards have to be unticked');
    await shots(panel, 'step-3-apply-wizard');
    const market = () => context.pages().filter(one => one.url().startsWith(ORIGIN)).length, tabsBefore = market();
    const [own] = await Promise.all([context.waitForEvent('page'), apply.getByRole('button', { name: 'Open the Wizard result' }).click()]);
    await follow(panel, /ShoppingWizard/); await own.waitForURL(/ShoppingWizard/);
    assert.equal(market(), tabsBefore + 1, 'one tab of its own');
    await primaryIs(panel, 'Check my cart');

    // The user puts it into the cart, without the unticked cards.
    const cuts = plannedCuts(confirmed), wanted = () => confirmed.rows.reduce((sum, row) => sum + (row.selectedQuantity || 0), 0);
    const inCart = async edit => { cartHtml = await editCart(panel, fullCart, edit); };
    await inCart(cuts); copiesInCart = wanted() - 2;
    await panel.click('#panelPrimary');
    await follow(panel, /ShoppingCart$/);
    await apply.locator('[data-key="apply-wizard"]').waitFor({ state: 'detached' });
    const counts = (await text(apply)).match(/^(\d+) of (\d+) cards in your cart/);
    assert.equal(counts[2] - counts[1], 2);
    console.log('✓ the Wizard result reached the cart, two new cards are left');

    // The first new card: the filtered page, Cardmarket's own button, and the list follows.
    const showCard = async name => {
      await apply.locator('.c-row', { hasText: name }).getByRole('button', { name: /^Show .* seller's page$/ }).click();
      return follow(panel, /\/Users\/Seller01\/Offers\/Singles\?name=/);
    };
    await apply.locator('.s-row', { hasText: 'Seller01' }).evaluate(node => { node.open = true; });
    await showCard('Ancient Tomb');
    await apply.locator('.c-row', { hasText: 'Ancient Tomb' }).getByText('Page open').waitFor();
    assert.match(own.url(), /name=Ancient%20Tomb&.*idLanguages=1&condition=\d&isFoil=N/);
    assert.equal(await own.locator('#stockRow555').getByText('Add ×1').count(), 1, 'the row is marked without a wants list in the address');
    await shots(panel, 'step-3-apply-show');
    await own.locator('#stockRow555 button[type=submit]').click();
    copiesInCart += 1;
    await apply.locator('.c-row.in', { hasText: 'Ancient Tomb' }).getByText('In cart').waitFor();
    assert.equal((await stored('cartforgeAddProgressV1')).quantities['555'], 1);

    // The second one was sold: two addresses are tried, then the plan changes and nothing else.
    second.sold = true; opened.length = 0;
    await showCard(second.card.replace(/ \(V\.\d+\)$/, ''));
    await primaryIs(panel, 'Find another seller');
    await follow(panel, /Singles\?name=[^&]+&sortBy/);
    assert.equal(opened.length, 2, 'the filtered page, then the name alone');
    assert.match(await text(apply), /was sold The seller has no copy left\. The \d+ cards already in your cart stay there\..*Open the page Buy without this card/);
    await shots(panel, 'step-3-apply-sold');
    await panel.click('#panelPrimary');
    await primaryIs(panel, 'Use this plan');
    assert.match(await panel.locator('#panelToast').innerText(), new RegExp(`${second.card.replace(/[()]/g, '.')} now comes from Seller\\d+`));
    await panel.waitForTimeout(600);
    // The panel can be closed at this point; what is in the cart is not forgotten.
    await panel.close();
    panel = await openPanel(); await enter(panel);
    await primaryIs(panel, 'Use this plan');
    await panel.click('#panelPrimary');
    const again = panel.locator('#panelApplyView');
    await again.locator('.c-row.in', { hasText: 'Ancient Tomb' }).waitFor({ state: 'attached' });
    confirmed = (await stored('cartforgeConfirmedPlanV3')).plan;
    assert.notEqual(confirmed.optimizationSessionId, first);
    assert.equal(addsOf(confirmed), '555');
    assert.equal((await stored('cartforgeAddProgressV1')).quantities['555'], 1, 'the new plan knows what was added');
    assert.match(await text(again), /^\d+ of \d+ cards in your cart/);
    await shots(panel, 'step-3-apply-new-plan');
    console.log('✓ a sold card: everything in the cart stays, the open card is planned again, also after a reload');

    // Another offer for an open card while part of the plan is in the cart: asks, keeps the cart, reaches Apply as chosen.
    const planTotal = async () => (await plan2.locator('.p-key').innerText()).match(/€\d+\.\d\d/)[0], plan2 = panel.locator('#panelPlanView');
    await panel.click('.seg[data-stage="plan"]');
    await panel.waitForFunction(() => [...document.querySelectorAll('#panelPlanView .o-choice')].some(row => /Swap|Keep/.test(row.textContent) && /€/.test(row.querySelector('.o-diff').textContent)));
    const totalBefore = await planTotal(), listed = await plan2.evaluate(root => root.textContent);
    assert.ok(!/in your cart \d/.test(listed), 'no inner names on the screen');
    const swapped = await plan2.evaluate(root => {
      const row = [...root.querySelectorAll('.o-choice')].find(one => /^(Swap|Keep)$/.test(one.querySelector('.o-use')?.textContent.trim()) && /€/.test(one.querySelector('.o-diff').textContent));
      for (let at = row; at !== root; at = at.parentElement) if (at.matches('details')) at.open = true;
      return { name: row.querySelector('.o-name').title, key: row.querySelector('.o-use').dataset.key };
    });
    assert.notEqual(swapped.name, 'Ancient Tomb', 'a card in the cart has no other offers');
    await plan2.locator(`[data-key="${swapped.key}"]`).click() /* by key: the rows are drawn again while figures come in */;
    await panel.locator('[role="alertdialog"]').waitFor();
    await panel.click('#panelClearPlan');
    await plan2.locator('.p-own').getByText('1 choice of yours').waitFor();
    await primaryIs(panel, 'Use this plan');
    const chosenTotal = await planTotal();
    await panel.click('#panelPrimary');
    await again.locator('.c-row.in', { hasText: 'Ancient Tomb' }).waitFor({ state: 'attached' });
    const chosenPlan = (await stored('cartforgeConfirmedPlanV3')).plan;
    assert.equal(`€${chosenPlan.totals.selectedTotal.toFixed(2)}`, chosenTotal, 'the chosen plan is confirmed as shown');
    assert.ok(addsOf(chosenPlan).split(',').includes('555'));
    assert.equal((await stored('cartforgeAddProgressV1')).quantities['555'], 1, 'what is in the cart is not asked for again');
    // Undone, the plan is the one from before.
    await panel.click('.seg[data-stage="plan"]');
    await plan2.locator('.p-own button').click();
    await panel.locator('[role="alertdialog"]').waitFor();
    await panel.click('#panelClearPlan');
    await panel.waitForFunction(total => document.querySelector('#panelPlanView .p-key').textContent.includes(total) && !document.querySelector('#panelPlanView .p-own'), totalBefore);
    await primaryIs(panel, 'Use this plan');
    await panel.click('#panelPrimary');
    await again.locator('.c-row.in', { hasText: 'Ancient Tomb' }).waitFor({ state: 'attached' });
    confirmed = (await stored('cartforgeConfirmedPlanV3')).plan;
    assert.equal(addsOf(confirmed), '555');
    console.log('✓ a swap with cards in the cart: they stay, the chosen plan reaches Apply as shown, and it can be undone');

    // The card that is still open is not on its seller's page any more: the user buys without it, the cart stays.
    const openRow = confirmed.rows.find(row => row.selectedQuantity && row.decision !== 'add' && cuts.remove.includes(row.articleId));
    if (openRow) {
      second.gone = true;
      await again.getByRole('button', { name: `Show ${openRow.cardName} on the seller's page` }).evaluate(node => { node.closest('details').open = true; node.click(); });
      await again.getByRole('button', { name: 'Buy without this card' }).click();
      await primaryIs(panel, 'Use this plan');
      assert.equal(await panel.locator('#panelToast').innerText(), `Your plan is now without ${openRow.cardName}`);
      await panel.waitForTimeout(600);
      await panel.click('#panelPrimary');
      confirmed = (await stored('cartforgeConfirmedPlanV3')).plan;
      assert.ok(confirmed.rows.every(row => row.cardName !== openRow.cardName || !row.selectedQuantity), 'that card is not bought any more');
      assert.equal(addsOf(confirmed), '555', 'what was added stays in the plan');
      console.log('✓ Buy without this card: the plan drops it, the cart stays');
    } else console.log('(no open Wizard card to buy without)');

    // The cart now has exactly the new plan.
    await inCart({ ...plannedCuts(confirmed), add: [{ seller: 'Seller01', from: '2226977109', id: '555', price: 70 }] });
    // Every shipment costs what the plan said, but the one of Seller01.
    cartHtml = await pricedCart(panel, cartHtml, confirmed, { Seller01: 1.2 });
    await worker.evaluate(async () => { const id = (await chrome.storage.session.get('kaikataCardmarketTabV1')).kaikataCardmarketTabV1; await chrome.tabs.update(id, { url: 'https://www.cardmarket.com/en/Magic/ShoppingCart' }); });
    await again.getByText('Your cart is ready').waitFor();
    await primaryIs(panel, 'Check out on Cardmarket');
    assert.equal(await panel.locator('#panelPrimaryNote').innerText(), 'You pay there. KAIKATA never does.');
    assert.match(await text(again), /€\d+\.\d\d €\d+\.\d\d less than the Wizard estimate/);
    assert.deepEqual((await text(again)).match(/Shipping from \S+ is €[\d.]+ dearer than planned/g), ['Shipping from Seller01 is €1.20 dearer than planned']);
    assert.equal(await again.getByRole('button', { name: /^Plan again with €/ }).count(), 1);
    await shots(panel, 'step-3-apply-done-wizard');
    await again.getByRole('button', { name: 'Keep it' }).click();
    await again.locator('.x-need').waitFor({ state: 'detached' });
    assert.match(await text(again), /Shipping, €1[.]20 dearer than planned/, 'accepted, but not forgotten');
    await panel.click('#panelPrimary');
    await follow(panel, /ShoppingCart$/);
    assert.equal(market(), tabsBefore + 1, 'still the one tab');
    await panel.waitForTimeout(800);
    await panel.close();
    panel = await openPanel();
    await panel.waitForFunction(() => /Plan done · €/.test(document.querySelector('.tile').textContent));
    await enter(panel);
    await panel.locator('#panelApplyView').getByText('Your cart is ready').waitFor();
    assert.equal(await panel.locator('#panelApplyView .x-need').count(), 0, '"Keep it" is remembered');
    console.log('✓ Wizard plan: finished, one Cardmarket tab in total, and still finished after a reload');

    assert.deepEqual(errors, []);
    console.log('✓ no page errors');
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
