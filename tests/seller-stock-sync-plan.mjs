import assert from "node:assert/strict";
import { adoptedSellerStockRun, buildSellerStockPlan, deriveSellerStockSource, reusableCapture } from "../src/seller-stock-sync.mjs";

const now = Date.parse("2026-12-21T18:00:00Z");
const parsedSellers = [
  { sellerName: "Seller01" },
  { sellerName: " Seller02 " },
  { sellerName: "Seller02" },
  { sellerName: "Seller 4" },
  { sellerName: "" }
];
const source = deriveSellerStockSource({ parsedSellers, parsedSource: "cardforge", now });
assert.equal(source.source, "cart");
assert.deepEqual(source.sellers.map(seller => seller.sellerName), ["Seller01", "Seller02"]);
assert.equal(source.missingSellerCount, 2, "unnamed and placeholder seller rows are surfaced, duplicate named rows are not counted as missing");

const wizardCapture = {
  capturedAt: new Date(now - 1000).toISOString(),
  data: { sellers: [{ sellerName: "Wizard seller 1" }, { sellerName: "Seller03" }] }
};
const wizardSource = deriveSellerStockSource({ wizardCapture, now });
assert.equal(wizardSource.source, "Wizard result");
assert.deepEqual(wizardSource.sellers.map(seller => seller.sellerName), ["Seller03"]);
assert.equal(wizardSource.missingSellerCount, 1);
assert.equal(deriveSellerStockSource({ wizardCapture: { ...wizardCapture, capturedAt: new Date(now - 25 * 60 * 60 * 1000).toISOString() }, now }).staleWizard, true);

const plan = buildSellerStockPlan({
  sellers: parsedSellers,
  source: "cart",
  wantsListId: "90000001",
  now,
  captures: [
    { sellerName: "seller01", wantsListId: "90000001", capturedAt: new Date(now - 5000).toISOString(), complete: true, offers: [{ idArticle: "1" }] },
    { sellerName: "Seller02", wantsListId: "other-list", capturedAt: new Date(now - 5000).toISOString(), offers: [{ idArticle: "2" }] }
  ]
});
assert.equal(plan.sellerCount, 2);
assert.equal(plan.cachedCount, 1);
assert.equal(plan.cachedOffers, 1);
assert.equal(plan.targets.length, 1);
assert.equal(plan.canRun, true);
assert.equal(plan.pageBudget, 40);
const url = new URL(plan.targets[0].url);
assert.equal(url.pathname, "/en/Magic/Users/Seller02/Offers/Singles");
assert.equal(url.searchParams.get("idWantslist"), "90000001");
assert.equal(url.searchParams.get("sortBy"), "name_asc");
assert.equal(plan.minPages, 1);
assert.equal(plan.maxPages, 40);
assert.match(plan.estimatedDuration, /0 sec–3 min/);

const partial = { sellerName: "Seller01", wantsListId: "90000001", capturedAt: new Date(now - 1000).toISOString(), hits: 60, complete: false, offers: [{ idArticle: "1" }] };
assert.equal(reusableCapture(partial, "90000001", now), false, "nonempty partial captures must be fetched again");
assert.equal(buildSellerStockPlan({ sellers: [{ sellerName: "Seller01" }], wantsListId: "90000001", captures: [partial], now }).targets.length, 1);
assert.equal(reusableCapture({ ...partial, complete: true }, "90000001", now), true, "complete captures are reusable");
assert.equal(reusableCapture({ ...partial, hits: 0 }, "90000001", now), true, "confirmed zero-hit captures are reusable");

const noList = buildSellerStockPlan({ sellers: parsedSellers, wantsListId: "" });
assert.equal(noList.targets.length, 0, "no seller URL is generated without the selected list id");
assert.equal(noList.canRun, false);

assert.deepEqual(adoptedSellerStockRun({ lock: null, busy: true, runId: "own-1", tabId: 7 }), { runId: "own-1", tabId: 7 }, "own run keeps its id while the lock is not written yet");
assert.deepEqual(adoptedSellerStockRun({ lock: null, busy: false, runId: "old", tabId: 7 }), { runId: "", tabId: null }, "no lock and no own run clears the id");
assert.deepEqual(adoptedSellerStockRun({ lock: { runId: "other", tabId: 3 }, busy: false }), { runId: "other", tabId: 3 }, "a reopened panel follows the live lock");
assert.deepEqual(adoptedSellerStockRun({ lock: { runId: "own-1", tabId: 7 }, busy: true, runId: "own-1", tabId: 7 }), { runId: "own-1", tabId: 7 });

console.log("✓ seller-stock-sync-plan: cart/Wizard names, freshness, URL plan, selected list and bounded estimate");
