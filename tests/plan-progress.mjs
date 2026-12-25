// The cart against the confirmed plan: what "Read cart again" means in Check, for cart plans and
// Wizard plans, on the anonymized December pages. The rows are matched by the extension's own
// matcher (extension/cartforge-matching.js), the way the cart page's content script does it.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";
import { __testing } from "../src/app.mjs";
import { optimizeWithCandidates } from "../src/candidate-impact.mjs?v=20261225z6";
import { anyPrintingListings, buildConfirmedPlan } from "../src/confirmed-plan.mjs?v=20261225z6";
import { parseExtractedCartPayload } from "../src/importer.mjs?v=20261225z6";
import { wizardCaptureToCartPayload } from "../src/offer-demand-adapter.mjs?v=20261225z6";
import { planProgress } from "../src/plan-progress.mjs?v=20261225z6";
import { classifyCartRead } from "../src/panel-step-cart.mjs?v=20261225z6";
import { summarizeConfirmedPlan } from "../src/panel-steps.mjs?v=20261225z6";

const { state, buildOfferGroups, optimizeCart } = __testing;
const read = (path) => readFile(new URL(path, import.meta.url), "utf8");
const plain = (value) => JSON.parse(JSON.stringify(value));
const shippingData = JSON.parse(await read("../shipping_data.json"));
state.shippingData = shippingData;
state.variantPreferences = {};

const cartText = await read("fixtures/real-cart-2026-12.txt");
const cart = parseExtractedCartPayload(cartText, shippingData).parsed;
const cartPayload = JSON.parse(cartText.slice(cartText.indexOf("{")));
const sandbox = { URL };
for (const name of ["wants-parser", "wizard-parser", "matching"]) vm.runInNewContext(await read(`../extension/cartforge-${name}.js`), sandbox);
const wizardData = plain(sandbox.CartforgeWizardParser.parseWizardResults(await read("fixtures/pages-2026-12/wizard-results.html")));
const wizard = parseExtractedCartPayload(JSON.stringify(wizardCaptureToCartPayload({ data: wizardData })), shippingData).parsed;

const failures = [];
async function test(name, run) {
  try { await run(); } catch (error) { failures.push(name); console.error(`✗ ${name}\n  ${error.message}`); }
}
async function confirm(parsed, desired = {}) {
  const groups = buildOfferGroups(parsed.sellers);
  state.desiredQuantityByCard = Object.fromEntries(groups.map((group) => [group.cardName, desired[group.cardName] ?? group.requiredQuantity]));
  const plan = await buildConfirmedPlan(parsed, optimizeCart(parsed.sellers, groups), { confirmedAt: "2026-12-23T10:00:00Z" });
  return { plan, summary: summarizeConfirmedPlan({ plan }) };
}
// Two copies fewer of each Swamp version, and the first seller goes completely.
async function planThatRemoves() {
  const wanted = Object.fromEntries(buildOfferGroups(cart.sellers).map((group) => [group.cardName, group.requiredQuantity > 2 ? group.requiredQuantity - 2 : group.requiredQuantity]));
  const { plan } = await confirm(cart, wanted);
  plan.rows.filter((row) => row.sellerIndex === 0).forEach((row) => { row.decision = "rejected"; row.selectedQuantity = 0; });
  plan.sellers[0].decision = "drop";
  return { plan, summary: summarizeConfirmedPlan({ plan }) };
}

// ── the three facts ────────────────────────────────────────────────────────────────────────
await test("fact 1: in Check, a cart with exactly the planned rows removed is compared, never imported", async () => {
  const { plan, summary } = await planThatRemoves();
  const args = { payload: followPlan(cartPayload, plan), current: cart, shippingData, confirmedPlan: summary, progress: null };
  assert.equal(classifyCartRead(args), "changed", "the Cart step keeps its behavior");
  assert.equal(classifyCartRead({ ...args, step: "verify" }), "check");
});

await test("fact 2: in Check, the first read of the real cart does not replace a Wizard plan", async () => {
  const { summary } = await confirm(wizard);
  const args = { payload: cartPayload, current: wizard, shippingData, confirmedPlan: summary, progress: null };
  assert.equal(classifyCartRead(args), "changed");
  assert.equal(classifyCartRead({ ...args, step: "verify" }), "check");
});

