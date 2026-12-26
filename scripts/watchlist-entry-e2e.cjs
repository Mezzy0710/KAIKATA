// Run with Playwright and the packaged extension. All marketplace pages are local fixtures.
const { chromium } = require("playwright");
const assert = require("node:assert/strict");
const path = require("node:path");
const { createShots, routePictures, checkCameras, sidePanelOf } = require("./panel-e2e-tools.cjs");
let failed = 0;
const shots = createShots((name, ok, detail) => { if (!ok) { failed += 1; console.error("✗", name, detail); } else console.log("✓", name); });
const ext = path.resolve(__dirname, "../dist/kaikata-extension");
(async () => {
  const context = await chromium.launchPersistentContext("", {
    channel: "chromium", headless: true,
    args: ["--disable-extensions-except=" + ext, "--load-extension=" + ext, "--host-resolver-rules=MAP * ~NOTFOUND"]
  });
  try {
    context.setDefaultTimeout(8000);
    // Invented public price files: 100 days of two printings of one card.
    const { addDays, dayOf, publish } = await import("../tests/helpers/price-files.mjs");
    const today = new Date().toISOString().slice(0, 10), history = [];
    for (let back = 99; back >= 0; back -= 1) {
      const low = 2800 + (99 - back) * 4;
      history.push(dayOf(addDays(today, -back), { 1: [low + 170, 0, low, 0], 2: [4200, 0, 3900, 0] }));
    }
    const files = publish(history, { createdAt: day => `${day}T00:00:01+0000` }).files;
    const wants = "https://www.cardmarket.com/en/Magic/Wants/90000001";
    const product = "https://www.cardmarket.com/en/Magic/Products/Singles/Test/Card";
    await context.route(/^https?:/, route => {
      const file = route.request().url().split("https://raw.githubusercontent.com/Mezzy0710/kaikata-prices/main/")[1];
      if (file && files.has(file)) return route.fulfill({ body: files.get(file), headers: { "access-control-allow-origin": "*" } });
      if (route.request().url() === wants) return route.fulfill({
        path: path.resolve(__dirname, "../tests/fixtures/pages-2026-12/wants-list.html")
      });
      if (route.request().url() === product) return route.fulfill({
        contentType: "text/html", body: '<main><h1>Fixture Phoenix</h1><form><input type="hidden" name="idProduct" value="445566"></form></main>'
      });
      return route.abort();
    });
    const pictures = await routePictures(context), facts = [];
    await context.route(/^https:\/\/api\.scryfall\.com\/cards\/search/, route => {
      facts.push(new URL(route.request().url()).searchParams.get("q"));
      const card = { name: "Fixture Cavern", oracle_id: "00000000-0000-4000-8000-000000000001", edhrec_rank: 163, legalities: { standard: "legal" }, reprint: true, layout: "normal", type_line: "Land" };
      return route.fulfill({ json: { has_more: false, data: [{ ...card, set: "one", set_name: "Set One", released_at: "2013-09-27" }, { ...card, set: "two", set_name: "Next Set", released_at: "2099-02-05" }] }, headers: { "access-control-allow-origin": "*" } });
    });
    const page = await context.newPage();
    await page.goto(wants);
    const worker = context.serviceWorkers()[0] || await context.waitForEvent("serviceworker");
    const extension = await worker.evaluate(() => chrome.runtime.getURL("app/panel.html"));
    // Side panel: a watch from a card name alone, any printing by default.
    const { compactPriceGuide } = await import("../src/price-guide-loader.mjs");
    const guide = compactPriceGuide({
      savedAt: Date.now(),
      priceGuide: { createdAt: new Date().toISOString(), priceGuides: [{ idProduct: 1, low: 29.5, trend: 31.2 }, { idProduct: 2, low: 39, trend: 42 }] },
      productList: { createdAt: new Date().toISOString(), products: [{ idProduct: 1, name: "Fixture Cavern (V.1)", idExpansion: 990001, idMetacard: 500 }, { idProduct: 2, name: "Fixture Cavern (V.2)", idExpansion: 990002, idMetacard: 500 }] }
    });
    const panel = await context.newPage();
    await panel.setViewportSize({ width: 360, height: 900 });
    await panel.goto(extension);
    await panel.waitForSelector("#panelHeader[aria-busy=false]");
    await panel.evaluate(value => chrome.storage.local.set({ kaikataPriceGuideV1: value }), guide);
    await panel.reload();
    await panel.waitForSelector("#panelHeader[aria-busy=false]");
    await panel.getByRole("button", { name: /^Watchlist/ }).click();
    const view = panel.locator("#panelWatchlist");
    await view.getByText("Two ways to add a card").waitFor();
    await shots(panel, "watch-empty");
    assert.equal(await panel.locator(".watchlist-panel").isVisible(), false);
    await panel.locator("#panelWatchPrimary").click();
    assert.equal(await panel.locator("#panelWatchPrimary").isDisabled(), true);
    await view.getByLabel("Which card?").fill("cavern");
    await view.getByRole("button", { name: "Fixture Cavern", exact: true }).click();
    assert.equal(await view.getByRole("button", { name: "Any printing" }).getAttribute("aria-pressed"), "true");
    await shots(panel, "watch-form");
    await view.getByLabel("Tell me when it costs this or less").fill("28.00");
    assert.match(await view.innerText(), /Cheapest copy now\s+€29[.]50\s+Usual price\s+€31[.]20[\s\S]*5% below the cheapest copy now/);
    assert.equal(await panel.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), true);
    await panel.locator("#panelWatchPrimary").click();
    await view.locator("[data-panel-watch]").waitFor();
    assert.match(await view.locator("[data-panel-watch]").innerText(), /your price €28[.]00/);
    await view.locator("[data-panel-watch] > summary").click();
    assert.match(await view.innerText(), /You accept: Excellent or better, English, any printing, not foil/);
    // Card pictures: nothing is asked while the pointer only passes; resting on the camera asks once.
    await view.locator("[data-panel-watch] > summary").click();
    const camera = view.getByRole("button", { name: "Show picture of Fixture Cavern" });
    for (let pass = 0; pass < 10; pass += 1) { await camera.hover(); await panel.mouse.move(350, 880); }
    await panel.waitForTimeout(300);
    assert.deepEqual(pictures, [], "no request while the pointer passes");
    await camera.hover();
    await panel.locator(".pic img:not([hidden])").waitFor();
    assert.deepEqual(pictures, ["https://api.scryfall.com/cards/cardmarket/1?format=image&version=normal"]);
    if (process.env.E2E_SHOT) await panel.screenshot({ path: path.join(process.env.E2E_SHOT, "card-picture.png") });
    await panel.mouse.move(350, 880);
    assert.equal(await panel.locator(".pic").count(), 0);
    // A click keeps it, without opening the row; a press elsewhere closes it.
    await camera.click();
    await panel.mouse.move(350, 880);
    assert.equal(await panel.locator(".pic").count(), 1);
    assert.equal(await view.locator("[data-panel-watch]").evaluate(node => node.open), false);
    await panel.mouse.click(350, 880);
    assert.equal(await panel.locator(".pic").count(), 0);
    // A new screen closes it.
    await camera.click();
    await panel.locator("#panelWatchPrimary").evaluate(node => node.click());
    await panel.locator(".pic").waitFor({ state: "detached" });
    await view.getByRole("button", { name: "Back" }).click();
    assert.equal(await checkCameras(panel, "#panelWatchlist"), 1);
    // Switched off: no camera, no request, and the choice survives a reload.
    // The switches are in the Price Guide.
    const guideView = panel.locator("#panelGuide");
    const openGuide = async () => {
      await panel.locator("#panelGoHome").click();
      await panel.getByRole("button", { name: /^Price Guide/ }).click();
      await guideView.locator('details[data-key="guide-settings"]').waitFor();
      if (!(await guideView.locator('details[data-key="guide-settings"]').evaluate(node => node.open))) await guideView.getByText("Pictures and daily prices").click();
    };
    const openWatchlist = async () => {
      await panel.locator("#panelGoHome").click();
      await panel.getByRole("button", { name: /^Watchlist/ }).click();
    };
    await openGuide();
    await guideView.getByLabel("Card pictures and facts").uncheck();
    await openWatchlist();
    assert.equal(await camera.count(), 0);
    await panel.reload();
    await panel.waitForSelector("#panelHeader[aria-busy=false]");
    await panel.getByRole("button", { name: /^Watchlist/ }).click();
    await view.getByText("Prices are from today").waitFor();
    assert.equal(await camera.count(), 0);
    await openGuide();
    assert.equal(await guideView.getByLabel("Card pictures and facts").isChecked(), false);
    await guideView.getByLabel("Card pictures and facts").check();
    await openWatchlist();
    assert.equal(await camera.count(), 1);
    console.log("✓ Card pictures: only on rest, fits at 360 px, keyboard, pin, switch");
    console.log("✓ Panel watchlist: card search, any printing, saved without a product ID");
    // Edit a saved watch: filled in, saved in place.
    if (!(await view.locator("[data-panel-watch]").evaluate(node => node.open))) await view.locator("[data-panel-watch] > summary").click();
    await view.getByRole("button", { name: "Edit", exact: true }).click();
    assert.equal(await view.getByLabel("Tell me when it costs this or less").inputValue(), "28.00");
    await view.getByLabel("Tell me when it costs this or less").fill("25.50");
    await view.getByLabel("Worst condition you accept").selectOption("NM");
    assert.equal(await panel.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), true);
    if (process.env.E2E_SHOT) await panel.screenshot({ path: path.join(process.env.E2E_SHOT, "edit-watch.png") });
    await panel.getByRole("button", { name: "Save changes" }).click();
    await view.getByText("your price €25.50").waitFor();
    assert.equal(await view.locator("[data-panel-watch] > summary .cond").textContent(), "NM");
    assert.equal(await view.locator("[data-panel-watch]").count(), 1);
    console.log("✓ Panel watchlist: a saved watch can be edited");
    // Price shock emails: the wants list open in the first tab was read; the link holds the whole list.
    await page.goto(wants);
    await panel.reload();
    await panel.waitForSelector("#panelHeader[aria-busy=false]");
    await panel.getByRole("button", { name: /^Watchlist/ }).click();
    const shocks = view.locator('details[data-key="shock-emails"]');
    await shocks.locator("summary").click();
    await shocks.getByLabel("Address of your price archive").fill("https://github.com/me/archive");
    await shocks.getByLabel("Address of your price archive").press("Tab");
    await shocks.getByRole("checkbox").nth(1).check();
    const link = shocks.getByRole("link", { name: /Get emails/ });
    const issue = new URL(await link.getAttribute("href"));
    assert.equal(issue.origin + issue.pathname, "https://github.com/me/archive/issues/new");
    assert.match(issue.searchParams.get("body"), /KAIKATA watchlist v1, 14 lines\ncard 500 nonfoil Fixture Cavern\n/);
    assert.match(issue.searchParams.get("body"), /\nprice card 500 nonfoil 2550 /);
    assert.equal(await panel.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), true);
    if (process.env.E2E_SHOT) {
      await shocks.scrollIntoViewIfNeeded();
      await panel.screenshot({ path: path.join(process.env.E2E_SHOT, "shock-emails.png"), fullPage: true });
    }
    const opened = context.waitForEvent("page");
    await link.click();
    await opened;
    await shocks.getByText(/opened on GitHub/).waitFor();
    console.log("✓ Price emails: wants list, watch and watch price in one prefilled GitHub issue");
    // The Price Guide: Home → search → card → printing → watch it → Watchlist → Prices → Back.
    await panel.locator("#panelGoHome").click();
    const tile = panel.getByRole("button", { name: /^Price Guide/ });
    assert.match(await tile.innerText(), /Prices from today/);
    await tile.click();
    await guideView.getByRole("searchbox", { name: "Search any card" }).fill("cavern");
    await guideView.getByRole("button", { name: /^Fixture Cavern/ }).press("Enter");
    await guideView.getByRole("heading", { name: "Fixture Cavern" }).waitFor();
    await guideView.locator(".chart").waitFor();
    assert.match(await guideView.innerText(), /€31[.]20[\s\S]*offers from €29[.]50[\s\S]*Is today a good price[?][\s\S]*What would I really pay[?][\s\S]*Which printing[?]/);
    // Opening the card asked Scryfall once; a tile leads to its section, below the fixed header.
    await guideView.getByText("A new version comes out").waitFor();
    assert.deepEqual(facts, ['!"Fixture Cavern" game:paper']);
    await guideView.locator(".pg-pic img:not([hidden])").waitFor();
    await guideView.getByRole("button", { name: /^No. 163 in Commander/ }).press("Enter");
    assert.equal(await panel.evaluate(() => document.activeElement.textContent), "Why does it cost this much?");
    await panel.waitForFunction(() => { const top = document.activeElement.getBoundingClientRect().top, header = document.querySelector("#panelGuide .step-title").getBoundingClientRect().bottom; return top >= header && (top < header + 40 || innerHeight + scrollY >= document.documentElement.scrollHeight - 1); });
    await panel.evaluate(() => scrollTo(0, 0));
    await guideView.locator(".chart").focus();
    await panel.keyboard.press("ArrowLeft");
    assert.equal(await guideView.locator(".ctip").isVisible(), true);
    await shots(panel, "price-view");
    await guideView.getByRole("button", { name: /print 2/ }).filter({ hasText: "€42" }).press("Enter");
    await guideView.getByText("€42.00").first().waitFor();
    assert.equal(await guideView.getByRole("combobox", { name: "Printing" }).inputValue(), "2");
    await guideView.getByRole("button", { name: "Watch this card" }).click();
    assert.equal(await view.getByLabel("Tell me when it costs this or less").inputValue(), "39.00");
    await view.getByRole("button", { name: "Back" }).click();
    await guideView.getByRole("button", { name: "Watch this card" }).click();
    await panel.getByRole("button", { name: "Watch this card" }).click();
    await guideView.getByRole("button", { name: "Change my price" }).waitFor();
    await guideView.getByRole("button", { name: "Back" }).click();
    await shots(panel, "price-guide");
    await openWatchlist();
    const row = view.locator("[data-panel-watch]").filter({ hasText: "€39.00" });
    await row.locator("> summary").click();
    await row.locator(".chart").waitFor();
    await shots(panel, "watch-open");
    await row.getByRole("button", { name: "Prices" }).click();
    await guideView.getByRole("button", { name: "Change my price" }).waitFor();
    await guideView.getByRole("button", { name: "Back" }).click();
    assert.equal(await row.evaluate(node => node.open), true, "back to the same open row");
    assert.equal(failed, 0);
    console.log("✓ Price Guide: search, card, printing, watch, chart keys, Prices and Back");
    // Last, because Playwright no longer serves the price files to a panel tab once a side panel was open.
    await panel.evaluate(() => chrome.storage.local.clear());
    await panel.close();
    await page.goto(wants);
    // "Watch with KAIKATA" opens the side panel itself, which takes the card from storage.
    const tabs = context.pages().length;
    await page.getByRole("button", { name: /Watch Hardened Scales with KAIKATA/ }).first().click();
    await page.locator(".kaikata-watch-button", { hasText: "Continue in KAIKATA" }).waitFor();
    let side = null;
    for (let tries = 0; !side && tries < 50; tries += 1) { await page.waitForTimeout(100); side = await sidePanelOf(context, page); }
    assert.ok(side, "the side panel opened");
    // Waits in the panel until the expression is truthy.
    const sideUntil = expression => side(`new Promise((resolve, reject) => { let n = 0; const look = () => { const value = ${expression}; if (value) resolve(value); else if (++n > 100) reject(new Error("not in the panel: " + ${JSON.stringify(expression)})); else setTimeout(look, 50); }; look(); })`);
    const fields = `[document.querySelector("#panelWatchForm .w-card .p-min")?.textContent, document.querySelector("#panelWatchKind [aria-pressed=true]")?.dataset.value, document.querySelector('#panelWatchForm select[aria-label="Which printing"]')?.value]`;
    await sideUntil(`document.querySelector("#panelWatchForm .w-card .p-min")?.textContent === "Hardened Scales"`);
    assert.deepEqual(await side(fields), ["Hardened Scales", "one", "877388"]);
    assert.equal(context.pages().length, tabs, "no tab is opened");
    // The panel is open now: the next card arrives in it, and can be saved without the daily prices.
    await page.goto(product);
    await page.getByRole("button", { name: /Watch Fixture Phoenix/ }).click();
    await sideUntil(`document.querySelector("#panelWatchForm .w-card .p-min")?.textContent === "Fixture Phoenix"`);
    assert.deepEqual(await side(fields), ["Fixture Phoenix", "one", "445566"]);
    await side(`(() => { const price = document.querySelector('#panelWatchForm input[inputmode="decimal"]'); price.value = "3.50"; price.dispatchEvent(new Event("input")); document.querySelector("#panelWatchPrimary").click(); })()`);
    await sideUntil(`document.querySelector("[data-panel-watch]")`);
    const stored = await side(`chrome.storage.local.get(["kaikataWatchlistV1", "kaikataWatchIntentV1"])`);
    assert.equal(stored.kaikataWatchIntentV1, undefined, "the handed-over card is read once");
    assert.equal(stored.kaikataWatchlistV1.entries[0].printing.productId, "445566");
    await side(`chrome.storage.local.remove("kaikataWatchlistV1")`);
    assert.equal(failed, 0);
    console.log("✓ Watch with KAIKATA: opens the side panel, then fills the open panel");
  } finally { await context.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
