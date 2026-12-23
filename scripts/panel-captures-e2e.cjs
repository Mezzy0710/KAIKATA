#!/usr/bin/env node
// Fixture-only Step 6B/6C integration. Requires local Playwright + Chromium, no live Cardmarket.
// node scripts/package-extension.mjs --no-zip && node scripts/panel-captures-e2e.cjs
// Like panel-e2e.cjs, opens panel.html as a tab and pins only the active-tab query.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const ROOT = path.resolve(__dirname, '..');
const EXT = path.join(ROOT, 'dist/kaikata-extension');
const ORIGIN = 'https://www.cardmarket.com';
const LIST = `${ORIGIN}/en/Magic/Wants/90000001`;
const WIZARD = `${ORIGIN}/en/Magic/Wants/ShoppingWizard/Result`;
const KEY = 'kaikataPageCapturesV1';
const realWantsHtml = fs.readFileSync(path.join(ROOT, 'tests/fixtures/pages-2026-12/wants-list.html'), 'utf8');
// Every real want now matches a cart copy (condition codes, product IDs). Blank one minimum
// condition so the Lists review and the Accept flow still have a row to check.
const wantsHtml = realWantsHtml.replace('<span class="badge ">EX', '<span class="badge ">');
const wizardHtml = fs.readFileSync(path.join(ROOT, 'tests/fixtures/pages-2026-12/wizard-results.html'), 'utf8');
(async () => {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'kaikata-captures-e2e-'));
  const context = await chromium.launchPersistentContext(profile, {
    channel: 'chromium', headless: true, viewport: { width: 460, height: 1000 },
    args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`, '--host-resolver-rules=MAP * ~NOTFOUND']
  });
  try {
    const errors = [];
    context.on('page', p => p.on('pageerror', e => errors.push(e.message)));
    let listHtml = wantsHtml;
    let wizardBody = wizardHtml;
    let requests = 0;
    await context.route(/^https?:/, route => {
      const request = route.request();
      if (['fetch', 'xhr'].includes(request.resourceType())) requests++;
      if (request.url() === LIST) return route.fulfill({ contentType: 'text/html', body: listHtml });
      if (request.url() === WIZARD) return route.fulfill({ contentType: 'text/html', body: wizardBody });
      return route.abort();
    });
    const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker');
    const extId = new URL(worker.url()).host;
    const wants = await context.newPage();
    await wants.goto(LIST);
    const tabId = async url => worker.evaluate(async url => (await chrome.tabs.query({ url }))[0].id, url);
    const wantsId = await tabId(LIST);
    const panel = await context.newPage();
    await panel.addInitScript(({ id, url }) => {
      if (location.protocol !== 'chrome-extension:') return;
      const query = chrome.tabs.query.bind(chrome.tabs);
      window.__activePage = { id, url };
      const activated = [];
      chrome.tabs.onActivated.addListener = listener => activated.push(listener);
      window.__fireActive = () => activated.forEach(listener => listener());
      chrome.tabs.query = options => options.active ? Promise.resolve([window.__activePage]) : query(options);
    }, { id: wantsId, url: LIST });
    await panel.goto(`chrome-extension://${extId}/app/panel.html`);
    await panel.waitForFunction(() => document.querySelectorAll('#panelWantsList option').length === 13);
    if (await panel.locator('#panelHome').isVisible()) await panel.getByRole('button', { name: /Cart Optimizer.*Find the cheapest/ }).click();
    const review = panel.locator('#panelCaptures');
    // Cart and Lists show their own views; there the capture review stays as hidden action targets.
    const press = (name, root = review) => root.getByRole('button', { name, exact: true, includeHidden: true }).dispatchEvent('click');
    const choose = id => panel.locator('#panelWantsList').evaluate((node, value) => { node.value = value; node.dispatchEvent(new Event('change', { bubbles: true })); }, id);
    assert.equal(await review.isVisible(), false);
    assert.match(await review.innerText(), /30 cards/);
    assert.match(await review.innerText(), /12 parsed want rows/);
    const options = await panel.locator('#panelWantsList option').evaluateAll(nodes => nodes.map(n => ({ id: n.value, label: n.textContent })));
    const unread = options.find(o => /not read yet/.test(o.label));
    assert.ok(unread);
    assert.equal(options.filter(o => /not read yet/.test(o.label)).length, 12);
    await choose(unread.id);
    await panel.waitForFunction(id => document.querySelector('#panelCaptureReview')?.textContent.includes('Not read yet') && document.querySelector('#panelWantsList').value === id, unread.id);
    await press('Refresh selected list');
    assert.match(await review.innerText(), /Open the selected wants list/);
    await panel.waitForFunction(async ({ key, id }) => (await chrome.storage.local.get(key))[key]?.selectedListId === id, { key: KEY, id: unread.id });
    await wants.close();
    await panel.reload();
    await panel.waitForSelector('#panelHeader[aria-busy=false]');
    if (await panel.locator('#panelHome').isVisible()) await panel.getByRole('button', { name: /Cart Optimizer.*Find the cheapest/ }).click();
    await panel.waitForFunction(() => document.querySelectorAll('#panelWantsList option').length === 13);
    assert.equal(await panel.inputValue('#panelWantsList'), unread.id);
    await choose('90000001');
    await panel.waitForFunction(async key => (await chrome.storage.local.get(key))[key]?.selectedListId === '90000001', KEY);
    await worker.evaluate(async key => {
      const saved = (await chrome.storage.local.get(key))[key];
      saved.lists['90000001'].capture.capturedAt = new Date(Date.now() - 25 * 3600000).toISOString();
      await chrome.storage.local.set({ [key]: saved, cartforgeAddProgressV1: { sessionId: 'preserve-me' } });
    }, KEY);
    await panel.reload();
    await panel.waitForSelector('#panelHeader[aria-busy=false]');
    if (await panel.locator('#panelHome').isVisible()) await panel.getByRole('button', { name: /Cart Optimizer.*Find the cheapest/ }).click();
    await panel.waitForFunction(() => document.querySelectorAll('#panelWantsList option').length === 13);
    assert.match(await review.innerText(), /Older than 24 hours/);
    assert.match(await panel.locator('#panelCaptures > summary').innerText(), /Data older than 24 hours/);
    const newWants = await context.newPage();
    await newWants.goto(LIST);
    await panel.waitForFunction(() => !document.querySelector('#panelCaptureReview').textContent.includes('Older than 24 hours'));
    console.log('✓ open-page automatic capture, 13 lists, unread state, selection restart, stale warning, navigation refresh');

    const wizardPage = await context.newPage();
    await wizardPage.goto(WIZARD);
    const wizardId = await tabId(WIZARD);
    await panel.evaluate(({ id, url }) => { window.__activePage = { id, url }; }, { id: wizardId, url: WIZARD });
    await panel.evaluate(() => window.__fireActive());
    await panel.waitForFunction(() => document.querySelector('#panelPrimary').textContent === 'Read this Wizard result');
    await panel.locator('#panelPrimary').click();
    await panel.waitForFunction(() => document.querySelector('#panelPrimary').textContent === 'Use this cart →');
    assert.match(await panel.locator('#panelCartView').innerText(), /Wizard result read[.] 10 sellers and 30 cards[.]/);
    assert.deepEqual(await panel.locator('#panelCartView .stat .v').allInnerTexts(), ['30', '10', '€336.28']);
    assert.match(await review.textContent(), /€336[.]28/);
    assert.match(await review.textContent(), /Seller10/);
    assert.match(await review.textContent(), /Article \d+/);
    const quantities = panel.locator('#desiredCardsReview [data-card-qty]');
    await quantities.first().waitFor({ state: 'attached', timeout: 5000 });
    assert.equal(await quantities.evaluateAll(inputs => inputs.reduce((sum, input) => sum + input.valueAsNumber, 0)), 30);
    assert.match(await panel.locator('#cartInput').inputValue(), /wizard-capture/);
    assert.match(await review.innerText(), /trustee fees remain unknown/);
    await panel.bringToFront();
    await panel.locator('#panelPrimary').click({ timeout: 5000 });
    assert.equal(await panel.locator('#panelPrimary').innerText(), 'Read wants list');
    assert.equal(await panel.locator('#panelPrimary').isDisabled(), true);
    await panel.getByRole('button', { name: 'Continue without a wants list' }).click();
    // A list is selected, so Stock's primary button would start a real check: skip it here.
    await panel.getByRole('button', { name: 'Skip, plan with the cart only' }).click();
    await panel.waitForFunction(() => document.querySelector('#panelPrimary').textContent === 'Optimize your cart');
    await panel.locator('#panelPrimary').click({ timeout: 5000 });
    await panel.waitForFunction(() => document.querySelector('#optimizationSummary')?.textContent.includes('Known-cost subtotal'));
    const summary = await panel.locator('#optimizationSummary').innerText();
    assert.match(summary, /trustee fees are unknown/);
    assert.match(summary, /Savings are not calculated[.]/);
    assert.doesNotMatch(summary.replace('Savings are not calculated.', ''), /saves?\s+(?:€|EUR)|savings/i);
    assert.match(summary, /EUR 336\.28/);
    assert.match(summary, /Total copies: 30\b/);
    await panel.bringToFront();
    await press('Use selected list for required cards');
    await panel.waitForFunction(() => document.querySelector('#desiredCardsReview')?.textContent.includes('Want row'));
    assert.match(await review.innerText(), /needs review|Use the selected list/);
    assert.equal(await panel.locator('#desiredCardsReview .card-accordion').count(), 12);
    // Lists, read: the primary stays disabled until every flagged row is accepted.
    await panel.locator('#panelBack').click();
    const lists = panel.locator('#panelListsView'), accept = lists.locator('[data-accept-want]');
    await lists.getByText('12 wants · 30 copies').waitFor();
    let open = await accept.count();
    assert.ok(open > 0);
    for (; open > 0; open -= 1) {
      assert.equal(await panel.locator('#panelPrimary').isDisabled(), true);
      assert.equal(await panel.locator('#panelPrimaryNote').innerText(), `Review ${open} ${open === 1 ? 'card' : 'cards'} to continue`);
      await accept.first().click();
      await panel.waitForFunction(count => document.querySelectorAll('#panelListsView [data-accept-want]').length === count, open - 1);
    }
    assert.equal(await panel.locator('#panelPrimary').innerText(), 'Continue to seller stock →');
    await panel.locator('#panelPrimary').click({ timeout: 5000 });
    await review.waitFor({ state: 'visible' });
    assert.equal(await worker.evaluate(async () => (await chrome.storage.local.get('cartforgeAddProgressV1')).cartforgeAddProgressV1.sessionId), 'preserve-me');
    console.log('✓ Wizard import into optimizer, want quantities/restrictions, unknown trustee handling, cart and progress isolation');

    listHtml = '<html><body><h1>Login / changed markup</h1></body></html>';
    await newWants.reload();
    await panel.waitForFunction(() => document.querySelector('#panelCaptures').textContent.includes('Cardmarket page changed'));
    assert.match(await review.innerText(), /Previous captures are kept/);
    assert.equal(await worker.evaluate(async key => (await chrome.storage.local.get(key))[key].lists['90000001'].capture.data.cardCount, KEY), 30);
    listHtml = wantsHtml.replace('data-amount="1"', 'data-amount="?"');
    await newWants.reload();
    await panel.waitForFunction(() => document.querySelector('#panelCaptureReview').textContent.includes('Missing or unparsed quantity'));
    listHtml = wantsHtml;
    await newWants.reload();
    await panel.waitForFunction(() => !document.querySelector('#panelCaptureReview').textContent.includes('Missing or unparsed quantity'));
    wizardBody = '<html><h1>No results yet</h1></html>';
    await wizardPage.reload();
    await panel.bringToFront();
    await press('Read active Wizard');
    await panel.waitForFunction(() => document.querySelector('#panelCaptureReview').textContent.includes('Last unsuccessful read'));
    assert.equal(await worker.evaluate(async key => (await chrome.storage.local.get(key))[key].wizard.data.summary.total, KEY), 336.28);
    wizardBody = wizardHtml;
    await wizardPage.reload();
    await panel.bringToFront();
    await press('Read active Wizard');
    await panel.waitForFunction(() => !document.querySelector('#panelCaptureReview').textContent.includes('Last unsuccessful read'));
    console.log('✓ malformed pages, nested warnings, retained last good capture, explicit retry recovery');

    await panel.evaluate(() => {
      window.__realSet = chrome.storage.local.set.bind(chrome.storage.local);
      chrome.storage.local.set = async () => { throw new Error('test quota'); };
    });
    await choose(unread.id);
    await panel.waitForFunction(() => document.querySelector('#panelCaptures').textContent.includes('Could not save capture review'));
    await panel.evaluate(() => { chrome.storage.local.set = window.__realSet; });
    await panel.bringToFront();
    await press('Retry saving');
    await panel.waitForFunction(async ({ key, id }) => (await chrome.storage.local.get(key))[key]?.selectedListId === id, { key: KEY, id: unread.id });
    // The panel saves 400 ms after its last change; the next panel must not start from the older state.
    let savedState = null;
    for (let tries = 0; tries < 50 && !(savedState?.listsAccepted === true && savedState.openStep === ''); tries += 1) {
      await new Promise(resolve => setTimeout(resolve, 100));
      savedState = await worker.evaluate(async () => (await chrome.storage.local.get('kaikataPanelStateV1')).kaikataPanelStateV1?.state);
    }
    assert.equal(savedState?.openStep, '', 'the panel state is saved after storage works again');
    // A restore failure must not write an empty state over previous captures.
    const savedBeforeReadFailure = await worker.evaluate(async key => (await chrome.storage.local.get(key))[key], KEY);
    await newWants.close();
    const failedLoadPanel = await context.newPage();
    await failedLoadPanel.addInitScript(() => {
      if (location.protocol !== 'chrome-extension:') return;
      window.__realGet = chrome.storage.local.get.bind(chrome.storage.local);
      chrome.storage.local.get = key => key === 'kaikataPageCapturesV1'
        ? Promise.reject(new Error('test read failure')) : window.__realGet(key);
    });
    await failedLoadPanel.goto(`chrome-extension://${extId}/app/panel.html`);
    await failedLoadPanel.waitForSelector('#panelHeader[aria-busy=false]');
    if (await failedLoadPanel.locator('#panelHome').isVisible()) await failedLoadPanel.getByRole('button', { name: /Cart Optimizer.*Find the cheapest/ }).click();
    await failedLoadPanel.getByRole('alert').or(failedLoadPanel.locator('#panelCaptures')).filter({ hasText: 'Could not restore saved captures', visible: true }).first().waitFor();
    assert.equal(await failedLoadPanel.getByRole('button', { name: 'Read active Wizard', exact: true, includeHidden: true }).isDisabled(), true);
    assert.deepEqual(await worker.evaluate(async key => (await chrome.storage.local.get(key))[key], KEY), savedBeforeReadFailure);
    await failedLoadPanel.evaluate(() => { chrome.storage.local.get = window.__realGet; });
    await failedLoadPanel.getByRole('button', { name: /^(Try again|Retry loading)$/ }).first().click();
    await failedLoadPanel.waitForFunction(() => document.querySelectorAll('#panelWantsList option').length === 13);
    assert.equal(await failedLoadPanel.inputValue('#panelWantsList'), unread.id);
    await failedLoadPanel.close();
    const appTab = await context.newPage();
    await appTab.goto(`chrome-extension://${extId}/app/index.html`);
    await appTab.waitForSelector('#cartInput');
    assert.equal(await appTab.locator('#panelCaptures').count(), 0);
    assert.equal(requests, 0, 'capture adds no HTTP fetch/XHR');
    assert.deepEqual(errors, []);
    console.log('✓ save/restore failures and retries, standalone tab unchanged, no automatic requests or page errors');
  } catch (error) {
    // CI is the only place this runs: say what each open panel showed.
    for (const page of context.pages().filter(item => item.url().endsWith('/app/panel.html'))) {
      console.log('Panel diagnostic', JSON.stringify(await page.evaluate(async () => {
        const saved = (await chrome.storage.local.get('kaikataPanelStateV1')).kaikataPanelStateV1;
        const shown = node => Boolean(node?.getClientRects().length);
        return {
          savedAt: saved?.savedAt, openStep: saved?.state?.openStep, listsAccepted: saved?.state?.listsAccepted, wantsApplied: saved?.state?.wantsApplied?.listId,
          home: shown(document.querySelector('#panelHome')), steps: [...document.querySelectorAll('.seg')].map(node => [node.dataset.step, node.dataset.status, node.hasAttribute('aria-current')]),
          primary: document.querySelector('#panelPrimary')?.textContent, viewing: shown(document.querySelector('#panelViewing')),
          captures: [shown(document.querySelector('#panelCaptures')), document.querySelector('#panelCaptures')?.open],
          alerts: [...document.querySelectorAll('.alert')].filter(shown).map(node => node.textContent.slice(0, 120)),
          buttons: [...document.querySelectorAll('button')].filter(shown).map(node => `${node.textContent.slice(0, 40)}${node.matches(':disabled') ? ' (disabled)' : ''}`)
        };
      }).catch(reason => reason.message)));
    }
    throw error;
  } finally { await context.close(); fs.rmSync(profile, { recursive: true, force: true }); }
})().catch(error => { console.error(error); process.exitCode = 1; });
