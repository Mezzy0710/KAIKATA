// The owner's test of 23 Dec 2026: one Shopping Wizard result (9 sellers, 29 copies, 215,83 €) and the
// stock pages of five of its sellers, saved from Cardmarket and anonymized with
// scripts/anonymize-page.mjs (tests/fixtures/pages-2026-12-23). From the pages' HTML through the
// extension's own readers and capture to the plan.
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import vm from "node:vm";
import { __testing } from "../src/app.mjs";
import { ui } from "../src/app-context.mjs?v=20261225y4";
import { runPlanOptimization } from "../src/candidates-flow.mjs?v=20261225y4";
import { createExtensionHost, host } from "../src/host.mjs?v=20261225y4";
import { parseExtractedCartPayload } from "../src/importer.mjs?v=20261225y4";
import { wizardCaptureToCartPayload } from "../src/offer-demand-adapter.mjs?v=20261225z1";

const { state, buildOfferGroups } = __testing;
const DIR = new URL("./fixtures/pages-2026-12-23/", import.meta.url);
const LIST = "90000001";
const plain = (value) => JSON.parse(JSON.stringify(value));
const round = (value) => Math.round(value * 100) / 100;
const extension = { URL };
for (const name of ["wants-parser", "wizard-parser", "wants-flow", "stock-capture"]) {
  vm.runInNewContext(await readFile(new URL(`../extension/cartforge-${name}.js`, import.meta.url), "utf8"), extension);
}
const { CartforgeWantsParser: parser, CartforgeWizardParser: wizardParser, CartforgeStockCapture: Capture } = extension;
const files = (await readdir(DIR)).filter((name) => name.endsWith(".html")).sort();
const pages = Object.fromEntries(await Promise.all(files.map(async (name) => [name, await readFile(new URL(name, DIR), "utf8")])));
const sourceUrl = (html) => (html.match(/<meta name="kaikata-source-url" content="([^"]*)"/) || [])[1] || "";
const SELLER_PAGES = ["seller-01.html", "seller-02.html", "seller-05.html", "seller-07.html", "seller-09.html"];

host.surface = "panel";
console.info = () => {};
ui.render = () => {};
state.shippingData = JSON.parse(await readFile(new URL("../shipping_data.json", import.meta.url), "utf8"));

const failures = [];
async function test(title, run) {
  try { await run(); console.log(`✓ ${title}`); } catch (error) { failures.push(title); console.error(`✗ ${title}\n  ${String(error.message).split("\n").slice(0, 12).join("\n  ")}`); }
}

// ── 1. Nothing personal in the fixtures ─────────────────────────────────────────────────────
await test("the fixtures name no user, list, token or account", () => {
  assert.deepEqual(files, ["seller-01.html", "seller-02.html", "seller-05.html", "seller-07.html", "seller-09.html", "wizard-results.html"]);
  for (const [name, html] of Object.entries(pages)) {
    const users = [...html.matchAll(/\/Users\/([A-Za-z0-9_-]+)/g)].map(([, user]) => user);
    assert.ok(users.length > 0 && users.every((user) => /^Seller0[1-9]$/.test(user)), `${name}: users ${[...new Set(users)].join(", ")}`);
    assert.ok([...html.matchAll(/\/Wants\/(\d{5,})|idWantslist=(\d+)/g)].every((match) => /^900000\d\d$/.test(match[1] || match[2])), `${name}: wants-list id`);
    assert.ok(!/<script\b/i.test(html), `${name}: script`);
    assert.ok(!/[0-9a-f]{32,}/.test(html), `${name}: token`);
    assert.ok(!/name="__cmtkn"\s+value="(?!TOKEN")/.test(html), `${name}: form token`);
    assert.ok(!/@[A-Za-z0-9-]+\.[a-z]{2,}/.test(html), `${name}: mail address`);
    assert.ok(!/account-dropdown|totalCreditMainNav|shipping-address/i.test(html), `${name}: account header or address`);
    assert.ok(sourceUrl(html).startsWith("https://www.cardmarket.com/en/Magic/"), `${name}: source address`);
  }
  assert.equal(sourceUrl(pages["wizard-results.html"]), "https://www.cardmarket.com/en/Magic/Wants/ShoppingWizard/Results/fixture");
});

