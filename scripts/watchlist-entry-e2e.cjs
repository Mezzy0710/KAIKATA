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
    await field.waitFor();
    assert.equal(await field.inputValue(), "877388");
    await app.locator("#watchlistCancelButton").click();
    await page.goto(product);
    await page.getByRole("button", { name: /Watch Fixture Phoenix/ }).click();
    await field.waitFor();
    assert.equal(await field.inputValue(), "445566");
    console.log("✓ Wants opens a draft and product reuses the existing app tab");
  } finally { await context.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
