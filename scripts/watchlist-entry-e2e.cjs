// Run with Playwright and the packaged extension. All marketplace pages are local fixtures.
const { chromium } = require("playwright");
const assert = require("node:assert/strict");
const path = require("node:path");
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
    await panel.getByRole("button", { name: /Watchlist.*Get told/ }).click();
    const view = panel.locator("#panelWatchlist");
    await view.getByText("loaded today").waitFor();
    assert.equal(await panel.locator(".watchlist-panel").isVisible(), false);
    await panel.locator("#panelWatchPrimary").click();
    assert.equal(await view.locator('[data-printing="any"]').getAttribute("aria-pressed"), "true");
    await view.getByLabel("Card", { exact: true }).fill("cavern");
    await view.getByRole("button", { name: "Fixture Cavern", exact: true }).click();
    await view.getByLabel("Price per card, below").fill("28.00");
    assert.match(await view.innerText(), /Trend now €31[.]20 · lowest €29[.]50/);
    assert.equal(await panel.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), true);
    await panel.locator("#panelWatchPrimary").click();
    await view.locator("[data-panel-watch]").waitFor();
    assert.match(await view.innerText(), /Below €28[.]00 · Excellent or better · English · Any printing/);
    console.log("✓ Panel watchlist: card search, any printing, saved without a product ID");
    console.log("✓ Wants opens a draft and product reuses the existing app tab");
  } finally { await context.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