// ── 2. The Wizard result ────────────────────────────────────────────────────────────────────
const wizardData = plain(wizardParser.parseWizardResults(pages["wizard-results.html"]));
await test("the Wizard result reads as 9 sellers, 29 copies, 179,31 € + 36,52 € = 215,83 €", () => {
  assert.deepEqual(wizardData.warnings, []);
  assert.deepEqual(wizardData.summary, { wantedArticles: 29, articleValue: 179.31, articles: 29, shipping: 36.52, shipments: 9, total: 215.83 });
  assert.equal(wizardData.sellers.length, 9);
  assert.equal(wizardData.sellers.reduce((sum, seller) => sum + seller.articles.reduce((copies, row) => copies + row.quantity, 0), 0), 29);
  assert.equal(round(wizardData.sellers.reduce((sum, seller) => sum + seller.total, 0)), 215.83);
  for (const seller of wizardData.sellers) {
    assert.deepEqual(seller.warnings, [], seller.sellerName);
    assert.equal(round(seller.articleValue + seller.shipping), seller.total, seller.sellerName);
    assert.equal(round(seller.articles.reduce((sum, row) => sum + row.unitPrice * row.quantity, 0)), seller.articleValue, seller.sellerName);
  }
  assert.deepEqual(wizardData.sellers.map((seller) => seller.country), ["Spain", "Bulgaria", "Italy", "Italy", "Germany", "Germany", "Cyprus", "Spain", "Germany"]);
  const swamps = wizardData.sellers[2].articles;
  assert.deepEqual(swamps.map((row) => [row.cardName, row.quantity, row.unitPrice, row.foil]), [["Swamp (V.1)", 7, 0.47, true], ["Swamp (V.2)", 7, 0.47, true], ["Swamp (V.3)", 7, 0.35, true]]);
});

// ── 3. The five seller pages ────────────────────────────────────────────────────────────────
const read = Object.fromEntries(SELLER_PAGES.map((name) => [name, plain(parser.parseWantsPage(pages[name], sourceUrl(pages[name])))]));
await test("each seller page is one complete, unfiltered page of the same wants list", () => {
  const counts = { "seller-01.html": 17, "seller-02.html": 4, "seller-05.html": 3, "seller-07.html": 2, "seller-09.html": 2 };
  for (const [name, page] of Object.entries(read)) {
    assert.equal(page.isChallenge, false, name);
    assert.equal(page.offers.length, counts[name], name);
    assert.equal(page.meta.hits, counts[name], name);
    assert.deepEqual([page.meta.page, page.meta.pages, page.meta.filtered, page.meta.wantsListId], [1, 1, false, LIST], name);
    assert.equal(page.meta.sellerName, `Seller${name.slice(7, 9)}`, name);
    assert.ok(page.offers.every((offer) => Capture.isReadableOffer(offer)), `${name}: unreadable offer`);
  }
});
await test("every article the Wizard chose at these sellers is on the seller's page, same price and enough copies", () => {
  for (const [name, page] of Object.entries(read)) {
    const seller = wizardData.sellers.find((entry) => entry.sellerName === page.meta.sellerName);
    assert.equal(page.meta.sellerCountry, seller.country, name);
    for (const article of seller.articles) {
      const offer = page.offers.find((entry) => entry.idArticle === article.idArticle);
      assert.ok(offer, `${name}: article ${article.idArticle} (${article.cardName})`);
      assert.deepEqual([offer.price, String(offer.productId), offer.foil, offer.conditionCode, offer.language], [article.unitPrice, String(article.idProduct), article.foil, article.condition, article.language], article.cardName);
      assert.ok(offer.available >= article.quantity, article.cardName);
    }
  }
});

// ── 4. The plan ─────────────────────────────────────────────────────────────────────────────
// Reads each page like "Read this page" does and hands the stored stock to the app.
async function stock() {
  const data = {};
  const storage = { get: async (keys) => Object.fromEntries([keys].flat().map((key) => [key, data[key]])), set: async (values) => Object.assign(data, plain(values)) };
  const now = Date.now();
  for (const name of SELLER_PAGES) {
    const done = await Capture.capture({ parser, storage, now, sleep: async () => {}, fetchPage: async () => { throw new Error("no request expected"); }, mode: "page", pageUrl: sourceUrl(pages[name]), html: pages[name] });
    assert.equal(done.ok, true, `${name}: ${done.error}`);
  }
  const app = createExtensionHost({ chrome: { storage: { local: storage } }, flow: extension.CartforgeWantsFlow, now: () => now });
  return plain((await app.getCandidates({ wantsListIds: [LIST] })).sellers);
}
function importWizard() {
  const parsed = parseExtractedCartPayload(JSON.stringify(wizardCaptureToCartPayload({ data: wizardData })), state.shippingData).parsed;
  Object.assign(state, { parsed, activeDemandGroups: null, demandAmbiguities: [], variantPreferences: {}, candidateSellers: [], candidateExcluded: null, candidateFallback: false, optimizationResult: null });
  state.desiredQuantityByCard = Object.fromEntries(buildOfferGroups(parsed.sellers).map((group) => [group.cardName, group.requiredQuantity]));
  return parsed;
}
const copies = (result) => result.selectedOffers.reduce((sum, offer) => sum + offer.requiredQuantity, 0);
const captures = await stock();

