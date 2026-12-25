#!/usr/bin/env node
// Runs the real extension content script (extension/content-script.js) against a saved,
// anonymized cart page in headless Chromium and writes the CARTFORGE_CART= payload it copies.
//
//   node scripts/extract-cart-fixture.cjs tests/fixtures/pages-2026-12/cart.html tests/fixtures/real-cart-2026-12.txt
//
// Needs Playwright with Chromium (local only; not part of CI). Cardmarket's stylesheets are not
// in the fixture, so Bootstrap's responsive display classes are emulated at a 1400 px desktop
// width; that is what decides which of the desktop/mobile row copies innerText sees.
// extractedAt is pinned so a re-run gives a byte-identical file.
const { chromium } = require("playwright");
const fs = require("fs");
const path = require("path");

const [input, output] = process.argv.slice(2);
if (!input || !output) {
  console.error("Usage: node scripts/extract-cart-fixture.cjs <cart.html> <payload.txt>");
  process.exit(1);
}
const ROOT = path.resolve(__dirname, "..");
const display = (prefix) => ["none", "inline", "inline-block", "block", "flex", "inline-flex", "table", "table-cell"]
  .map((value) => `.d-${prefix}${value}{display:${value}!important}`).join("");
const BOOTSTRAP_DISPLAY = [
  display(""),
  `@media (min-width:576px){${display("sm-")}}`,
  `@media (min-width:768px){${display("md-")}}`,
  `@media (min-width:992px){${display("lg-")}}`,
  ".collapse:not(.show),.modal,.dropdown-menu,.tooltip{display:none!important}"
].join("\n");

(async () => {
  const html = fs.readFileSync(input, "utf8").replace("</head>", `<style>${BOOTSTRAP_DISPLAY}</style></head>`);
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext({ viewport: { width: 1400, height: 1000 } });
    await context.route("**/*", (route) => route.abort());
    const page = await context.newPage();
    page.on("pageerror", (error) => console.error("page error:", error.message));
    await page.setContent(html, { waitUntil: "domcontentloaded" });
    await page.evaluate(() => {
      const later = (callback, value) => setTimeout(() => callback && callback(value), 0);
      window.chrome = {
        storage: {
          local: { get: (keys, callback) => later(callback, {}), set: (items, callback) => later(callback), remove: (keys, callback) => later(callback) },
          onChanged: { addListener() {} }
        },
        runtime: { onMessage: { addListener() {} }, sendMessage() {}, getURL: (value) => value, id: "fixture" }
      };
      Object.defineProperty(navigator, "clipboard", { value: { writeText: async (text) => { window.__copied = text; } } });
    });
    for (const file of ["extension/cartforge-language.js", "extension/cartforge-matching.js", "extension/cartforge-page-health.js", "extension/content-script.js"]) {
      await page.addScriptTag({ content: fs.readFileSync(path.join(ROOT, file), "utf8") });
    }
    await page.waitForSelector('[data-cartforge-action="copy"]', { state: "attached", timeout: 10000 });
    await page.evaluate(() => document.querySelector('[data-cartforge-action="copy"]').click());
    await page.waitForFunction(() => window.__copied, null, { timeout: 10000 });
    const copied = await page.evaluate(() => window.__copied);
    const payload = JSON.parse(copied.slice("CARTFORGE_CART=".length));
    payload.url = "https://www.cardmarket.com/en/Magic/ShoppingCart";
    payload.extractedAt = "2026-12-18T00:00:00.000Z";
    fs.writeFileSync(output, `CARTFORGE_CART=${JSON.stringify(payload, null, 2)}`);
    console.log(`${output}: ${payload.sellers.length} sellers, ${payload.sellers.reduce((sum, seller) => sum + seller.items.length, 0)} rows, warnings: ${payload.warnings.length}`);
  } finally {
    await browser.close();
  }
})();
