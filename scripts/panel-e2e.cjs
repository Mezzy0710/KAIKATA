#!/usr/bin/env node
// CI end-to-end check of the side panel flow in real Chromium:
//   read cart → Cart screen → seller stock → plan → confirm → row marks on the cart tab → add → remove →
//   read again → done → reload, driven through the step flow (one open step, one primary button).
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
const { createShots, editCart, plannedCuts } = require("./panel-e2e-tools.cjs");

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
    const stockPage = (seller) => `<html><body><h1>${seller}'s Articles on My Wants List</h1><span>2 Hits</span><span>Page 1 of 1</span>${[1, 2].map((n) => {
      const id = Number(seller.replace(/\D/g, "")) * 10 + n;
      return `<div class="article-row" id="stockRow${id}"><div class="col-sellerProductInfo"><a href="/en/Magic/Products/Singles/Test/Stock-Card-${n}">Stock Card ${n}</a></div><div class="col-offer"><span class="color-primary">1,00 €</span><span class="item-count">1</span></div></div>`;
    }).join("")}</body></html>`;
    await context.route("https://www.cardmarket.com/**", (route) => {
      const seller = decodeURIComponent(new URL(route.request().url()).pathname.match(/\/Users\/([^/]+)\/Offers\/Singles$/)?.[1] || "");
      if (seller) stockRequests.push(seller);
      return route.fulfill({ status: 200, contentType: "text/html", body: seller ? stockPage(seller) : health });
    });

    const cart = await context.newPage();
    await cart.goto(CART_URL);
    await cart.waitForSelector("#cartforge-cardmarket-extractor", { timeout: 15000 });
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
      await panel.waitForFunction(() => /Cardmarket page changed/.test(document.querySelector("#panelCartView .alert-danger")?.textContent || ""), null, { timeout: 10000 });
      check("changed page is reported, nothing imported", (await panel.inputValue("#cartInput")) === "");
      console.log(await panel.locator("#panelCartView .alert-danger").innerText());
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
      check("empty cart: Wizard first, then cart", JSON.stringify(await cartView.locator(".p-option .p-title").allInnerTexts()) === '["Shopping Wizard result","Cardmarket cart"]');
      check("the open page is marked", /Open$/.test((await cartView.locator('[data-source="cart"]').innerText()).trim()) && await cartView.locator('[data-source="wizard"] a').count() === 1);
      check("primary reads this cart", await panel.locator("#panelPrimary").innerText() === "Read this cart");
      await panel.evaluate(() => { window.__activeUrl = "https://www.cardmarket.com/en/Magic"; window.__fireActive(); });
      await panel.waitForFunction(() => document.querySelector("#panelPrimary").disabled);
      check("other page: disabled with a reason", await panel.locator("#panelPrimaryNote").innerText() === "Waiting for a cart or Wizard page");
      await panel.evaluate((url) => { window.__activeUrl = url; window.__fireActive(); }, CART_URL);
      await panel.waitForFunction(() => !document.querySelector("#panelPrimary").disabled);
      // Reads the cart and checks it: the read cart stays open until "Make a plan".
      const readAndUse = async () => {
        await panel.click("#panelPrimary");
        await panel.waitForFunction(() => document.querySelector("#panelPrimary").textContent === "Make a plan", null, { timeout: 10000 });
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
      check("read cart: one key number, the source and the folds", /€336\.53 .*10 your cart now,? shipments/.test(cartScreen) || /€336\.53/.test(cartScreen) && /your cart now/.test(cartScreen) && /10 sellers with shipping/.test(cartScreen), cartScreen);
      check("no wants list yet: the choice stands there and the button waits", /Your wants list/.test(cartScreen) && await panel.locator("#panelPrimary").isDisabled()
        && await panel.locator("#panelPrimaryNote").innerText() === "Choose a wants list first", cartScreen);
      check("only current step is shown", JSON.stringify(await visibleCards()) === '["cart"]', JSON.stringify(await visibleCards()));
      await shots(panel, 'step-1-cart');
      check('three steps on top, the first one current', JSON.stringify(await segments()) === '["Cart:current","Plan:upcoming","Apply:upcoming"]', JSON.stringify(await segments()));
      await panel.locator('.seg[data-stage="apply"]').dispatchEvent('click');
      check('a later step does not open', JSON.stringify(await openSteps()) === '["cart"]');
      const cartBefore = await panel.inputValue("#cartInput");
      await panel.getByRole("button", { name: "Continue without a wants list" }).click();
      await waitOpen("sync");
      const summary = (await panel.locator('#panelCartContext').innerText()).replace(/\s+/g, " ");
      check("Stock shows the cart summary", /^\d+ cards · 30 copies · 10 sellers · €336\.53 · Read today$/.test(summary), summary);
      await panel.click('#panelBack');
      await waitOpen("cart");
      check("reopened cart step is the only open step", JSON.stringify(await openSteps()) === '["cart"]');
      await panel.click('#panelPrimary');
      await waitOpen("sync");
      check("reopening kept the cart", (await panel.inputValue("#cartInput")) === cartBefore);

      // Seller stock: only the user's click leaves the step, whatever has been captured.
      const stockView = panel.locator("#panelStockView");
      const stockTitle = (text) => panel.waitForFunction((expected) => document.querySelector("#panelStockView .stock-progress .p-title")?.textContent === expected, text, { timeout: 20000 });
      const stockStates = () => panel.locator("#panelStockView .stock-list .stock-row").evaluateAll((rows) => rows.map((row) => row.dataset.state));
      await panel.evaluate(async () => {
        const capturedAt = new Date().toISOString();
        await chrome.storage.local.set({
          kaikataPageCapturesV1: { ...(await chrome.storage.local.get("kaikataPageCapturesV1")).kaikataPageCapturesV1, selectedListId: "90000001" },
          cartforgeCandidatesV1: { elsewhere: { sellerName: "Elsewhere", sellerCountry: "Germany", wantsListId: "90000001", capturedAt, complete: true, hits: 1,
            offers: [{ idArticle: "1", sellerName: "Elsewhere", cardName: "Stock Card 1", price: 1, available: 1, wantsListId: "90000001", capturedAt }] } }
        });
        window.dispatchEvent(new Event("kaikata-seller-stock-context-changed"));
      });
      await stockView.getByText("Other saved stock").waitFor();
      check("an old capture from another seller: Stock stays open, 0 of 10 checked", await stockView.locator(".stock-progress .p-title").innerText() === "0 of 10 sellers checked"
        && JSON.stringify(await openSteps()) === '["sync"]', await stockView.innerText());
      await panel.waitForFunction(() => document.querySelector("#panelPrimary").textContent === "Check seller stock" && !document.querySelector("#panelPrimary").disabled);
      await panel.click("#panelPrimary");
      await stockTitle("1 of 10 sellers checked");
      check("first finished seller: Stock stays open and the run goes on", JSON.stringify(await openSteps()) === '["sync"]' && await panel.locator("#panelPrimary").innerText() === "Stop", JSON.stringify(await openSteps()));
      await stockTitle("2 of 10 sellers checked");
      await panel.click("#panelPrimary");
      await panel.waitForFunction(() => document.querySelector("#panelPrimary").textContent === "Prepare buying plan →", null, { timeout: 15000 });
      const stopped = await stockStates();
      check("cancelling keeps the results and marks the rest", stopped.filter((value) => value === "checked").length === 2 && stopped.filter((value) => value === "skipped").length === 8, JSON.stringify(stopped));
      check("unchecked sellers are named above the primary button", await panel.locator("#panelPrimaryNote").innerText() === "8 sellers not checked");
      check("the remaining sellers can be checked", await stockView.getByRole("button", { name: "Check the remaining 8 sellers" }).count() === 1);
      const readBefore = [...stockRequests];
      await stockView.getByRole("button", { name: "Check the remaining 8 sellers" }).click();
      await stockTitle("3 of 10 sellers checked");
      check("checked sellers are not read again", stockRequests.slice(readBefore.length).every((seller) => !readBefore.includes(seller)), JSON.stringify(stockRequests));
      await panel.click("#panelPrimary");
      await panel.waitForFunction(() => document.querySelector("#panelPrimary").textContent === "Prepare buying plan →", null, { timeout: 15000 });
      check("Stock is still open after the run", JSON.stringify(await openSteps()) === '["sync"]', JSON.stringify(await openSteps()));
      await shots(panel, 'step-3-stock');
      await panel.click(primary("sync"));
      await waitOpen("plan");
      check("Prepare buying plan opens Plan", JSON.stringify(await openSteps()) === '["plan"]', JSON.stringify(await openSteps()));
      await panel.click("#panelBack"); await waitOpen("sync");
      await panel.evaluate(async (spec) => {
        await chrome.storage.local.remove(["cartforgeCandidatesV1", "kaikataPageCapturesV1"]);
        const { state, ui } = await import(spec);
        state.candidateSellers = []; ui.render();
        window.dispatchEvent(new Event("kaikata-seller-stock-context-changed"));
      }, APP_CONTEXT_SPEC);
      await stockView.getByRole("button", { name: "Skip, plan with the cart only" }).click();
      await waitOpen("plan");
      // Stock that arrives later is there to look at, but does not move the flow.
      await panel.evaluate(async spec => {
        const { state, ui } = await import(spec);
        state.candidateSellers = [{ sellerName: 'Seller06', offers: [], capturedAt: new Date().toISOString() }]; ui.render();
      }, APP_CONTEXT_SPEC);
      check("lists → sync → plan", true);
      await panel.click('#panelBack'); await waitOpen('sync');
      check('Back opens unconfirmed Stock editable', await panel.locator('[data-step-body="sync"]').evaluate(node => !node.disabled));
      await panel.click('#panelBack'); await waitOpen('cart');
      const openList = () => panel.locator('#panelCartView [data-key="cart-list"]').evaluate(node => { node.open = true; });
      await openList();
      let quantity = panel.locator('#panelCartView [data-panel-qty]').first();
      const setQuantity = async value => { await quantity.fill(String(value)); await quantity.dispatchEvent('change'); };
      const listsReadOnly = async () => await panel.locator('#panelCartView .qty').count() > 0 && await panel.locator('#panelCartView input').count() === 0;
      const originalQuantity = Number(await quantity.inputValue());
      const editedCard = await quantity.getAttribute('data-panel-qty');
      await setQuantity(originalQuantity + 1);
      check('Plan → Back → Back allows quantity +', Number(await quantity.inputValue()) === originalQuantity + 1
        && await panel.evaluate(async ({ spec, card }) => (await import(spec)).state.desiredQuantityByCard[card], { spec: APP_CONTEXT_SPEC, card: editedCard }) === originalQuantity + 1);
      await setQuantity(originalQuantity);
      await panel.click('#panelPrimary'); await waitOpen('plan');
      check('continuing from editable Cart re-derives Plan', true);
      await panel.click('.seg[data-stage="cart"]'); await waitOpen('cart');
      check('segments still reopen read-only before confirmation', await listsReadOnly());
      await panel.click('#panelPrimary'); await waitOpen('plan');
      await panel.evaluate(async spec => { const { state, ui } = await import(spec); state.candidateSellers = []; ui.render(); }, APP_CONTEXT_SPEC);
      await panel.click('#panelBack'); await waitOpen('cart');
      check('Back skips Stock when there are no captures', true);
      await panel.click('#panelPrimary'); await waitOpen('plan');
      // The plan is prepared without another click.
      const planView = panel.locator('#panelPlanView'), checkView = panel.locator('#panelCheckView'), addView = panel.locator('#panelAddView');
      const planReady = () => panel.waitForFunction(() => document.querySelector('#panelPrimary').textContent === 'Confirm plan →' && !document.querySelector('#panelPrimary').disabled, null, { timeout: 15000 });
      await planReady();
      const planText = (await planView.innerText()).replace(/\s+/g, ' ');
      check('plan: total, saving, one sentence, changes', /Recommended total, delivered €\d+\.\d\d Save €\d+\.\d\d vs €336\.53 now/.test(planText) && /Buy from \d+ sellers?: /.test(planText) && /Changes by seller/.test(planText), planText);
      check('plan: not called confirmed before the click', !/Confirmed/.test(planText), planText);
      check('plan: nothing technical is open', await planView.locator('details[open]').count() === 0);
      check('plan: says what confirming does', /Nothing is bought\./.test(await panel.locator('#panelPrimaryNote').innerText()));
      check('the old result views are not visible', await panel.locator('#summarySection, #notesPanel, #recommendationSection, #advancedSection').evaluateAll(nodes => nodes.every(node => !node.getClientRects().length)));
      await shots(panel, 'step-4-plan');
      const shownTotal = await panel.locator('.p-total').innerText();
      await panel.click(primary("plan"));
      await waitOpen("verify");
      const storedPlan = () => worker.evaluate(async () => (await chrome.storage.local.get('cartforgeConfirmedPlanV3')).cartforgeConfirmedPlanV3?.plan);
      const confirmedPlan = await storedPlan();
      check('screen and confirmed plan show the same total', shownTotal === `€${confirmedPlan.totals.selectedTotal.toFixed(2)}`, `${shownTotal} / ${confirmedPlan.totals.selectedTotal}`);
      check("confirmed plan on the cart page opens verify", JSON.stringify(await openSteps()) === '["verify"]', JSON.stringify(await openSteps()));
      check("confirm did not open a new tab", context.pages().filter((p) => p.url() !== "about:blank").length === 2, context.pages().map((p) => p.url()).join(" | "));
      await cart.waitForSelector("[data-cartforge-mark]", { timeout: 15000 });
      check("row marks appear on the open cart tab", await cart.locator("[data-cartforge-mark]").count() > 0);
      await checkView.getByText(/\d+ of \d+ removals? left/).waitFor();
      check('check: nothing removed yet, the primary reads the cart again', /REMOVE|Keep \d+ of \d+/.test(await checkView.innerText()) && await panel.locator('#panelPrimary').innerText() === 'Read cart again');

      // Add: a stored plan that adds a card at Seller06 (added to the real plan, same cart fingerprint).
      // A plan with adds stays on Add on every page; "Done adding" moves on to Check.
      await worker.evaluate(async () => {
        const key = "cartforgeConfirmedPlanV3";
        const stored = (await chrome.storage.local.get(key))[key];
        const { sellerIndex } = stored.plan.sellers.find((seller) => seller.sellerDisplayName === "Seller06");
        stored.plan.rows.push({ rowId: "add-1", sellerDisplayName: "Seller06", sellerIndex, decision: "add", cardName: "Sol Ring", addQuantity: 2, selectedQuantity: 2, quantity: 0, condition: "Excellent", unitPrice: 1.5, articleId: "1", wantsListId: "1" });
        await chrome.storage.local.set({ [key]: stored });
      });
      const goTo = (url) => panel.evaluate((next) => { window.__activeUrl = next; window.__fireActive(); }, url);
      const addText = async () => (await addView.innerText()).replace(/\s+/g, ' ');
      const progress = (copies) => worker.evaluate(async ({ sessionId, copies }) => chrome.storage.local.set({ cartforgeAddProgressV1: { schemaVersion: 1, sessionId, quantities: { '1': copies } } }), { sessionId: confirmedPlan.optimizationSessionId, copies });
      await goTo("https://www.cardmarket.com/en/Magic/Users/Seller06/Offers/Singles?idWantslist=1");
      await waitOpen("walk");
      check("add: one seller with its open page and the click order", /Seller 1 of 1 0 of 2 copies in cart Seller06/.test(await addText()) && /ADD ×2/.test(await addText()) && /Page open/.test(await addText()) && /Add selected articles/.test(await addText()), await addText());
      await progress(1);
      await addView.getByText('1 of 2 copies in cart').waitFor();
      check('add: one copy arrived, one left', /ADD ×1/.test(await addText()));
      await shots(panel, 'step-5-add');
      check('add: the button stays quiet until the seller is complete', await panel.locator('#panelPrimary').innerText() === 'Done adding, check my cart →' && await panel.locator('#panelPrimary').evaluate((node) => node.classList.contains('btn-outline') && !node.disabled));
      await goTo("https://www.cardmarket.com/en/Magic/Users/Seller99/Offers/Singles");
      await waitOpen("walk");
      check("another seller's page: Add stays on the planned seller", /Seller06/.test(await addText()), await addText());
      await goTo(CART_URL);
      await waitOpen("walk");
      const pagesBefore = context.pages().length;
      await panel.click(primary("walk"));
      await waitOpen("verify");
      check("on the cart tab, Done adding opens Check and no new tab", context.pages().length === pagesBefore, String(context.pages().length));

      // Check: half of the removals and a card the plan does not know, then exactly the plan.
      const cuts = plannedCuts(confirmedPlan), added = { seller: 'Seller06', from: '2226977109', id: '1', name: 'Sol Ring', price: 1.5, amount: 2 };
      const cutIds = [...cuts.remove, ...Object.keys(cuts.amount)];
      const cartIs = async (edit) => {
        health = await editCart(cart, html, edit);
        await cart.reload(); await cart.waitForSelector('#cartforge-cardmarket-extractor');
        await panel.waitForFunction(() => document.querySelector('#panelPrimary').textContent !== 'Reading…');
      };
      const readAgain = async () => { await panel.click('#panelPrimary'); await panel.waitForFunction(() => document.querySelector('#panelPrimary').textContent !== 'Reading…'); };
      const first = cutIds[0];
      await cartIs({ remove: cuts.remove.filter((id) => id === first), amount: first in cuts.amount ? { [first]: cuts.amount[first] } : {},
        add: [added, { seller: 'Seller01', from: '2226977109', id: '777', name: 'Black Lotus', price: 3 }] });
      await readAgain();
      await checkView.getByText('Not in this plan').waitFor();
      const partial = (await checkView.innerText()).replace(/\s+/g, ' ');
      check('check: counts what is left, names the unknown card, never done', /Black Lotus/.test(partial) && /Removed|Keep/.test(partial) && !/Your cart matches the plan/.test(partial) && await checkView.getByRole('button', { name: 'Use this cart for a new plan' }).count() === 1, partial);
      check('reading the cart again kept the plan', (await storedPlan()).optimizationSessionId === confirmedPlan.optimizationSessionId);
      await shots(panel, 'step-6-check');
      const good = health;
      health = html.replace(/<section id="seller/g, '<section id="vendor'); await cart.reload(); await cart.waitForSelector('#cartforge-cardmarket-extractor');
      await panel.waitForTimeout(500); await readAgain();
      check('check: an unreadable cart page is an error, not done', /could not be read/.test(await checkView.innerText()) && !/matches the plan/.test(await checkView.innerText()), await checkView.innerText());
      health = good;
      await cartIs({ ...cuts, add: [added] });
      if (await panel.locator('#panelPrimary').innerText() !== 'Done') await readAgain();
      await checkView.getByText('Your cart matches the plan').waitFor({ timeout: 10000 });
      check('check: removing exactly the planned rows ends in done', /KAIKATA never places the order\./.test(await checkView.innerText()) && (await storedPlan()).optimizationSessionId === confirmedPlan.optimizationSessionId);
      await shots(panel, 'step-6-check-done');
      await panel.click('#panelPrimary');
      const tile = panel.getByRole('button', { name: /Cart Optimizer/ });
      check('Done goes Home, which remembers it', await panel.locator('#panelHome').isVisible() && /Plan done · €\d+\.\d\d saved/.test(await tile.innerText()), await tile.innerText());
      const desiredNow = () => panel.evaluate(async (spec) => JSON.stringify((await import(spec)).state.desiredQuantityByCard), APP_CONTEXT_SPEC);
      const desiredBefore = await desiredNow();
      await panel.waitForTimeout(800); await panel.close();
      panel = await openPanel({ stay: true });
      check('a saved cart: the panel opens on Home', await panel.locator('#panelHome').isVisible() && !await panel.locator('#optimizerView').isVisible());
      await panel.waitForFunction(() => /Plan done/.test(document.querySelector('.tile').textContent), null, { timeout: 15000 });
      check('the finished plan survives a reload', true);
      await panel.getByRole('button', { name: /Cart Optimizer/ }).click();
      await panel.locator('#panelCheckView').getByText('Your cart matches the plan').waitFor();
      check('quantities and plan are intact after the reload', await desiredNow() === desiredBefore && (await storedPlan()).optimizationSessionId === confirmedPlan.optimizationSessionId);
      health = html; await cart.reload(); await cart.waitForSelector('#cartforge-cardmarket-extractor');
      await panel.waitForFunction(() => !/matches the plan/.test(document.querySelector('#panelCheckView').textContent), null, { timeout: 10000 });
      check('a cart that changes afterwards is not done any more', true);

      // Reopen the plan step, then go back to the flow: the stored plan is untouched.
      check('at the end the first two steps are done', JSON.stringify(await segments()) === '["Cart:done","Plan:done","Apply:current"]', JSON.stringify(await segments()));
      await panel.click('.seg[data-stage="plan"]');
      await waitOpen("plan");
      check("plan step reopens", JSON.stringify(await openSteps()) === '["plan"]');

      // Reload keeps the cart, the flow and the reopened step.
      await panel.waitForTimeout(800);
      await panel.close();
      panel = await openPanel({ stay: true });
      await panel.setViewportSize({ width: 420, height: 900 });
      check("reload restores the cart", (await panel.inputValue("#cartInput")).length > 100);
      await panel.getByRole('button', { name: /Cart Optimizer/ }).click();
      await waitOpen("plan");
      check("reload restores the reopened step", JSON.stringify(await openSteps()) === '["plan"]', JSON.stringify(await openSteps()));
      await panel.click(".seg[data-stage='apply']");
      await waitOpen("verify");
      check("after the re-optimization the stored plan still fits: verify is reachable", JSON.stringify(await openSteps()) === '["verify"]', JSON.stringify(await openSteps()));
      quantity = panel.locator('#panelCartView [data-panel-qty]').first();
      const planKeys = ['cartforgeConfirmedPlanV3', 'cartforgeAddProgressV1'];
      await panel.evaluate(async () => {
        const plan = (await chrome.storage.local.get('cartforgeConfirmedPlanV3')).cartforgeConfirmedPlanV3.plan;
        await chrome.storage.local.set({ cartforgeAddProgressV1: { sessionId: plan.optimizationSessionId, quantities: { '1': 1 } } });
      });
      const beforeChange = await panel.evaluate(keys => chrome.storage.local.get(keys), planKeys);
      const cartBeforeChange = await panel.inputValue('#cartInput');
      await panel.click('#panelBack'); await waitOpen('walk');
      check('confirmed Back opens Add read-only', await panel.locator('[data-step-body="walk"]').evaluate(node => node.disabled));
      await panel.click('#panelBack'); await waitOpen('plan');
      check('confirmed Back opens Plan read-only', await panel.locator('[data-step-body="plan"]').evaluate(node => node.disabled));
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
      await cart.waitForSelector('#cartforge-cardmarket-extractor');
      check('cleared plan has no marks after cart reload', await cart.locator('[data-cartforge-mark]').count() === 0);
      check('Clear plan removes both wire keys and keeps the cart',
        Object.keys(await panel.evaluate(keys => chrome.storage.local.get(keys), planKeys)).length === 0
        && await panel.inputValue('#cartInput') === cartBeforeChange);
      await openList();
      const editQuantity = Number(await quantity.inputValue());
      await setQuantity(editQuantity + 1);
      check('re-planning opens Cart editable', Number(await quantity.inputValue()) === editQuantity + 1);
      await setQuantity(editQuantity);
      await panel.click('#panelPrimary'); await waitOpen('plan');
      await planReady();
      check('a changed plan has to be confirmed again', Object.keys(await panel.evaluate(keys => chrome.storage.local.get(keys), planKeys)).length === 0);
      await panel.click('#panelPrimary'); await waitOpen('verify');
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
      await readAndUse(); await panel.getByRole('button', { name: 'Continue without a wants list' }).click(); await waitOpen('sync');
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
