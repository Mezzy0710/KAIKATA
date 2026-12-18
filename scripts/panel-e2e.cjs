#!/usr/bin/env node
// Local end-to-end check of the side panel flow in real Chromium (not part of CI):
//   read cart → review → optimize → confirm → row marks on the cart tab → reload keeps state.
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

const ROOT = path.resolve(__dirname, "..");
const EXT = path.join(ROOT, "dist", "kaikata-extension");
const CART_URL = "https://www.cardmarket.com/en/Magic/ShoppingCart";
const display = (prefix) => ["none", "inline", "inline-block", "block", "flex", "inline-flex", "table", "table-cell"]
  .map((value) => `.d-${prefix}${value}{display:${value}!important}`).join("");
const BOOTSTRAP = [display(""), `@media (min-width:576px){${display("sm-")}}`, `@media (min-width:768px){${display("md-")}}`,
  `@media (min-width:992px){${display("lg-")}}`, ".collapse:not(.show),.modal,.dropdown-menu,.tooltip{display:none!important}"].join("\n");

const results = [];
const check = (name, ok, detail = "") => { results.push(ok); console.log(`${ok ? "✓" : "✗"} ${name}${ok ? "" : ` — ${detail}`}`); };

(async () => {
  if (!fs.existsSync(path.join(EXT, "manifest.json"))) throw new Error("Run node scripts/package-extension.mjs --no-zip first.");
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "kaikata-e2e-"));
  const context = await chromium.launchPersistentContext(profile, {
    channel: "chromium",
    headless: true,
    viewport: { width: 1400, height: 1000 },
    args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`]
  });
  try {
    let worker = context.serviceWorkers()[0] || await context.waitForEvent("serviceworker");
    const extId = new URL(worker.url()).host;
    const html = fs.readFileSync(path.join(ROOT, "tests/fixtures/pages-2026-12/cart.html"), "utf8").replace("</head>", `<style>${BOOTSTRAP}</style></head>`);
    let health = process.env.E2E_BROKEN ? html.replace(/<section id="seller/g, '<section id="vendor') : html;
    await context.route("https://www.cardmarket.com/**", (route) => route.fulfill({ status: 200, contentType: "text/html", body: health }));

    const cart = await context.newPage();
    await cart.goto(CART_URL);
    await cart.waitForSelector("#cartforge-cardmarket-extractor", { timeout: 15000 });
    const cartTabId = await worker.evaluate(async () => (await chrome.tabs.query({ url: "https://www.cardmarket.com/*" }))[0].id);

    const openPanel = async () => {
      const panel = await context.newPage();
      await panel.addInitScript(({ id, url }) => {
        if (!location.protocol.startsWith("chrome-extension")) return;
        chrome.tabs.query = async () => [{ id, url, active: true }];
      }, { id: cartTabId, url: CART_URL });
      panel.on("pageerror", (e) => console.log("panel page error:", e.message));
      await panel.goto(`chrome-extension://${extId}/app/panel.html`);
      await panel.waitForSelector("#panelBar:not(.hidden)", { timeout: 10000 });
      return panel;
    };

    let panel = await openPanel();
    await panel.waitForFunction(() => document.querySelector("#panelPageType").textContent === "Cart");
    check("panel shows the page type (Cart)", true);
    check("panel surface class", await panel.evaluate(() => document.body.classList.contains("surface-panel")));

    if (process.env.E2E_BROKEN) {
      await panel.click("#panelReadCartButton");
      await panel.waitForFunction(() => /Cardmarket page changed/.test(document.querySelector("#panelMessage").textContent), null, { timeout: 10000 });
      check("changed page is reported, nothing imported", (await panel.inputValue("#cartInput")) === "");
      console.log(await panel.locator("#panelMessage").innerText());
    } else {
      if (process.env.E2E_SHOT) await panel.setViewportSize({ width: 420, height: 900 });
      if (process.env.E2E_SHOT) await panel.screenshot({ path: path.join(process.env.E2E_SHOT, "panel-1-cart-page.png") });
      await panel.click("#panelReadCartButton");
      await panel.waitForFunction(() => document.querySelector("#cartInput").value.length > 100, null, { timeout: 10000 });
      check("Read cart imported the cart", true);
      await panel.waitForSelector("#runOptimizationButton", { timeout: 10000 });
      await panel.click("#runOptimizationButton");
      await panel.waitForSelector("#confirmPlanButton", { timeout: 15000 });
      const total = (await panel.locator("#optimizationSummary").innerText()).replace(/\s+/g, " ").slice(0, 80);
      check("optimized", true, total);
      if (process.env.E2E_SHOT) await panel.screenshot({ path: path.join(process.env.E2E_SHOT, "panel-2-optimized.png"), fullPage: false });
      await panel.click("#confirmPlanButton");
      await panel.waitForFunction(() => /Saved\./.test(document.querySelector("#confirmPlanStatus")?.textContent || ""), null, { timeout: 10000 });
      check("confirm did not open a new tab", context.pages().filter((p) => p.url() !== "about:blank").length === 2, context.pages().map((p) => p.url()).join(" | "));
      await cart.waitForSelector("[data-cartforge-mark]", { timeout: 15000 });
      const marks = await cart.locator("[data-cartforge-mark]").count();
      check("row marks appear on the open cart tab", marks > 0, String(marks));

      // Reload keeps the cart and the optimization.
      await panel.waitForTimeout(800);
      await panel.close();
      panel = await openPanel();
      await panel.waitForSelector("#confirmPlanButton", { timeout: 15000 });
      check("reload restores the cart and re-optimizes", (await panel.inputValue("#cartInput")).length > 100);
    }
  } finally {
    await context.close();
    fs.rmSync(profile, { recursive: true, force: true });
  }
  if (results.some((ok) => !ok)) process.exit(1);
})().catch((error) => { console.error(error); process.exit(1); });
