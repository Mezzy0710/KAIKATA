import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import "../extension/cartforge-wants-parser.js";
import { matchWatchOffers } from "../src/watchlist-offers.mjs";

const html = await readFile(new URL("./fixtures/pages-2026-12/seller-wants-view.html", import.meta.url), "utf8");
const at = "2026-12-20T08:00:00Z";
const now = Date.parse(at);
const parse = source => globalThis.CartforgeWantsParser.parseWantsPage(source,
  "https://www.cardmarket.com/en/Magic/Users/Seller01/Offers/Singles?idWantslist=1", at);
const page = parse(html);
const offer = page.offers[0];
const rule = {
  id: "watch1", cardName: "Hardened Scales", printing: { productId: "877388" },
  finish: "nonfoil", quantity: 2, targetBasis: "unit", targetCents: 1445,
  filters: { condition: "EX", sellerCountry: "DE", language: "en" },
  createdAt: at, updatedAt: at, paused: false
};
const row = (changes, settings = {}) =>
  matchWatchOffers({ ...rule, ...settings }, { offers: [{ ...offer, ...changes }] }, now).rows[0];
const result = matchWatchOffers(rule, page, now);
assert.equal(result.status, "match");
assert.equal(result.rows[0].seller, "Seller01");
assert.equal(result.rows[0].unitCents, 1445);
assert.equal(result.rows[0].articleId, "2174265687");
assert.equal(result.requiresFreshCheck, true);
assert.equal(row({ price: 14.44 }).status, "match");
for (const [changes, reason] of [
  [{ productId: "877389" }, "product"], [{ foil: true }, "foil"],
  [{ conditionCode: "GD" }, "condition"], [{ language: "German" }, "language"],
  [{ sellerCountry: "France" }, "country"], [{ available: 1 }, "quantity"],
  [{ available: 0 }, "quantity"], [{ price: 14.46 }, "price"]
]) {
  const r = row(changes);
  assert.equal(r.status, "rejected");
  assert.ok(r.rejected.includes(reason));
}
for (const [changes, reason] of [
  [{ productId: null }, "product"], [{ foil: null }, "foil"],
  [{ conditionCode: "?" }, "condition"], [{ language: "" }, "language"],
  [{ sellerCountry: "Unknown" }, "country"], [{ available: null }, "quantity"],
  [{ price: 0 }, "price"], [{ price: 14.449 }, "price"],
  [{ capturedAt: "invalid" }, "invalid-time"], [{ capturedAt: "2026-12-21" }, "invalid-time"]
]) {
  const r = row(changes);
  assert.equal(r.status, "review");
  assert.ok(r.uncertain.includes(reason));
}
const reputation = { filters: { reputationMin: 95 } };
assert.equal(row({}, reputation).status, "review");
assert.equal(row({ sellerReputation: 95 }, reputation).status, "match");
assert.equal(row({ sellerReputation: 94 }, reputation).status, "rejected");
assert.equal(row({ foil: true }, { finish: "foil" }).status, "match");
const meta = { printing: { metacardId: "12", expansion: offer.expansion } };
assert.equal(row({ idMetacard: 12 }, meta).status, "match");
assert.equal(row({ idMetacard: 12, expansion: "Other" }, meta).status, "rejected");
assert.equal(row({}, meta).status, "review");
assert.equal(matchWatchOffers(rule, page, now + 86400000).status, "review");
assert.equal(matchWatchOffers(rule, page, now + 86399999).status, "match");
assert.equal(matchWatchOffers(rule, { ...page, capturedAt: "2026-12-17" }, now).status, "review");
assert.equal(matchWatchOffers(rule, null, now).status, "unavailable");
assert.equal(matchWatchOffers(rule, { offers: [], capturedAt: at }, now).status, "no-match");
assert.equal(matchWatchOffers(rule, { offers: [], capturedAt: at, stoppedReason: "login" }, now).status, "unavailable");
assert.equal(matchWatchOffers({ ...rule, paused: true }, page, now).status, "paused");
assert.equal(matchWatchOffers({ ...rule, targetBasis: "delivered" }, page, now).status, "delivered-unsupported");
const incomplete = matchWatchOffers(rule, { offers: [offer], hits: 3 }, now);
assert.deepEqual(incomplete.gaps, ["partial-capture"]);
assert.equal(incomplete.status, "match", "a witnessed match does not imply full coverage");
const partial = { ...offer, available: 1 };
assert.equal(matchWatchOffers(rule, { offers: [partial, partial] }, now).status, "no-match");
const missing = parse(html.replace(/class="item-count/g, 'class="missing-count'));
assert.equal(missing.offers[0].stockUnknown, true);
assert.equal(matchWatchOffers({ ...rule, quantity: 1 }, missing, now).status, "review");
console.log("✓ Watchlist offer matching, thresholds, unknown fields and incomplete captures");