await test("fact 3: a Wizard plan without useful stock has the Wizard's own total and a saving line", async () => {
  const groups = buildOfferGroups(wizard.sellers);
  state.desiredQuantityByCard = Object.fromEntries(groups.map((group) => [group.cardName, group.requiredQuantity]));
  const run = (options) => optimizeWithCandidates({ cart: { sellers: wizard.sellers, offerGroups: groups }, optimize: optimizeCart, ...options }).result;
  assert.equal(run({}).totalIncomplete, false, "the Wizard's shipping price includes the trustee fee");
  const result = run({ estimateTrustee: true });
  assert.equal(result.totalIncomplete, false);
  assert.equal(result.estimated, false);
  assert.ok(Number.isFinite(result.savings), `savings is ${result.savings}`);
});

// ── what is in the cart, as the content script publishes it ────────────────────────────────
const { buildCheckProgress } = sandbox.CartforgeMatching;
const OK = { ok: true };
const page = (payload) => payload.sellers.map((seller) => ({ name: seller.sellerName, items: seller.items }));
const record = (plan, sellers, health = OK) => plain(buildCheckProgress(plan, { health, sellers }));
const progressOf = (plan, sellers, health) => planProgress(plan, record(plan, sellers, health));
// The cart after the user did exactly what the plan says.
function followPlan(payload, plan) {
  const next = structuredClone(payload);
  next.sellers.forEach((seller, sellerIndex) => {
    seller.items = seller.items.filter((item) => {
      const row = plan.rows.find((entry) => entry.sellerIndex === sellerIndex && entry.articleId === item.articleId);
      if (row.decision === "rejected") return false;
      item.quantity = row.selectedQuantity;
      return true;
    });
  });
  next.sellers = next.sellers.filter((seller) => seller.items.length);
  return next;
}
const planRow = (extra) => ({ rowId: "r", sellerIndex: 0, itemIndex: 0, articleId: "", cardName: "Sol Ring", normalizedCardName: "sol ring", condition: "NM", quantity: 1, selectedQuantity: 1, unitPrice: 2, decision: "selected", ...extra });
const cartItem = (extra) => ({ cardName: "Sol Ring", condition: "NM", quantity: 1, price: "2,00 €", ...extra });
const smallPlan = (rows, sellers = [{ sellerIndex: 0, sellerDisplayName: "Seller01", decision: "keep" }], extra = {}) => ({ optimizationSessionId: "s1", source: "", sellers, rows, ...extra });
const now = (...items) => [{ name: "Seller01", items }];

await test("a cart plan: untouched cart, then exactly the planned rows removed", async () => {
  const { plan } = await planThatRemoves();
  const before = progressOf(plan, page(cartPayload));
  assert.equal(before.state, "open");
  assert.equal(before.unknown.length, 0);
  assert.equal(before.totals.toRemove, 6 + cart.sellers[0].items.reduce((sum, item) => sum + item.quantity, 0), "counted in copies");
  assert.equal(before.totals.planned, before.totals.toRemove);
  assert.deepEqual([...new Set(before.rows.map((row) => row.state))].sort(), ["kept", "reduce", "remove"]);
  const after = progressOf(plan, page(followPlan(cartPayload, plan)));
  assert.equal(after.state, "done", JSON.stringify(after.totals));
  assert.deepEqual([after.totals.toRemove, after.totals.removed], [0, before.totals.planned]);
  assert.ok(after.rows.filter((row) => row.sellerIndex === 0).every((row) => row.state === "removed"));
});

await test("a Wizard plan: not in the cart yet, then in it", async () => {
  const { plan } = await confirm(wizard);
  const empty = progressOf(plan, []);
  assert.equal(empty.inCart, false);
  assert.equal(empty.state, "open");
  assert.equal(empty.totals.missing, 30, "nothing in the cart is missing, never done");
  // The Wizard result, as Cardmarket's cart shows it: other row ids, order and price text.
  const real = [...wizardData.sellers].reverse().map((seller) => ({ name: seller.sellerName, items: seller.articles.map((article) => ({
    cardName: article.cardName, condition: article.condition, quantity: article.quantity, price: `${article.unitPrice.toFixed(2).replace(".", ",")} €` })) }));
  const filled = progressOf(plan, real);
  assert.equal(filled.inCart, true);
  assert.equal(filled.state, "done", JSON.stringify([filled.totals, filled.unknown]));
});

await test("reduced rows count the copies that go", () => {
  const plan = smallPlan([planRow({ quantity: 3, selectedQuantity: 1 })]);
  const one = (quantity) => progressOf(plan, now(cartItem({ quantity })));
  assert.deepEqual([one(3).rows[0].state, one(3).rows[0].remove, one(3).rows[0].keep, one(3).rows[0].cart], ["reduce", 2, 1, 3]);
  assert.deepEqual([one(2).totals.toRemove, one(2).totals.removed, one(2).totals.planned], [1, 1, 2]);
  assert.equal(one(1).state, "done");
  assert.equal(one(4).totals.toRemove, 3, "one copy too many on top of the plan");
});

