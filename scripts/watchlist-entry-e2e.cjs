// Run with Playwright and the packaged extension. All marketplace pages are local fixtures.
const { chromium } = require("playwright");
const assert = require("node:assert/strict");
const path = require("node:path");
const { routePictures, checkCameras } = require("./panel-e2e-tools.cjs");
const ext = path.resolve(__dirname, "../dist/kaikata-extension");
(async () => {
  const context = await chromium.launchPersistentContext("", {
    channel: "chromium", headless: true,
    args: ["--disable-extensions-except=" + ext, "--load-extension=" + ext, "--host-resolver-rules=MAP * ~NOTFOUND"]
  });
  try {
    context.setDefaultTimeout(8000);
    const wants = "https://www.cardmarket.com/en/Magic/Wants/90000001";
    const product = "https://www.cardmarket.com/en/Magic/Products/Singles/Test/Card";
    await context.route(/^https?:/, route => {
      if (route.request().url() === wants) return route.fulfill({
        path: path.resolve(__dirname, "../tests/fixtures/pages-2026-12/wants-list.html")
      });
      if (route.request().url() === product) return route.fulfill({
        contentType: "text/html", body: '<main><h1>Fixture Phoenix</h1><form><input type="hidden" name="idProduct" value="445566"></form></main>'
      });
      return route.abort();
    });
    const pictures = await routePictures(context);
    const page = await context.newPage();
    await page.goto(wants);
    const newTab = context.waitForEvent("page");
    await page.getByRole("button", { name: /Watch Hardened Scales with KAIKATA/ }).first().click();
    const app = await newTab;
    const field = app.locator('#watchlistForm [name=productId]');
    // While the new tab loads, the empty form can count as visible because the stylesheet that hides
    // it is not there yet. The draft has arrived once the app has filled in the product ID.
    await app.waitForFunction(() => document.querySelector("#watchlistForm [name=productId]")?.value);
    await field.waitFor();
    assert.equal(await field.inputValue(), "877388");
    await app.locator("#watchlistCancelButton").click();
    await page.goto(product);
    await page.getByRole("button", { name: /Watch Fixture Phoenix/ }).click();
    await field.waitFor();
    assert.equal(await field.inputValue(), "445566");
    // Side panel: a watch from a card name alone, any printing by default.
    const { compactPriceGuide } = await import("../src/price-guide-loader.mjs");
    const guide = compactPriceGuide({
      savedAt: Date.now(),
      priceGuide: { createdAt: new Date().toISOString(), priceGuides: [{ idProduct: 1, low: 29.5, trend: 31.2 }] },
      productList: { createdAt: new Date().toISOString(), products: [{ idProduct: 1, name: "Fixture Cavern (V.1)", idExpansion: 10, idMetacard: 500 }] }
    });
    const panel = await context.newPage();
    await panel.setViewportSize({ width: 360, height: 900 });
    await panel.goto(new URL("panel.html", app.url()).href);
    await panel.waitForSelector("#panelHeader[aria-busy=false]");
    await panel.evaluate(value => chrome.storage.local.set({ kaikataPriceGuideV1: value }), guide);
    await panel.reload();
    await panel.waitForSelector("#panelHeader[aria-busy=false]");
    await panel.getByRole("button", { name: /^Watchlist/ }).click();
    const view = panel.locator("#panelWatchlist");
    await view.getByText("Prices from today").waitFor();
    assert.equal(await panel.locator(".watchlist-panel").isVisible(), false);
    await panel.locator("#panelWatchPrimary").click();
    assert.equal(await view.getByLabel("Printing", { exact: true }).inputValue(), "any");
    await view.getByLabel("Card", { exact: true }).fill("cavern");
    await view.getByRole("button", { name: "Fixture Cavern", exact: true }).click();
    await view.getByLabel("Tell me at or below").fill("28.00");
    assert.match(await view.innerText(), /Trend now €31[.]20 · lowest €29[.]50/);
    assert.equal(await panel.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), true);
    await panel.locator("#panelWatchPrimary").click();
    await view.locator("[data-panel-watch]").waitFor();
    assert.match(await view.locator("[data-panel-watch]").innerText(), /your price €28[.]00/);
    await view.locator("[data-panel-watch] summary").click();
    assert.match(await view.innerText(), /EX\s+or better · Below €28[.]00 · English · Any printing/);
    // Card pictures: nothing is asked while the pointer only passes; resting on the camera asks once.
    await view.locator("[data-panel-watch] summary").click();
    const camera = view.getByRole("button", { name: "Show Fixture Cavern" });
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
    await view.getByLabel("Card pictures").uncheck();
    assert.equal(await camera.count(), 0);
    await panel.reload();
    await panel.waitForSelector("#panelHeader[aria-busy=false]");
    await panel.getByRole("button", { name: /^Watchlist/ }).click();
    await view.getByText("Prices from today").waitFor();
    assert.equal(await view.getByLabel("Card pictures").isChecked(), false);
    assert.equal(await camera.count(), 0);
    await view.getByLabel("Card pictures").check();
    assert.equal(await camera.count(), 1);
    console.log("✓ Card pictures: only on rest, fits at 360 px, keyboard, pin, switch");
    console.log("✓ Panel watchlist: card search, any printing, saved without a product ID");
    // Edit a saved watch: filled in, saved in place.
    if (!(await view.locator("[data-panel-watch]").evaluate(node => node.open))) await view.locator("[data-panel-watch] summary").click();
    await view.getByRole("button", { name: "Edit", exact: true }).click();
    assert.equal(await view.getByLabel("Tell me at or below").inputValue(), "28.00");
    await view.getByLabel("Tell me at or below").fill("25.50");
    await view.getByLabel("Condition", { exact: true }).selectOption("NM");
    assert.equal(await panel.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), true);
    if (process.env.E2E_SHOT) await panel.screenshot({ path: path.join(process.env.E2E_SHOT, "edit-watch.png") });
    await panel.getByRole("button", { name: "Save changes" }).click();
    await view.getByText(/Below €25[.]50 · /).waitFor({ state: "attached" });
    assert.equal(await view.locator("[data-panel-watch] summary .cond").textContent(), "NM");
    assert.equal(await view.locator("[data-panel-watch]").count(), 1);
    console.log("✓ Panel watchlist: a saved watch can be edited");
    // Price shock emails: the wants list open in the first tab was read; the link holds the whole list.
    await page.goto(wants);
    await panel.reload();
    await panel.waitForSelector("#panelHeader[aria-busy=false]");
    await panel.getByRole("button", { name: /^Watchlist/ }).click();
    const shocks = view.locator('details[data-key="shock-emails"]');
    await shocks.locator("summary").click();
    await shocks.getByLabel("Your price archive on GitHub").fill("me/archive");
    await shocks.getByLabel("Your price archive on GitHub").press("Tab");
    await shocks.getByRole("checkbox").first().check();
    const link = shocks.getByRole("link", { name: /Send 13 cards to GitHub/ });
    const issue = new URL(await link.getAttribute("href"));
    assert.equal(issue.origin + issue.pathname, "https://github.com/me/archive/issues/new");
    assert.match(issue.searchParams.get("body"), /KAIKATA watchlist v1, 13 lines\ncard 500 nonfoil Fixture Cavern\n/);
    assert.equal(await panel.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), true);
    if (process.env.E2E_SHOT) {
      await shocks.scrollIntoViewIfNeeded();
      await panel.screenshot({ path: path.join(process.env.E2E_SHOT, "shock-emails.png"), fullPage: true });
    }
    const opened = context.waitForEvent("page");
    await link.click();
    await opened;
    await shocks.getByText("Up to date").waitFor();
    console.log("✓ Price shock emails: wants list and watch in one prefilled GitHub issue");
    console.log("✓ Wants opens a draft and product reuses the existing app tab");
  } finally { await context.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
