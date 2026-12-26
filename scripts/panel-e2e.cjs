#!/usr/bin/env node
// CI end-to-end check of the side panel flow in real Chromium:
//   read cart → Cart screen → Plan with the seller check → use the plan → row marks on the cart tab → Apply: show and
//   add → remove → cart matches → KAIKATA adds and removes itself → reload → choose shipments and offers (panel-choices-steps.cjs), driven through the
//   step flow (one open step, one primary button).
//
//   node scripts/package-extension.mjs --no-zip && node scripts/panel-e2e.cjs
//
// The cart page is tests/fixtures/pages-2026-12/cart.html served as www.cardmarket.com (no
// network). Chromium cannot open the real side panel headless, so app/panel.html is opened as
// a tab and chrome.tabs.query is pinned to the cart tab, which is what the panel would see when
// the cart is the active tab. Everything else (content script, messaging, storage) is real.
const { chromium } = require("playwright");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { cartReady, createShots, editCart, plannedCuts } = require("./panel-e2e-tools.cjs");
const choiceSteps = require("./panel-choices-steps.cjs");

const ROOT = path.resolve(__dirname, "..");
const EXT = path.join(ROOT, "dist", "kaikata-extension");
const CART_URL = "https://www.cardmarket.com/en/Magic/ShoppingCart";
const display = (prefix) => ["none", "inline", "inline-block", "block", "flex", "inline-flex", "table", "table-cell"]
  .map((value) => `.d-${prefix}${value}{display:${value}!important}`).join("");
const BOOTSTRAP = [display(""), `@media (min-width:576px){${display("sm-")}}`, `@media (min-width:768px){${display("md-")}}`,
  `@media (min-width:992px){${display("lg-")}}`, ".collapse:not(.show),.modal,.dropdown-menu,.tooltip{display:none!important}"].join("\n");

const APP_CONTEXT_SPEC = fs.readFileSync(path.join(ROOT, 'src/panel-flow.mjs'), 'utf8')
  .match(/from "(\.\/app-context\.mjs\?v=[^"]+)"/)[1].replace('./', './src/');
const results = [];
const check = (name, ok, detail = "") => { results.push(ok); console.log(`${ok ? "✓" : "✗"} ${name}${ok ? "" : ` — ${detail}`}`); };

const shots = createShots(check);