await test("one copy too many of a kept card is not done", () => {
  const progress = progressOf(smallPlan([planRow()]), now(cartItem({ quantity: 2 })));
  assert.deepEqual([progress.state, progress.rows[0].state, progress.totals.toRemove], ["open", "reduce", 1]);
});

await test("a planned card that is gone or short is missing, never done", () => {
  const plan = smallPlan([planRow({ quantity: 2, selectedQuantity: 2 }), planRow({ cardName: "Opt", normalizedCardName: "opt", itemIndex: 1 })]);
  const progress = progressOf(plan, now(cartItem()));
  assert.equal(progress.state, "open");
  assert.deepEqual(progress.rows.map((row) => [row.state, row.missing]), [["missing", 1], ["missing", 1]]);
  assert.equal(progress.totals.missing, 2);
});

await test("add rows: still to add, partly added, added", () => {
  const plan = smallPlan([planRow(), planRow({ decision: "add", itemIndex: null, cardName: "Opt", normalizedCardName: "opt", quantity: 0, selectedQuantity: 2, addQuantity: 2 })]);
  const added = (quantity) => progressOf(plan, now(cartItem(), ...(quantity ? [cartItem({ cardName: "Opt", quantity })] : [])));
  assert.deepEqual([added(0).rows[1].state, added(0).totals.toAdd, added(0).state], ["to-add", 2, "open"]);
  assert.deepEqual([added(1).rows[1].state, added(1).totals.toAdd, added(1).state], ["to-add", 1, "open"]);
  assert.deepEqual([added(2).rows[1].state, added(2).totals.toAdd, added(2).state], ["kept", 0, "done"]);
  assert.equal(added(3).state, "open");
});

await test("a row the plan does not know is not in this plan, never a removal", () => {
  for (const decision of ["keep", "drop"]) {
    const plan = smallPlan([planRow(decision === "drop" ? { decision: "rejected", selectedQuantity: 0 } : {})], [{ sellerIndex: 0, sellerDisplayName: "Seller01", decision }]);
    const progress = progressOf(plan, now(cartItem(), cartItem({ cardName: "Counterspell", quantity: 2 })));
    assert.deepEqual(progress.unknown.map((row) => [row.sellerName, row.cardName, row.cart]), [["Seller01", "Counterspell", 2]], decision);
    assert.equal(progress.totals.unknown, 2);
    assert.equal(progress.totals.toRemove, decision === "drop" ? 1 : 0);
    assert.equal(progress.state, "open");
  }
  const other = progressOf(smallPlan([planRow()]), [...now(cartItem()), { name: "Seller99", items: [cartItem()] }]);
  assert.deepEqual([other.state, other.unknown[0].sellerName], ["open", "Seller99"]);
});

// 25 Dec 2026: the plan bought Cavern of Souls from Modern Masters 2017, #269 went into the cart instead:
// same seller, condition and price, and the wants list takes any printing.
await test("another printing counts where the list takes any and all else is equal", () => {
  const planned = (extra) => planRow({ cardName: "Cavern of Souls", normalizedCardName: "cavern of souls", articleId: "1", productId: "296000", setName: "Modern Masters 2017", language: "English", foil: false, unitPrice: 45, decision: "add", quantity: 0, addQuantity: 1, ...extra });
  const bought = (extra) => cartItem({ cardName: "Cavern of Souls", articleId: "2", productId: "718000", setName: "#269", language: "English", foil: false, signed: false, altered: false, price: "45,00 €", ...extra });
  const see = (row, item) => { const plan = smallPlan([row]), one = progressOf(plan, now(...[item].flat())); return [one.state, one.rows[0].cart, one.unknown.map((entry) => entry.otherPrinting || null)]; };
  const told = [{ row: 0, printing: "#269" }];
  assert.deepEqual(see(planned({ anyPrinting: true }), bought()), ["done", 1, []]);
  assert.deepEqual(see(planned({ anyPrinting: true, cardName: "Cavern of Souls (V.1)", normalizedCardName: "cavern of souls v 1" }), bought({ cardName: "Cavern of Souls (V.2)" })), ["done", 1, []]);
  assert.deepEqual(see(planned({ anyPrinting: true, unitPrice: 50, currentUnitPrice: 45 }), bought()), ["done", 1, []], "at today's price");
  assert.deepEqual(see(planned(), bought()), ["open", 0, told], "the list did not say any printing, or nobody knows");
  for (const other of [{ price: "45,01 €" }, { condition: "EX" }, { condition: "" }, { language: "German" }, { language: "" }, { foil: true }, { signed: true }, { signed: undefined }]) {
    assert.deepEqual(see(planned({ anyPrinting: true }), bought(other)), ["open", 0, told], JSON.stringify(other));
  }
  // Only as many copies as the plan is short of; the rest is not needed.
  assert.deepEqual(see(planned({ anyPrinting: true }), [bought(), bought({ articleId: "3" })]), ["open", 1, [null]]);
  const right = bought({ articleId: "1", productId: "296000", setName: "Modern Masters 2017" });
  for (const items of [[right, bought()], [bought(), right]]) assert.deepEqual(see(planned({ anyPrinting: true }), items), ["open", 1, [null]], "the planned copy comes first");
  assert.deepEqual(see(planned({ anyPrinting: true }), bought({ cardName: "Cavern" })), ["open", 0, [null]], "another card");
});