await test("the five pages arrive as complete stock of the result's wants list: 28 offers", () => {
  assert.deepEqual(captures.map((entry) => [entry.sellerName, entry.offers.length, entry.complete, entry.filtered, entry.wantsListId]),
    [["Seller01", 17, true, false, LIST], ["Seller02", 4, true, false, LIST], ["Seller05", 3, true, false, LIST], ["Seller07", 2, true, false, LIST], ["Seller09", 2, true, false, LIST]]);
});

await test("without stock the plan is the Wizard result: 215,83 € plus 0,39 € estimated trustee fee, no saving", () => {
  importWizard();
  const result = plain(runPlanOptimization());
  assert.equal(round(result.selectedTotal), 216.22);
  assert.deepEqual([round(result.cardTotal), round(result.shippingTotal), round(result.trusteeTotal)], [179.31, 36.52, 0.39]);
  assert.equal(round(result.savings), 0);
  assert.equal(result.usedSellers.length, 9);
  assert.equal(copies(result), 29);
  assert.ok(result.selectedOffers.every((offer) => offer.source !== "candidate"));
});

await test("with the five pages one card moves: Crystalline Entity to Seller01, 8 parcels, 0,52 € less", () => {
  importWizard();
  state.candidateSellers = captures;
  const result = plain(runPlanOptimization());
  const impact = plain(state.candidateImpact);
  assert.equal(round(result.selectedTotal), 215.7);
  assert.equal(round(result.comparisonTotal), 216.22);
  assert.equal(round(result.savings), 0.52);
  assert.deepEqual([round(result.cardTotal), round(result.shippingTotal), round(result.trusteeTotal)], [179.75, 35.56, 0.39]);
  assert.equal(result.estimated, true);
  assert.equal(result.partialPlan, false);
  assert.deepEqual(result.insufficientGroups, []);
  assert.deepEqual(result.unshownCopies, []);
  assert.equal(result.usedSellers.length, 8);
  assert.equal(copies(result), 29);
  const adds = result.selectedOffers.filter((offer) => offer.source === "candidate");
  assert.deepEqual(adds.map((offer) => [offer.sellerName, offer.cardName, offer.requiredQuantity, offer.itemIndex]), [["Seller01", "Crystalline Entity", 1, "cand:2221526557"]]);
  assert.ok(!result.selectedOffers.some((offer) => offer.sellerName === "Seller07"), "Seller07 is left out");
  assert.deepEqual([impact.state, impact.savings, impact.offersChecked, impact.sellersChecked, impact.estimate], ["improved", 0.52, 28, 5, true]);
  assert.deepEqual(impact.breakdown, { inCart: 6, otherCards: 0, alreadyInCart: 5, otherPrinting: 17 });
  // No list is applied, so a card stays in the printing, condition and language the Wizard chose:
  // Seller05's Phyrexian Tower (EX, Modern Horizons 3, 29,00 €) is not the Stardates one.
  for (const offer of adds) {
    const page = read[`seller-${offer.sellerName.slice(-2)}.html`];
    const row = page.offers.find((entry) => `cand:${entry.idArticle}` === offer.itemIndex);
    assert.ok(row && row.available >= offer.requiredQuantity, "planned beyond the page's copies");
    const chosen = wizardData.sellers.flatMap((seller) => seller.articles).find((article) => article.cardName === offer.cardName);
    assert.deepEqual([String(row.productId), row.foil, row.conditionCode, row.language], [String(chosen.idProduct), chosen.foil, chosen.condition, chosen.language]);
  }
});

await test("the same pages read twice give the same plan", () => {
  const totals = [];
  for (let run = 0; run < 2; run += 1) {
    importWizard();
    state.candidateSellers = plain(captures);
    totals.push(round(runPlanOptimization().selectedTotal));
  }
  assert.deepEqual(totals, [215.7, 215.7]);
});

if (failures.length) { console.error(`${failures.length} failed: capture-2026-12-23`); process.exit(1); }
console.log("✓ capture-2026-12-23: Wizard result and five seller pages of 23 Dec 2026");
