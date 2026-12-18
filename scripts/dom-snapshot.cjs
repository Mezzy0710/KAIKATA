#!/usr/bin/env node
// Local guard for the app.mjs split (docs/app-split-plan.md, section 8). Not part of CI.
// Serves the repo statically, loads index.html in headless Chromium, pastes fixtures, clicks
// "Review cart" and "Optimize", and hashes the rendered regions. Scryfall is blocked so the
// output does not depend on the network.
//
//   node scripts/dom-snapshot.cjs --write _private/dom-baseline.json
//   node scripts/dom-snapshot.cjs --compare _private/dom-baseline.json
//
// The raw HTML of each region is written next to the JSON (…/<name>.<fixture>.<region>.html)
// so a mismatch can be diffed.
const { chromium } = require("playwright");
const crypto = require("crypto");
const fs = require("fs");
const http = require("http");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
const FIXTURES = [
  "tests/fixtures/real-cart-2026-09.txt",
  "tests/fixtures/real-cart-2026-12.txt",
  "tests/fixtures/sample-cart-complex-quantity-threshold.txt"
];
const REGIONS = ["#summaryStrip", "#desiredCardsReview", "#optimizationOutput", "#advancedDetails", "#optimizationSummary", "#optimizationNotes"];
const MIME = { ".html": "text/html", ".mjs": "text/javascript", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".txt": "text/plain" };

const [mode, file] = process.argv.slice(2);
if (!["--write", "--compare"].includes(mode) || !file) {
  console.error("Usage: node scripts/dom-snapshot.cjs --write|--compare <baseline.json>");
  process.exit(1);
}

function serve() {
  const server = http.createServer((req, res) => {
    const rel = decodeURIComponent(new URL(req.url, "http://x").pathname).replace(/^\/+/, "") || "index.html";
    const full = path.join(ROOT, rel);
    if (!full.startsWith(ROOT) || !fs.existsSync(full) || fs.statSync(full).isDirectory()) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { "content-type": MIME[path.extname(full)] || "application/octet-stream" });
    res.end(fs.readFileSync(full));
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(server)));
}

const sha = (text) => crypto.createHash("sha256").update(text).digest("hex").slice(0, 16);

async function snapshot(browser, base, fixture) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.route(/scryfall\.com|fonts\.(googleapis|gstatic)\.com/, (route) => route.abort());
  await page.addInitScript(() => { Date.now = () => 1766000000000; });
  await page.goto(`${base}/index.html`);
  await page.waitForSelector("#cartInput");
  await page.waitForTimeout(300);
  await page.fill("#cartInput", fs.readFileSync(path.join(ROOT, fixture), "utf8"));
  await page.click("#parseButton");
  await page.waitForTimeout(500);
  const out = { regions: {}, html: {}, errors };
  const grab = async (stage) => {
    for (const sel of REGIONS) {
      const html = await page.evaluate((s) => document.querySelector(s)?.innerHTML ?? "(missing)", sel);
      out.regions[`${stage}${sel}`] = sha(html);
      out.html[`${stage}${sel}`] = html;
    }
  };
  await grab("parsed:");
  const run = page.locator("#runOptimizationButton, [data-action='optimize'], button:has-text('Optimize')").first();
  if (await run.count()) {
    await run.click();
    await page.waitForTimeout(1500);
  } else {
    out.errors.push("no optimize button found");
  }
  await grab("optimized:");
  // Interactions: expand the first card, raise its quantity, then edit a variant checkbox if any.
  const toggle = page.locator("[data-action='toggle-card']").first();
  if (await toggle.count()) {
    await toggle.click();
    await page.waitForTimeout(150);
    await grab("expanded:");
    const plus = page.locator("[data-action='increment-qty']").first();
    await plus.click();
    await page.waitForTimeout(300);
    await grab("incremented:");
  }
  await page.close();
  return out;
}

(async () => {
  const server = await serve();
  const base = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch();
  const result = {};
  const htmlByKey = {};
  for (const fixture of FIXTURES) {
    const s = await snapshot(browser, base, fixture);
    result[fixture] = { regions: s.regions, errors: s.errors };
    for (const [k, v] of Object.entries(s.html)) htmlByKey[`${path.basename(fixture, ".txt")}.${k.replace(/[:#]/g, "_")}`] = v;
  }
  await browser.close();
  server.close();

  const dir = path.join(path.dirname(path.resolve(file)), path.basename(file, ".json") + "-html");
  const target = mode === "--write" ? dir : dir + "-new";
  fs.mkdirSync(target, { recursive: true });
  for (const [k, v] of Object.entries(htmlByKey)) fs.writeFileSync(path.join(target, k + ".html"), v);

  if (mode === "--write") {
    fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(result, null, 2) + "\n");
    console.log(`baseline written: ${file} (${Object.keys(htmlByKey).length} regions)`);
    const errs = Object.values(result).flatMap((r) => r.errors);
    if (errs.length) console.log("page errors/warnings:", errs);
    return;
  }
  const baseline = JSON.parse(fs.readFileSync(file, "utf8"));
  let bad = 0;
  for (const fixture of FIXTURES) {
    for (const [region, hash] of Object.entries(baseline[fixture].regions)) {
      if (result[fixture].regions[region] !== hash) { bad++; console.log(`DIFF ${fixture} ${region}`); }
    }
    if (JSON.stringify(baseline[fixture].errors) !== JSON.stringify(result[fixture].errors)) { bad++; console.log(`DIFF errors ${fixture}`, result[fixture].errors); }
  }
  console.log(bad ? `${bad} differences (new html in ${target})` : "identical");
  process.exit(bad ? 1 : 0);
})();
