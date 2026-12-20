// Run after packaging. Uses only seeded local storage in a disposable Chromium profile.
const { chromium } = require("playwright");
const assert = require("node:assert/strict");
const path = require("node:path");
const ext = path.resolve(__dirname, "../dist/kaikata-extension");
(async () => {
  const context = await chromium.launchPersistentContext("", {
    channel: "chromium", headless: true,
    args: ["--disable-extensions-except=" + ext, "--load-extension=" + ext]
  });
  try {
    const worker = context.serviceWorkers()[0] || await context.waitForEvent("serviceworker");
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.goto(new URL("alerts.html", worker.url()).href);
    page.setDefaultTimeout(5000);
    await page.getByText("No alerts yet.", { exact: false }).waitFor();
    await page.evaluate(async () => {
      const now = new Date().toISOString();
      await chrome.storage.local.set({
        kaikataWatchlistV1: { schemaVersion: 1, entries: [{ id: "demo", cardName: "Demo card",
          printing: { productId: "123" }, finish: "foil", quantity: 1, targetCents: 500,
          targetBasis: "unit", createdAt: now, updatedAt: now, paused: false }] },
        kaikataPriceGuideV1: { schemaVersion: 1, savedAt: Date.now(), priceGuideCreatedAt: now,
          products: [{ idProduct: 123, "low-foil": 5 }] }
      });
    });
    await page.getByText(/Guide low.*€5.00/).waitFor();
    await page.getByText("Mark read").click();
    await page.getByText("Mark read").waitFor({ state: "hidden" });
    await page.getByText("Mute this watch").click();
    await page.getByText("Unmute Demo card").waitFor();
    await page.reload();
    await page.getByText("Unmute Demo card").click();
    await page.getByText("Mute this watch").waitFor();
    await page.getByText("Check saved data").click();
    await page.reload();
    await page.getByText("Mute this watch").waitFor();
    assert.equal(await page.locator("article").count(), 1);
    assert.equal(await page.getByText("Mark read").count(), 0);
    assert.deepEqual(errors, []);
    console.log("✓ local guide update, alert history, acknowledgement, mute and reload");
  } finally { await context.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