(async () => {
  if (!fs.existsSync(path.join(EXT, "manifest.json"))) throw new Error("Run node scripts/package-extension.mjs --no-zip first.");
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "kaikata-e2e-"));
  const context = await chromium.launchPersistentContext(profile, {
    channel: "chromium",
    headless: true,
    viewport: { width: 1400, height: 1000 },
    args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`, '--host-resolver-rules=MAP * ~NOTFOUND']
  });
  try {
    let worker = context.serviceWorkers()[0] || await context.waitForEvent("serviceworker");
    const extId = new URL(worker.url()).host;
    const html = fs.readFileSync(path.join(ROOT, "tests/fixtures/pages-2026-12/cart.html"), "utf8").replace("</head>", `<style>${BOOTSTRAP}</style></head>`);
    let health = process.env.E2E_BROKEN ? html.replace(/<section id="seller/g, '<section id="vendor') : html;
    // Seller stock pages: two offers for cards outside the cart. Everything else is the cart page.
    const stockRequests = [];
    // Seller06 also sells the card that this script adds to the plan. The user's press takes one copy of it.
    const solRing = { shown: 0, left: 3 }, press = `document.addEventListener('submit', (event) => { event.preventDefault(); setTimeout(() => {
      const count = document.querySelector('#stockRow1 .item-count'), badge = document.querySelector('#cart span'), copies = Number(document.querySelector('#stockRow1 select').value);
      fetch('/en/Magic/PressSeen?copies=' + copies);
      count.textContent = Number(count.textContent) - copies; badge.textContent = Number(badge.textContent) + copies; document.querySelector('#cart b').textContent = (Number(badge.textContent) * 10) + ',00 €';
    }, 30); });`;
    const solRingPage = () => `<html><body><a id="cart"><span class="main-nav-badge">30</span> <b>1,00 €</b></a><script>${press}</script><h1>Seller06 Singles</h1><span>1 Hits</span><span>Page 1 of 1</span>
      <div class="article-row" id="stockRow1"><div class="col-sellerProductInfo"><a href="/en/Magic/Products/Singles/Test/Sol-Ring">Sol Ring</a><a class="article-condition"><span class="badge">EX</span></a></div>
      <div class="col-offer"><span class="color-primary">1,50 €</span><div class="amount-container"><span class="item-count">${solRing.left}</span></div>
      <select name="amount[1]" form="BuyAllForm"><option value="1">1</option><option value="2">2</option><option value="3">3</option></select>
      <form data-ajax-action="ShoppingCart_Add_AddArticlesFromUserOffers"><button type="submit" data-id-amount="1">Put in cart</button></form></div></div></body></html>`;
    const stockPage = (seller) => `<html><body><h1>${seller}'s Articles on My Wants List</h1><span>2 Hits</span><span>Page 1 of 1</span>${[1, 2].map((n) => {
      const id = Number(seller.replace(/\D/g, "")) * 10 + n;
      return `<div class="article-row" id="stockRow${id}"><div class="col-sellerProductInfo"><a href="/en/Magic/Products/Singles/Test/Stock-Card-${n}">Stock Card ${n}</a></div><div class="col-offer"><span class="color-primary">1,00 €</span><span class="item-count">1</span></div></div>`;
    }).join("")}</body></html>`;
    // What reached the server: copies added on Seller06's page, articles removed on the cart page. onAdd and onRemove
    // change the cart that is served next; the page answers a removal by loading again.
    const changes = { added: [], removed: [] };
    let onAdd = async () => {}, onRemove = async () => {};
    await context.route("https://www.cardmarket.com/**", async (route) => {
      const copies = new URL(route.request().url()).searchParams.get("copies");
      if (copies) { changes.added.push(Number(copies)); await onAdd(Number(copies)); return route.fulfill({ status: 200, body: "" }); }
      if (route.request().method() === "POST") {
        const form = new URLSearchParams(route.request().postData() || ""), id = form.get("idArticle");
        changes.removed.push(id); await onRemove(id, Number(form.get(`amount-${id}`)) || 1);
      }
      const single = new URL(route.request().url()).searchParams.get("name");
      if (single) { solRing.shown += 1; return route.fulfill({ status: 200, contentType: "text/html; charset=utf-8", body: solRingPage() }); }
      const seller = decodeURIComponent(new URL(route.request().url()).pathname.match(/\/Users\/([^/]+)\/Offers\/Singles$/)?.[1] || "");
      if (seller) stockRequests.push(seller);
      return route.fulfill({ status: 200, contentType: "text/html", body: seller ? stockPage(seller) : health });
    });

    const cart = await context.newPage();
    await cart.goto(CART_URL);
    await cartReady(worker);
    check("nothing is added to the cart page without a plan", await cart.locator('[id^="cartforge"], [data-cartforge-mark], [data-cartforge-badge]').count() === 0);
    const cartTabId = await worker.evaluate(async () => (await chrome.tabs.query({ url: "https://www.cardmarket.com/*" }))[0].id);

    const openPanel = async ({ stay = false } = {}) => {
      const panel = await context.newPage();
      await panel.addInitScript(({ id, url }) => {
        if (!location.protocol.startsWith("chrome-extension")) return;
        // The pinned "active tab"; a test moves it by setting window.__activeUrl and calling __fireActive().
        window.__activeUrl = url;
        chrome.tabs.query = async () => [{ id, url: window.__activeUrl, active: true }];
        const listeners = [];
        chrome.tabs.onActivated.addListener = (fn) => listeners.push(fn);
        window.__fireActive = () => listeners.forEach((fn) => fn());
      }, { id: cartTabId, url: CART_URL });
      panel.on('dialog', async dialog => { check('no native confirm or alert', false, dialog.message()); await dialog.dismiss(); });
      panel.on("pageerror", (e) => console.log("panel page error:", e.message));
      await panel.goto(`chrome-extension://${extId}/app/panel.html`);
      await panel.waitForSelector("#panelHeader[aria-busy=false]", { timeout: 10000 });
      if (!stay) await panel.getByRole('button', { name: /Cart Optimizer/ }).click();
      return panel;
    };

    let panel = await openPanel();
    await panel.waitForFunction(() => document.querySelector("#panelPageType").textContent === "Cart");
    check("panel shows the page type (Cart)", true);
    check("panel surface class", await panel.evaluate(() => document.body.classList.contains("surface-panel")));

    if (process.env.E2E_BROKEN) {
      await panel.click("#panelPrimary");
      await panel.waitForFunction(() => /Cardmarket page changed/.test(document.querySelector("#panelCartView .x-need")?.textContent || ""), null, { timeout: 10000 });
      check("changed page is reported, nothing imported", (await panel.inputValue("#cartInput")) === "");
      console.log(await panel.locator("#panelCartView .x-need").innerText());
    } else {
      await panel.setViewportSize({ width: 420, height: 900 });
      const openSteps = () => panel.evaluate(() => [...document.querySelectorAll(".step-card:not([hidden]) .step-body:not([hidden])")].map((body) => body.parentElement.dataset.step));
      const visibleCards = () => panel.evaluate(() => [...document.querySelectorAll(".step-card:not([hidden])")].map((card) => card.dataset.step));
      const primary = () => "#panelPrimary";
      const segments = () => panel.evaluate(() => [...document.querySelectorAll('.seg')].map(node => `${node.textContent}:${node.dataset.status}`));
      const waitOpen = async (id) => {
        try {
          await panel.waitForFunction((step) => document.querySelector(`.step-card[data-step="${step}"]:not([hidden]) .step-body:not([hidden])`), id, { timeout: 15000 });
        } catch (error) {
          console.log('Panel navigation diagnostic', await panel.evaluate(() => ({
            open: [...document.querySelectorAll('.step-card:not([hidden])')].map(node => node.dataset.step),
            primary: document.querySelector('#panelPrimary')?.textContent,
            segments: [...document.querySelectorAll('.seg')].map(node => [node.dataset.stage, node.dataset.status])
          })));
          throw error;
        }
      };

      check('panel background has no transition', await panel.evaluate(() => getComputedStyle(document.body).transitionDuration === '0s'));
      await panel.getByRole('button', { name: 'Home', exact: true }).click();
      check('the Home button opens Home', await panel.locator('#panelHome').isVisible());
      check('disabled Price Guide has no chevron', await panel.locator('.tile[aria-disabled="true"] .chev').count() === 0);
      check('no cart: ready for this page, nothing to start over', /Ready for this page/.test(await panel.locator('.tile').first().innerText()) && await panel.locator('#panelReset').isHidden());
      for (const width of [360, 420]) {
        await panel.setViewportSize({ width, height: 900 });
        const heights = await panel.locator('.tile').evaluateAll(tiles => tiles.map(tile => Math.round(tile.getBoundingClientRect().height)));
        check(`three tiles of one height at ${width} px`, heights.length === 3 && new Set(heights).size === 1, JSON.stringify(heights));
      }
      await shots(panel, 'home');
      // The seller row keeps its columns whatever the name, marks and amounts are.
      for (const width of [360, 420]) {
        await panel.setViewportSize({ width, height: 900 });
        const off = await panel.evaluate(async () => {
          const source = await (await fetch('src/panel-flow.mjs')).text();
          const { sellerRow, rowMark } = await import(new URL(source.match(/\.\/(panel-view\.mjs[^"]*)/)[1], new URL('src/', location.href)));
          const box = document.createElement('div');
          box.append(...[['Shop', [], '€1.15', '€7.81'], ['A-seller-with-a-very-long-name-that-never-fits-anywhere', [rowMark('partial')], '€13.95', '€142.32'], ['Another-very-long-seller-name-that-is-cut', [rowMark('saved')], '', '+€0.39']]
            .map(([name, marks, shipping, total], index) => sellerRow({ key: `t${index}`, name, country: 'Germany', marks, shipping, total, body: [document.createElement('p')] })));
          document.querySelector('#panelHome').prepend(box);
          const lines = [...box.querySelectorAll('.s-line')], rights = selector => lines.map(line => Math.round(line.querySelector(selector).getBoundingClientRect().right));
          const problems = ['.s-total', '.more'].filter(selector => new Set(rights(selector)).size !== 1);
          if (lines.some(line => line.querySelector('.s-name').getBoundingClientRect().right > line.querySelector('.s-marks').getBoundingClientRect().left)) problems.push('name runs into the marks');
          if (lines.some(line => line.scrollWidth > line.clientWidth || line.getBoundingClientRect().height !== 44)) problems.push('row grows');
          if (document.documentElement.scrollWidth > innerWidth) problems.push('scrolls sideways');
          if (![...box.querySelectorAll('img')].length) problems.push('no flags');
          await Promise.all([...box.querySelectorAll('img')].map(img => img.decode().catch(() => problems.push('flag does not load'))));
          box.remove();
          return problems;
        });
        check(`long seller names keep every column in place at ${width} px`, !off.length, off.join(', '));
      }
      await panel.getByRole('button', { name: /Cart Optimizer/ }).click();
      check("cart step is open first", JSON.stringify(await openSteps()) === '["cart"]', JSON.stringify(await openSteps()));
      const cartView = panel.locator("#panelCartView");
      check("empty cart: Wizard first, then cart", JSON.stringify(await cartView.locator(".x-opt b").allInnerTexts()) === '["On a wants list","Already in your cart"]');
      check("the open page is marked", /Open$/.test((await cartView.locator('[data-source="cart"]').innerText()).trim()) && await cartView.locator('[data-source="wizard"] a').count() === 1);
      check("primary reads this cart", await panel.locator("#panelPrimary").innerText() === "Read this cart");
      await panel.evaluate(() => { window.__activeUrl = "https://www.cardmarket.com/en/Magic"; window.__fireActive(); });
      await panel.waitForFunction(() => document.querySelector("#panelPrimary").disabled);
      check("other page: disabled with a reason", await panel.locator("#panelPrimaryNote").innerText() === "First open one of the two pages");
      await panel.evaluate((url) => { window.__activeUrl = url; window.__fireActive(); }, CART_URL);
      await panel.waitForFunction(() => !document.querySelector("#panelPrimary").disabled);
      // Reads the cart and checks it: the read cart stays open until the wants list is read or left out.
      const readAndUse = async () => {
        await panel.click("#panelPrimary");
        await panel.waitForFunction(() => document.querySelector("#panelPrimary").textContent === "Read this wants list", null, { timeout: 10000 });
      };
      await readAndUse();
      check("Read cart imported the cart", (await panel.inputValue("#cartInput")).length > 100);
      // The fixture payload must be what the real content script reads from the page.
      const details = (text) => JSON.stringify(JSON.parse(text.slice(text.indexOf("{"))).sellers.flatMap((seller) => seller.items)
        .map(({ articleId, language, foil, signed, altered, extras }) => ({ articleId, language, foil, signed, altered, extras })));
      const readDetails = details(await panel.inputValue("#cartInput"));
      check("language and extras are read from the cart rows", /"language":"English","foil":true/.test(readDetails)
        && readDetails === details(fs.readFileSync(path.join(ROOT, "tests/fixtures/real-cart-2026-12.txt"), "utf8")), readDetails);
      const cartScreen = (await cartView.innerText()).replace(/\s+/g, " ");
      check("read cart: one key number, the source and the folds", /€336\.53 .*10 your cart now,? shipments/.test(cartScreen) || /€336\.53/.test(cartScreen) && /your cart now/.test(cartScreen) && /Who your cart buys from 10 sellers, with prices and shipping/.test(cartScreen), cartScreen);
      check("no wants list yet: the choice stands there and the button waits", /One more thing: your wants list/.test(cartScreen) && await panel.locator("#panelPrimary").isDisabled()
        && await panel.locator("#panelPrimaryNote").innerText() === "First open your wants list", cartScreen);
      check("only current step is shown", JSON.stringify(await visibleCards()) === '["cart"]', JSON.stringify(await visibleCards()));
      await shots(panel, 'step-1-cart');
      check('three steps on top, the first one current', JSON.stringify(await segments()) === '["Cart:current","Plan:upcoming","Apply:upcoming"]', JSON.stringify(await segments()));
      await panel.locator('.seg[data-stage="apply"]').dispatchEvent('click');
      check('a later step does not open', JSON.stringify(await openSteps()) === '["cart"]');
      const cartBefore = await panel.inputValue("#cartInput");
      await panel.getByRole("button", { name: "Go on without a list" }).click();
      await waitOpen("plan");
      let planView, applyView, skip;
      const locate = () => { [planView, applyView, skip] = ['#panelPlanView', '#panelApplyView', '#panelSkip'].map((id) => panel.locator(id)); };
      locate();
      const planScreen = async () => (await planView.innerText()).replace(/\s+/g, ' ');
      const primaryIs = (label, enabled = true) => panel.waitForFunction(({ label, enabled }) => {
        const node = document.querySelector('#panelPrimary');
        return node.textContent === label && node.disabled !== enabled;
      }, { label, enabled }, { timeout: 20000 });
      // Shipping stands in one centered column, and all rows together are the key number.
      const sellerColumns = async (name) => {
        for (const width of [360, 420]) {
          await panel.setViewportSize({ width, height: 900 });
          const found = await planView.evaluate((view) => {
            const visible = [...view.querySelectorAll('.s-ship')].filter((node) => node.getClientRects().length && node.textContent.trim());
            const middle = (node) => { const range = document.createRange(); range.selectNodeContents([...node.querySelectorAll('*')].find((one) => !one.matches('.sr-only')) || [...node.childNodes].at(-1)); const box = range.getBoundingClientRect(); return (box.left + box.right) / 2; };
            const middles = visible.map(middle), cents = (text) => Math.round(Number(text.replace(/[^\d.]/g, '')) * 100);
            const rows = [...view.querySelectorAll('.s-row')].filter((row) => row.querySelector('.s-ship').textContent.trim());
            return { rows: rows.length, off: Math.max(...middles) - Math.min(...middles), sum: rows.reduce((sum, row) => sum + cents(row.querySelector('.s-total').textContent), 0),
              total: cents(view.querySelector('.p-key b, .p-key .p-num, .p-key').textContent.match(/\d+\.\d\d/)[0]) };
          });
          check(`${name}: shipping centered in one column at ${width} px, rows add up to the total`, found.rows > 0 && found.off <= 1.5 && found.sum === found.total, JSON.stringify(found));
        }
      };
      const beforeCheck = await planScreen();
      check('before the search: the cart as it is', /^€336\.53 your cart now/.test(beforeCheck) && /Can this order get cheaper\?.*Your cart’s 10 sellers.*Your cart now shipping total/.test(beforeCheck) && !/ less than/.test(beforeCheck), beforeCheck);
      await primaryIs('Find a cheaper way', false);
      check('without a wants list the check waits and says why', await panel.locator('#panelPrimaryNote').innerText() === 'Read your wants list in Cart first' && await skip.innerText() === 'Skip and keep my cart' && await skip.isEnabled());
      await sellerColumns('before the check');
      await panel.click('#panelBack');
      await waitOpen("cart");
      check("reopened cart step is the only open step", JSON.stringify(await openSteps()) === '["cart"]');
      await panel.click('#panelPrimary');
      await waitOpen("plan");
      check("reopening kept the cart", (await panel.inputValue("#cartInput")) === cartBefore);

      // The seller check runs on the Plan screen, and the plan follows its end without another press.
      const stockCount = (text) => panel.waitForFunction((expected) => document.querySelector("#panelPlanView .p-search")?.textContent.includes(expected), text, { timeout: 20000 });
      const planReady = () => primaryIs('Use this plan');
      await panel.evaluate(async () => {
        const capturedAt = new Date(Date.now() - 2 * 3600000).toISOString();
        await chrome.storage.local.set({
          kaikataPageCapturesV1: { ...(await chrome.storage.local.get("kaikataPageCapturesV1")).kaikataPageCapturesV1, selectedListId: "90000001" },
          cartforgeCandidatesV1: { elsewhere: { sellerName: "Elsewhere", sellerCountry: "Germany", wantsListId: "90000001", capturedAt, complete: true, hits: 1,
            offers: [{ idArticle: "1", sellerName: "Elsewhere", cardName: "Stock Card 1", price: 1, available: 1, wantsListId: "90000001", capturedAt }] } }
        });
        window.dispatchEvent(new Event("kaikata-seller-stock-context-changed"));
      });
      await primaryIs('Find a cheaper way');
      check('the search says what it reads, how long it takes and that it buys nothing', /Takes about \d( to \d)? min .*It only reads pages and buys nothing/.test(await planScreen()), await planScreen());
      await shots(panel, 'step-2-plan-before');
      await panel.click("#panelPrimary");
      await stockCount("1 of 10");
      check("first finished seller: the run goes on, nothing can be confirmed yet", await planView.getByRole('button', { name: 'Stop' }).count() === 1 && await panel.locator('#panelPrimary').isDisabled() && await skip.isHidden(), await planScreen());
      await shots(panel, 'step-2-plan-running');
      await stockCount("2 of 10");
      await planView.getByRole('button', { name: 'Stop' }).click();
      await planReady();
      const stopped = await planScreen();
      check("stopping shows the plan with what was read", /Only 3 of 11 sellers compared/.test(stopped) && /Continue comparing/.test(stopped) && await planView.locator('.x-need').count() === 0 && /^You stopped\./.test(await panel.locator('#panelToast').innerText()), stopped);
      await planView.locator('[data-key="plan-rest"] > summary').click();
      check('stock from an earlier check shows its age', /Read 2 h ago/.test(await planView.locator('[data-key="plan-rest"]').textContent()));
      await sellerColumns('stopped check');
      const firstSeller = planView.locator('.s-row', { hasText: 'Seller01' }).first();
      await firstSeller.locator('summary').click();
      const offers = (await firstSeller.innerText()).replace(/\s+/g, ' ');
      check('an opened seller: the planned cards, then the other offers with their reason', /In your plan .*Kept.*Other offers Stock Card 1 €1\.00.*Not in your cart/.test(offers), offers);
      await shots(panel, 'step-2-plan-stopped');
      await firstSeller.locator('summary').click();
      const readBefore = [...stockRequests];
      await planView.getByRole("button", { name: "Continue comparing" }).click();
      await panel.waitForFunction(() => /[3-9] of 10/.test(document.querySelector('#panelPlanView .p-search .x-row .x-value')?.textContent) && document.querySelector('#panelPlanView [role="progressbar"]'), null, { timeout: 20000 });
      check("checked sellers are not read again", stockRequests.length > readBefore.length && stockRequests.slice(readBefore.length).every((seller) => !readBefore.includes(seller)), JSON.stringify(stockRequests));
      // A panel closed during a run opens on the same run.
      await panel.waitForTimeout(700);
      await panel.close();
      panel = await openPanel();
      await panel.setViewportSize({ width: 420, height: 900 });
      locate();
      await waitOpen('plan');
      await planView.getByRole('button', { name: 'Stop' }).waitFor({ timeout: 15000 });
      check('a reload during a check follows it on Plan', JSON.stringify(await openSteps()) === '["plan"]');
      await planView.getByRole('button', { name: 'Stop' }).click();
      await planReady();
      check('the followed search ends in the plan too', /sellers compared/.test(await planScreen()), await planScreen());
      const sameTotal = await panel.locator('#panelPlanView .p-key').innerText();
      await panel.waitForTimeout(700);
      await panel.close();
      panel = await openPanel();
      await panel.setViewportSize({ width: 420, height: 900 });
      locate();
      await waitOpen('plan');
      await planReady();
      check('cart → check → plan → reload: the same plan', await panel.locator('#panelPlanView .p-key').innerText() === sameTotal, await panel.locator('#panelPlanView .p-key').innerText());

      // Without the check: only the cart counts, also when stock was read before or arrives later.
      await panel.evaluate(async (spec) => {
        await chrome.storage.local.remove(["cartforgeCandidatesV1", "kaikataPageCapturesV1"]);
        const { state, ui } = await import(spec);
        state.candidateSellers = []; ui.render();
        window.dispatchEvent(new Event("kaikata-seller-stock-context-changed"));
      }, APP_CONTEXT_SPEC);
      await panel.click('#panelReset');
      await waitOpen('cart');
      await readAndUse();
      await panel.getByRole("button", { name: "Go on without a list" }).click();
      await waitOpen("plan");
      await skip.click();
      await planReady();
      check('skipping makes the plan from the cart only', /Not compared with other sellers/.test(await planScreen()), await planScreen());
      await panel.evaluate(async spec => {
        const { state, ui } = await import(spec);
        state.candidateSellers = [{ sellerName: 'Seller06', offers: [], capturedAt: new Date().toISOString() }]; ui.render();
      }, APP_CONTEXT_SPEC);
      check('stock that arrives later does not move the flow', JSON.stringify(await openSteps()) === '["plan"]' && /Not compared with other sellers/.test(await planScreen()));
      await panel.click('#panelBack'); await waitOpen('cart');
      let quantity = panel.locator('#panelCartView [data-panel-qty]').first();
      const setQuantity = async value => { await quantity.fill(String(value)); await quantity.dispatchEvent('change'); };
      const listsReadOnly = async () => await panel.locator('#panelCartView .qty').count() > 0 && await panel.locator('#panelCartView input').count() === 0;
      const originalQuantity = Number(await quantity.inputValue());
      const editedCard = await quantity.getAttribute('data-panel-qty');
      await setQuantity(originalQuantity + 1);
      check('Plan → Back allows quantity +', Number(await quantity.inputValue()) === originalQuantity + 1
        && await panel.evaluate(async ({ spec, card }) => (await import(spec)).state.desiredQuantityByCard[card], { spec: APP_CONTEXT_SPEC, card: editedCard }) === originalQuantity + 1);
      await setQuantity(originalQuantity);
      await panel.click('#panelPrimary'); await waitOpen('plan');
      check('continuing from editable Cart re-derives Plan', true);
      await panel.click('.seg[data-stage="cart"]'); await waitOpen('cart');
      check('segments still reopen read-only before confirmation', await listsReadOnly());
      await panel.click('#panelPrimary'); await waitOpen('plan');
      await panel.evaluate(async spec => { const { state, ui } = await import(spec); state.candidateSellers = []; ui.render(); }, APP_CONTEXT_SPEC);
      await planReady();
      const planText = (await planView.innerText()).replace(/\s+/g, ' ');
      // One copy per card is wanted: the 18 copies left out are no saving.
      check('plan: total, no saving from copies left out, the seller rows', /^€328\.74 same as your cart the sum 10 shipments/.test(planText) && /Buy from \d+ sellers/.test(planText), planText);
      await planView.locator('[data-key="plan-sums"]').click();
      check('the sum: what the plan costs, and the same cards now', /Your plan €328\.74 Your cart now €\d+\.\d\d without the 18 copies you left out −€\d+\.\d\d Same cards there €328\.74/.test(await planScreen()), await planScreen());
      await planView.locator('[data-key="plan-sums"]').click();
      check('plan: not called confirmed before the click', !/Confirmed/.test(planText), planText);
      check('plan: nothing technical is open', await planView.locator('details[open]:not([data-key="plan-rest"])').count() === 0);
      check('plan: says what comes next', /Next: put these cards in your cart/.test(await panel.locator('#panelPrimaryNote').innerText()));
      check('the old result views are not visible', await panel.locator('#summarySection, #notesPanel, #recommendationSection, #advancedSection').evaluateAll(nodes => nodes.every(node => !node.getClientRects().length)));
      await shots(panel, 'step-2-plan');
      // Copies the newest reading does not show: the saving is a warning, not a promise.
      const unsure = (copies) => panel.evaluate(async ({ spec, copies }) => { const { state, ui } = await import(spec); Object.assign(state.optimizationResult, { unshownCopies: copies, savings: copies.length ? 3 : 0 }); ui.render(); }, { spec: APP_CONTEXT_SPEC, copies });
      await unsure([{ cardName: 'Sol Ring', sellerName: 'Seller02', quantity: 2, shown: 1, where: 'page' }]);
      check('an uncertain saving is not green and names the reason', await planView.locator('.p-save').count() === 0 && /less, if 1 copy is still there/.test(await planScreen()) && /Sol Ring may be sold/.test(await planScreen()), await planScreen());
      await shots(panel, 'step-2-plan-unsure');
      await unsure([]);
      const shownTotal = (await panel.locator('#panelPlanView .p-key').innerText()).match(/€\d+\.\d\d/)[0];
      await panel.click(primary("plan"));
      await waitOpen("apply");
      const storedPlan = () => worker.evaluate(async () => (await chrome.storage.local.get('cartforgeConfirmedPlanV3')).cartforgeConfirmedPlanV3?.plan);
      const confirmedPlan = await storedPlan();
      check('screen and confirmed plan show the same total', shownTotal === `€${confirmedPlan.totals.selectedTotal.toFixed(2)}`, `${shownTotal} / ${confirmedPlan.totals.selectedTotal}`);
      check("a used plan opens Apply", JSON.stringify(await openSteps()) === '["apply"]', JSON.stringify(await openSteps()));
      const market = () => context.pages().filter((p) => p.url().startsWith("https://www.cardmarket.com")).length;
      check("using a plan opens no tab", market() === 1, String(market()));
      await cart.waitForSelector("[data-cartforge-mark]", { timeout: 15000 });
      check("row marks appear on the open cart tab", await cart.locator("[data-cartforge-mark]").count() > 0);
      const applyText = async () => (await applyView.innerText()).replace(/\s+/g, ' ');
      await applyView.getByText('Not needed any more').waitFor();
      check('nothing to add: the removals are next, and the cart page is open', /^0 of \d+ old cards? removed .*you no longer need.*Not needed any more/.test(await applyText()) && /^Remove \d+ cards? for me$/.test(await panel.locator('#panelPrimary').innerText()), await applyText());

      // A stored plan that adds a card at Seller06 (added to the real plan, same cart fingerprint).
      await worker.evaluate(async () => {
        const key = "cartforgeConfirmedPlanV3";
        const stored = (await chrome.storage.local.get(key))[key];
        const { sellerIndex } = stored.plan.sellers.find((seller) => seller.sellerDisplayName === "Seller06");
        stored.plan.rows.push({ rowId: "add-1", sellerDisplayName: "Seller06", sellerIndex, decision: "add", cardName: "Sol Ring", addQuantity: 2, selectedQuantity: 2, quantity: 0, condition: "Excellent", language: "English", unitPrice: 1.5, articleId: "1", wantsListId: "1" });
        await chrome.storage.local.set({ [key]: stored });
      });
      const goTo = (url) => panel.evaluate((next) => { window.__activeUrl = next; window.__fireActive(); }, url);
      await primaryIs('Add 1 card for me');
      check('first what KAIKATA would do, nothing to press at the cards', /0 of 1 new card in your cart .*KAIKATA can fill your cart for you Takes about 1 min.*It never pays/.test(await applyText()) && await applyView.locator('.c-row .btn').count() === 0, await applyText());
      await shots(panel, 'step-3-apply-offer');
      await panel.click('#panelSkip'); // "I add it myself"
      await primaryIs('Check my cart');
      const show = (name) => applyView.locator('.c-row', { hasText: name }).getByRole('button', { name: /^Show/ });
      const cutNames = confirmedPlan.rows.filter((row) => row.decision !== 'add' && row.selectedQuantity < row.quantity).map((row) => row.cardName);
      check('removals wait for the new card', /Add the cards yourself.*Your cards.*you no longer need They leave your cart once the new ones are in/.test(await applyText()) && await applyView.locator('.c-row .btn:enabled').count() === 1, await applyText());
      await shots(panel, 'step-3-apply-cart');
      const [own] = await Promise.all([context.waitForEvent('page'), show('Sol Ring').click()]);
      await applyView.getByText('Page open').waitFor();
      check('Show opens the filtered page in one new tab', /\/Users\/Seller06\/Offers\/Singles\?name=Sol%20Ring&idLanguages=1&condition=3&sortBy=name_asc$/.test(own.url()) && market() === 2, own.url());
      check('the row is marked, KAIKATA pressed nothing', await own.getByText('Add ×2').count() === 1 && await own.locator('#cart span').innerText() === '30');
      await goTo(own.url());
      await primaryIs('Check my cart');
      await own.locator('button[type=submit]').click();
      await applyView.getByText('1 of 2 in your cart').waitFor();
      check('one copy arrived, one is left', await own.getByText('Add ×1').count() === 1 && !/In cart/.test(await applyText()), await applyText());
      await shots(panel, 'step-3-apply-part');
      await own.waitForTimeout(100);
      await own.locator('button[type=submit]').click();
      await applyView.getByText('In cart').waitFor({ state: 'attached' });
      const removeLabel = (count) => (count ? `Remove ${count} ${count === 1 ? 'card' : 'cards'} for me` : 'Read cart again');
      await applyView.getByText('Not needed any more').waitFor();
      check('all new cards are in: now the removals', await applyView.locator('.c-row .btn:enabled').count() === cutNames.length, await applyText());
      check('one tab was used again', market() === 2 && solRing.shown === 1, `${market()} ${solRing.shown}`);

      // The cart page: half of the removals and a card the plan does not know, then exactly the plan.
      const cuts = plannedCuts(confirmedPlan), added = { seller: 'Seller06', from: '2226977109', id: '1', name: 'Sol Ring', price: 1.5, amount: 2 };
      const first = [...cuts.remove, ...Object.keys(cuts.amount)][0];
      const setCart = async (edit) => { health = await editCart(cart, html, edit); };
      const cartIs = async (edit) => { await setCart(edit); await own.reload(); await cartReady(worker); };
      await setCart({ remove: cuts.remove.filter((id) => id === first), amount: first in cuts.amount ? { [first]: cuts.amount[first] } : {},
        add: [added, { seller: 'Seller01', from: '2226977109', id: '777', name: 'Black Lotus', price: 3 }] });
      await panel.click('#panelPrimary'); // "Check my cart"
      await applyView.getByText('1 card in your cart is not in this plan').waitFor();
      check('the cart opens in the same tab', own.url() === CART_URL && market() === 2);
      await goTo(CART_URL);
      if (cutNames.length > 1) await applyView.getByText(`of ${cutNames.length}`).first().waitFor();
      await panel.click('#panelSkip'); // "Let KAIKATA remove them instead"
      await primaryIs(removeLabel(cutNames.length - 1));
      const partial = await applyText();
      check('an unknown card is named, and nothing matches yet', /Black Lotus/.test(partial) && !/Your cart is ready/.test(partial) && await applyView.getByRole('button', { name: 'Use this cart for a new plan' }).count() === 1, partial);
      check('reading the cart kept the plan', (await storedPlan()).optimizationSessionId === confirmedPlan.optimizationSessionId);
      await shots(panel, 'step-3-apply-remove');
      const good = health;
      health = html.replace(/<section id="seller/g, '<section id="vendor'); await own.reload();
      await applyView.getByText('The cart page could not be read', { exact: true }).waitFor();
      check('an unreadable cart page is an error, not done', !/Your cart is ready/.test(await applyText()), await applyText());
      health = good;
      await cartIs({ ...cuts, add: [added] });
      await applyView.getByText('Your cart is ready').waitFor({ timeout: 10000 });
      await primaryIs('Check out on Cardmarket');
      check('exactly the planned cart is the end', /€\d+\.\d\d same as your cart/.test(await applyText()) && await panel.locator('#panelPrimaryNote').innerText() === 'You pay there. KAIKATA never does.' && (await storedPlan()).optimizationSessionId === confirmedPlan.optimizationSessionId, await applyText());
      await shots(panel, 'step-3-apply-done');
      await panel.click('#panelPrimary');
      await panel.waitForTimeout(500);
      check('Check out opens the cart page, not a checkout', own.url() === CART_URL && market() === 2, own.url());
      const desiredNow = () => panel.evaluate(async (spec) => JSON.stringify((await import(spec)).state.desiredQuantityByCard), APP_CONTEXT_SPEC);
      const desiredBefore = await desiredNow();
      await panel.waitForTimeout(800); await panel.close();
      panel = await openPanel({ stay: true }); locate();
      check('a saved cart: the panel opens on Home', await panel.locator('#panelHome').isVisible() && !await panel.locator('#optimizerView').isVisible());
      await panel.waitForFunction(() => /Plan done/.test(document.querySelector('.tile').textContent), null, { timeout: 15000 });
      check('the finished plan survives a reload', true);
      await panel.getByRole('button', { name: /Cart Optimizer/ }).click();
      await applyView.getByText('Your cart is ready').waitFor();
      check('quantities and plan are intact after the reload', await desiredNow() === desiredBefore && (await storedPlan()).optimizationSessionId === confirmedPlan.optimizationSessionId);
      health = html; await own.reload();
      await applyView.getByText('You finished this plan.').waitFor({ timeout: 10000 });
      check('a cart that changes afterwards is not done any more', !/Your cart is ready/.test(await applyText()));
      await own.close();
      await primaryIs('Add 1 card for me');
      check('the cart page is newer than the seller page: the card is asked for again', (await panel.evaluate(async () => (await chrome.storage.local.get('cartforgeAddProgressV1')).cartforgeAddProgressV1.quantities['1'])) === 0);

      // KAIKATA adds the open card itself. First the question; "Not now" changes nothing and opens nothing.
      const ask = panel.locator('.press-ask'), idle = () => panel.waitForFunction(() => !['Stop', 'Stopping…'].includes(document.querySelector('#panelPrimary').textContent), null, { timeout: 90000 });
      const consent = () => worker.evaluate(async () => (await chrome.storage.local.get('kaikataCartPressV1')).kaikataCartPressV1);
      changes.added.length = 0;
      await panel.click('#panelPrimary'); await ask.waitFor();
      const question = (await ask.innerText()).replace(/\s+/g, ' ');
      check('before anything changes, the panel says what will happen', /Put 1 card \(2 copies\) in your real cart\?/.test(question) && /buys nothing, you pay on Cardmarket yourself/.test(question) && /may suspend accounts/.test(question), question);
      check('the focus is on "Not now", and the other buttons are gone', await panel.evaluate(() => document.activeElement.textContent) === 'Not now' && !await panel.locator('#panelPrimary').isVisible());
      await shots(panel, 'step-3-apply-question');
      await panel.keyboard.press('Escape');
      check('Escape changes nothing', await ask.count() === 0 && market() === 1 && changes.added.length === 0 && await consent() === undefined);
      health = html;
      onAdd = async (copies) => { health = await editCart(cart, html, { add: [{ ...added, amount: copies }] }); };
      await panel.click('#panelPrimary'); await ask.waitFor();
      const [fresh] = await Promise.all([context.waitForEvent('page'), ask.getByRole('button', { name: 'Yes, add 1 card' }).click()]);
      await primaryIs('Stop');
      await shots(panel, 'step-3-apply-adding');
      await idle();
      check('a closed tab is opened anew', market() === 2);
      check('one press put both copies into the cart', JSON.stringify(changes.added) === '[2]' && fresh.url() === CART_URL && await consent() === undefined, JSON.stringify([changes.added, fresh.url(), await applyText()]));
      await primaryIs(removeLabel(cutNames.length));

      // Then the removals, after a question of their own. This page loads again after every press.
      onRemove = async (id, copies) => {
        const now = Number(health.match(new RegExp(`data-article-id="${id}"[^>]*data-amount="(\\d+)"`))[1]);
        health = await editCart(cart, health, copies < now ? { amount: { [id]: now - copies } } : { remove: [id] });
      };
      await panel.click('#panelPrimary'); await ask.waitFor();
      check('removing names the cards first', (await ask.innerText()).includes(cutNames[0]), await ask.innerText());
      await ask.getByRole('button', { name: /^Yes, remove/ }).click();
      await primaryIs('Stop');
      await idle();
      check('exactly the planned cart, each article pressed once', /Your cart is ready/.test(await applyText()) && new Set(changes.removed).size === changes.removed.length
        && JSON.stringify([...changes.removed].sort()) === JSON.stringify([...cuts.remove, ...Object.keys(cuts.amount)].sort()), JSON.stringify([changes.removed, await applyText()]));
      check('no page KAIKATA opened was a checkout', fresh.url() === CART_URL);
      health = html; await fresh.reload(); await primaryIs('Add 1 card for me');
      await fresh.close();

      // Reopen the plan step, then go back to the flow: the stored plan is untouched.
      check('at the end the first two steps are done', JSON.stringify(await segments()) === '["Cart:done","Plan:done","Apply:current"]', JSON.stringify(await segments()));
      await panel.click('.seg[data-stage="plan"]');
      await waitOpen("plan");
      check("plan step reopens", JSON.stringify(await openSteps()) === '["plan"]');

      // Reload keeps the cart, the flow and the reopened step.
      await panel.waitForTimeout(800);
      await panel.close();
      panel = await openPanel({ stay: true }); locate();
      await panel.setViewportSize({ width: 420, height: 900 });
      check("reload restores the cart", (await panel.inputValue("#cartInput")).length > 100);
      await panel.getByRole('button', { name: /Cart Optimizer/ }).click();
      await waitOpen("plan");
      check("reload restores the reopened step", JSON.stringify(await openSteps()) === '["plan"]', JSON.stringify(await openSteps()));
      await panel.click(".seg[data-stage='apply']");
      await waitOpen("apply");
      check("after the re-optimization the stored plan still fits: Apply is reachable", JSON.stringify(await openSteps()) === '["apply"]', JSON.stringify(await openSteps()));
      quantity = panel.locator('#panelCartView [data-panel-qty]').first();
      const planKeys = ['cartforgeConfirmedPlanV3', 'cartforgeAddProgressV1'];
      await panel.evaluate(async () => {
        const plan = (await chrome.storage.local.get('cartforgeConfirmedPlanV3')).cartforgeConfirmedPlanV3.plan;
        await chrome.storage.local.set({ cartforgeAddProgressV1: { sessionId: plan.optimizationSessionId, quantities: { '1': 1 }, updatedAt: '2026-12-24T00:00:00.000Z' } });
      });
      // The cart page was read later than this invented addition, so the panel corrects it to 0 first.
      await panel.waitForFunction(async () => (await chrome.storage.local.get('cartforgeAddProgressV1')).cartforgeAddProgressV1.quantities['1'] === 0);
      const beforeChange = await panel.evaluate(keys => chrome.storage.local.get(keys), planKeys);
      const cartBeforeChange = await panel.inputValue('#cartInput');
      await panel.click('#panelBack'); await waitOpen('plan');
      check('confirmed Back opens Plan: nothing to adjust, a swap would ask first', await panel.locator('[data-step-body="plan"]').evaluate(node => !node.disabled) && !/Adjust quantities/.test(await planScreen()));
      await panel.click('#panelBack'); await waitOpen('cart');
      check('confirmed Cart quantity is read-only', await listsReadOnly());
      await panel.click('#panelChangePlan');
      await panel.locator('[role="alertdialog"]').waitFor();
      check('inline confirm receives focus', await panel.locator('#panelClearConfirm').evaluate(node => document.activeElement === node));
      check('inline confirmation explains lost marks', /Clear the plan for this cart\? The marks on Cardmarket disappear\./.test((await panel.locator('#panelClearConfirm').innerText()).replace(/\s+/g, ' ')));
      await panel.click('#panelKeepPlan');
      check('Keep preserves plan, progress, cart and read-only Lists',
        JSON.stringify(await panel.evaluate(keys => chrome.storage.local.get(keys), planKeys)) === JSON.stringify(beforeChange)
        && await panel.inputValue('#cartInput') === cartBeforeChange && await listsReadOnly());
      check('Keep restores focus', await panel.locator('#panelChangePlan').evaluate(node => document.activeElement === node));
      await panel.click('#panelChangePlan'); await panel.locator('[role="alertdialog"]').waitFor();
      await panel.keyboard.press('Escape');
      check('Escape keeps the plan', await panel.locator('[role="alertdialog"]').count() === 0
        && JSON.stringify(await panel.evaluate(keys => chrome.storage.local.get(keys), planKeys)) === JSON.stringify(beforeChange));
      await panel.click('#panelChangePlan'); await panel.click('#panelClearPlan');
      await panel.waitForFunction(() => !document.querySelector('[data-step-body="cart"]').disabled);
      // The existing Cardmarket content script observes plan replacement, but not deletion.
      // Verify persisted removal after reload; live overlay cleanup is outside this panel-only change.
      await cart.reload();
      await cartReady(worker);
      check('cleared plan has no marks after cart reload', await cart.locator('[data-cartforge-mark]').count() === 0);
      check('Clear plan removes both wire keys and keeps the cart',
        Object.keys(await panel.evaluate(keys => chrome.storage.local.get(keys), planKeys)).length === 0
        && await panel.inputValue('#cartInput') === cartBeforeChange);
      const editQuantity = Number(await quantity.inputValue());
      await setQuantity(editQuantity + 1);
      check('re-planning opens Cart editable', Number(await quantity.inputValue()) === editQuantity + 1);
      await setQuantity(editQuantity);
      await panel.click('#panelPrimary'); await waitOpen('plan');
      await planReady();
      check('a changed plan has to be confirmed again', Object.keys(await panel.evaluate(keys => chrome.storage.local.get(keys), planKeys)).length === 0);
      await panel.click('#panelPrimary'); await waitOpen('apply');
      await panel.click('#panelReset'); await panel.locator('[role="alertdialog"]').waitFor();
      const beforeReset = await panel.evaluate(keys => chrome.storage.local.get(keys), planKeys);
      await panel.click('#panelKeepPlan');
      check('Start over → Keep changes nothing', await panel.inputValue('#cartInput') === cartBeforeChange
        && JSON.stringify(await panel.evaluate(keys => chrome.storage.local.get(keys), planKeys)) === JSON.stringify(beforeReset));
      await panel.click('#panelReset'); await panel.locator('[role="alertdialog"]').waitFor();
      await panel.keyboard.press('Escape');
      check('Start over → Escape keeps the cart', await panel.inputValue('#cartInput') === cartBeforeChange);
      await panel.click('#panelReset'); await panel.click('#panelClearPlan');
      await waitOpen('cart');
      await panel.waitForFunction(() => document.querySelector('#panelToast')?.textContent === 'Old plan cleared');
      check('reset clears the input', await panel.inputValue('#cartInput') === '');
      check('reset clears the shared plan', Object.keys(await panel.evaluate(keys => chrome.storage.local.get(keys), planKeys)).length === 0);
      await readAndUse(); await panel.getByRole('button', { name: 'Go on without a list' }).click(); await waitOpen('plan');
      await panel.click('#panelReset'); await waitOpen('cart');
      check('without a plan reset clears directly and toasts', await panel.inputValue('#cartInput') === ''
        && await panel.locator('[role="alertdialog"]').count() === 0
        && await panel.locator('#panelToast').innerText() === 'Old plan cleared');
      await panel.evaluate(() => chrome.storage.local.set({ cartforgeAddProgressV1: { sessionId: 'progress-only', quantities: { '1': 1 } } }));
      await panel.click('#panelReset'); await panel.locator('[role="alertdialog"]').waitFor();
      await panel.click('#panelKeepPlan');
      check('progress alone also requires confirmation', await panel.evaluate(async () => Boolean((await chrome.storage.local.get('cartforgeAddProgressV1')).cartforgeAddProgressV1)));
      await panel.click('#panelReset'); await panel.click('#panelClearPlan');
      await panel.waitForFunction(async () => !(await chrome.storage.local.get('cartforgeAddProgressV1')).cartforgeAddProgressV1);

      // Price against shipments, Swap and Undo.
      panel = await choiceSteps({ panel, openPanel: async () => (panel = await openPanel()), waitOpen, check, shots });

      // Theme persistence is independent of the confirmed-plan navigation scenarios above.
      await panel.click('#panelThemeButton');
      const chosenMode = await panel.locator('body').getAttribute('data-mode');
      await panel.waitForFunction(async mode => (await chrome.storage.local.get('kaikataThemeV1')).kaikataThemeV1?.mode === mode, chosenMode);
      await panel.reload();
      await panel.waitForSelector('#panelHeader[aria-busy=false]');
      check('theme survives reload', await panel.locator('body').getAttribute('data-mode') === chosenMode);

    }
  } finally {
    await context.close();
    fs.rmSync(profile, { recursive: true, force: true });
  }
  if (results.some((ok) => !ok)) process.exit(1);
})().catch((error) => { console.error(error); process.exit(1); });