await test("which plan rows may be any printing", async () => {
  const group = (productPath, cardName = "Card") => ({ cardName, selectedWant: productPath && { productPath } });
  const allocations = [{ demandIndex: 0, sellerIndex: 0, itemIndex: 0 }, { demandIndex: 1, sellerIndex: 0, itemIndex: 1 }, { demandIndex: 2, sellerIndex: 0, itemIndex: 1 }, { demandIndex: 0, sellerIndex: 1, itemIndex: "cand:7" }];
  const selectedOffers = [{ sellerIndex: 0, itemIndex: 0, articleId: "5" }];
  const keys = (groups, preferences) => [...anyPrintingListings({ allocations, selectedOffers }, groups, preferences)].sort();
  const groups = [group("any"), group("any", "B"), group("product", "C")];
  assert.deepEqual(keys(groups), ["0:0", "0:cand:5", "1:cand:7"], "a copy that also serves a row with one version is not free");
  assert.deepEqual(keys(groups, { Card: { x: "any" } }).length, 3);
  assert.deepEqual(keys(groups, { Card: { x: "exclude" } }), []);
  assert.deepEqual([keys(null), keys([group(null), group(null), group(null)])], [[], []], "no wants list");
});

await test("a similar seller name is another seller", () => {
  const progress = progressOf(smallPlan([planRow()]), [{ name: "Seller011", items: [cartItem()] }, ...now(cartItem())]);
  assert.deepEqual([progress.rows[0].state, progress.unknown.length], ["kept", 1]);
});

await test("a row to review is never done", () => {
  const progress = progressOf(smallPlan([planRow({ decision: "manual_review", selectedQuantity: 0 })]), now(cartItem()));
  assert.deepEqual([progress.state, progress.rows[0].state, progress.totals.review], ["open", "review", 1]);
});

await test("twin rows: the article id tells which one is still there", () => {
  const plan = smallPlan([planRow({ articleId: "a" }), planRow({ articleId: "b", itemIndex: 1, decision: "rejected", selectedQuantity: 0 })]);
  const states = (...ids) => progressOf(plan, now(...ids.map((articleId) => cartItem({ articleId })))).rows.map((row) => row.state);
  assert.deepEqual(states("a", "b"), ["kept", "remove"]);
  assert.deepEqual(states("b", "a"), ["kept", "remove"], "in any page order");
  assert.deepEqual(states("a"), ["kept", "removed"]);
  assert.deepEqual(states("b"), ["missing", "remove"], "the wrong twin was removed");
  assert.deepEqual(states("", ""), ["kept", "remove"], "without ids: plan order, as the marks");
});

await test("an unreadable page is never an empty, finished cart", async () => {
  const { plan } = await confirm(cart);
  const message = "Cardmarket page changed: 1 of 10 seller sections have no article rows.";
  const progress = progressOf(plan, [], { ok: false, message });
  assert.deepEqual([progress.state, progress.message, progress.rows.length], ["unreadable", message, 0]);
  assert.notEqual(progressOf(plan, page(cartPayload), { ok: false, message }).state, "done");
});

await test("no progress, and progress of another plan, say nothing", () => {
  const plan = smallPlan([planRow()]);
  assert.equal(planProgress(plan, null).state, "unread");
  assert.equal(planProgress(plan, { ...record(plan, now(cartItem())), sessionId: "older" }).state, "unread");
  assert.equal(planProgress(null, record(plan, now(cartItem()))).state, "unread");
  assert.equal(planProgress(plan, { sessionId: "s1", schemaVersion: 1, status: "ok", rows: "x" }).state, "unread", "malformed");
  assert.equal(planProgress(smallPlan([]), record(smallPlan([]), [])).state, "open", "a plan that buys nothing is not a finished cart");
});

if (failures.length) { console.error(`${failures.length} failed`); process.exit(1); }
console.log("✓ plan-progress");
