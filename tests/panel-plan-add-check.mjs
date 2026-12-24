// Plan, Add and Check in the side panel: pure models on the anonymized December pages and small
// synthetic plans, and a smoke run of their DOM on a tiny fake document.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";
import { __testing } from "../src/app.mjs?v=20261224i";
import { optimizeWithCandidates } from "../src/candidate-impact.mjs?v=20261224i";
import { mergeCandidateOffers } from "../src/candidates.mjs?v=20261224i";
import { buildConfirmedPlan } from "../src/confirmed-plan.mjs?v=20261224i";
import { parseExtractedCartPayload } from "../src/importer.mjs?v=20261224i";
import { wizardCaptureToCartPayload } from "../src/offer-demand-adapter.mjs?v=20261224i";
import { planProgress } from "../src/plan-progress.mjs?v=20261224i";
import { drawPlanStep, planSentence, planStepModel } from "../src/panel-step-plan.mjs?v=20261224i";
import { addStepModel, drawAddStep } from "../src/panel-step-add.mjs?v=20261224i";
import { checkStepModel, drawCheckStep } from "../src/panel-step-check.mjs?v=20261224i";
import { stepSummary, summarizeConfirmedPlan } from "../src/panel-steps.mjs?v=20261224i";
import { fakeDocument } from "./helpers/fake-dom.mjs";

const { state, buildOfferGroups, optimizeCart, makeVariantKey, normalizeOfferKey } = __testing;
const read = (path) => readFile(new URL(path, import.meta.url), "utf8");
const shippingData = JSON.parse(await read("../shipping_data.json"));
state.shippingData = shippingData;
state.variantPreferences = {};
const cart = parseExtractedCartPayload(await read("fixtures/real-cart-2026-12.txt"), shippingData).parsed;
const sandbox = { URL };
for (const name of ["wants-parser", "wizard-parser"]) vm.runInNewContext(await read(`../extension/cartforge-${name}.js`), sandbox);
const wizardData = JSON.parse(JSON.stringify(sandbox.CartforgeWizardParser.parseWizardResults(await read("fixtures/pages-2026-12/wizard-results.html"))));
const wizard = parseExtractedCartPayload(JSON.stringify(wizardCaptureToCartPayload({ data: wizardData })), shippingData).parsed;

let outcomes = [];
// captures → the panel's plan, the way candidates-flow.mjs makes it.
function plan(parsed, { captures = [], desired = {}, eligible } = {}) {
  const groups = buildOfferGroups(parsed.sellers);
  state.desiredQuantityByCard = Object.fromEntries(groups.map((group) => [group.cardName, desired[group.cardName] ?? group.requiredQuantity]));
  const merged = captures.length ? mergeCandidateOffers({ cartSellers: parsed.sellers, offerGroups: groups, candidateSellers: captures, cardKey: normalizeOfferKey, variantKey: makeVariantKey, candidateEligible: eligible }) : null;
  const { result } = optimizeWithCandidates({ cart: { sellers: parsed.sellers, offerGroups: groups }, merged, captures, optimize: optimizeCart, estimateTrustee: true });
  outcomes = merged?.outcomes || [];
  return result;
}
const offer = (extra) => ({ idArticle: "1", cardName: "Sol Ring", condition: "Near Mint", language: "English", price: 1, available: 1, foil: false, ...extra });
const topRow = cart.sellers.flatMap((seller, sellerIndex) => seller.items.map((item) => ({ seller, sellerIndex, item }))).filter(({ seller }) => seller.sellerName !== "Seller02").sort((a, b) => b.item.price - a.item.price)[0];
const cheap = { sellerName: "Seller02", sellerCountry: cart.sellers.find((seller) => seller.sellerName === "Seller02").sellerCountry, offers: [
  offer({ idArticle: "91", cardName: topRow.item.cardName, productId: topRow.item.productId, price: topRow.item.price - 5 }),
  offer({ idArticle: "92", cardName: topRow.item.cardName, productId: topRow.item.productId, price: topRow.item.price + 50, condition: "Good" }),
  offer({ idArticle: "93", cardName: "Not In This Cart" })
] };

// ── reasons come from the merge itself ─────────────────────────────────────────────────────
{
  const groups = [
    { cardName: "A", displayCardName: "A", cardKey: "a", printingRule: null, offers: [] },
    { cardName: "B", displayCardName: "B", cardKey: "b", printingRule: { productIds: ["7"] }, offers: [] }
  ];
  const { outcomes } = mergeCandidateOffers({
    cartSellers: [], offerGroups: groups, cardKey: (name) => name.toLowerCase(), variantKey: () => "v",
    candidateEligible: ({ offer: one }) => one.condition !== "Poor",
    candidateSellers: [{ sellerName: "S", offers: [
      offer({ idArticle: "1", cardName: "A" }), offer({ idArticle: "2", cardName: "A", price: 9 }), offer({ idArticle: "3", cardName: "A", condition: "Poor" }),
      offer({ idArticle: "4", cardName: "B", productId: "8" }), offer({ idArticle: "5", cardName: "C" })
    ] }]
  });
  assert.deepEqual(outcomes.map((one) => [one.offer.idArticle, one.reason]), [["1", "compared"], ["2", "compared"], ["3", "rules"], ["4", "printing"], ["5", "not-wanted"]]);
}

// ── sentence ───────────────────────────────────────────────────────────────────────────────
assert.equal(planSentence({ sellers: 8, added: 5, addSellers: 2, removed: 6, dropped: 2 }), "Buy from 8 sellers: add 5 cards at 2 sellers, remove 6, and drop 2 sellers.");
assert.equal(planSentence({ sellers: 8, added: 1, addSellers: 1, removed: 0, dropped: 0 }), "Buy from 8 sellers: add 1 card at 1 seller.");
assert.equal(planSentence({ sellers: 1, added: 0, addSellers: 0, removed: 1, dropped: 1 }), "Buy from 1 seller: remove 1 card and drop 1 seller.");
assert.equal(planSentence({ sellers: 10, added: 0, addSellers: 0, removed: 0, dropped: 0 }), "Buy from 10 sellers. Your cart stays as it is.");
assert.equal(planSentence({ sellers: 10, added: 0, addSellers: 0, removed: 0, dropped: 0, wizard: true }), "Buy from 10 sellers. Your Wizard result stays as it is.");

// ── Plan: cart ─────────────────────────────────────────────────────────────────────────────
const planOf = (parsed, result, extra = {}) => planStepModel({ parsed, result, outcomes, ...extra });
{
  const model = planOf(cart, plan(cart));
  assert.equal(model.total, "€336.53");
  assert.equal(model.saving, "No cheaper split found");
  assert.equal(model.sentence, "Buy from 10 sellers. Your cart stays as it is.");
  assert.deepEqual([model.changes.length, model.unchanged], [0, "10 sellers unchanged · €336.53"]);
  assert.deepEqual([model.primary.label, model.primary.action, model.primary.disabled], ["Confirm plan →", "confirm", false]);
  assert.equal(model.primary.note, "Confirming puts ADD and REMOVE marks on Cardmarket. Nothing is bought.");
  assert.deepEqual(model.secondary, { action: "adjust", label: "Adjust quantities or printings" });
  assert.equal(planOf(cart, plan(cart), { editable: false }).secondary, null);
  assert.doesNotMatch(JSON.stringify(model.how), /demand|dynamic|allocated|row\(s\)/i, "plain words");
}
{
  const result = plan(cart, { captures: [cheap] });
  const model = planOf(cart, result, { stock: { checked: 8, total: 9 } });
  assert.ok(result.savings > 1);
  assert.equal(model.saving, `Save €${result.savings.toFixed(2)}`);
  assert.equal(model.versus, "vs €336.53 now");
  assert.equal(model.badge.text, "Estimate", "a shipment with other contents has an estimated cost");
  assert.equal(model.stock, "8 of 9 sellers checked, better offers may be missing");
  assert.match(model.sentence, /^Buy from \d+ sellers?: add 1 card at 1 seller, remove 1, and drop 1 seller\.$/);
  const gains = model.changes.find((seller) => seller.name === "Seller02");
  assert.equal(gains.rows.find((row) => row.kind === "add").name, topRow.item.cardName);
  assert.equal(gains.tag, "+1");
  assert.ok(model.changes.some((seller) => seller.rows.some((row) => row.kind === "remove")));
  assert.deepEqual(model.unused.rows.map((row) => row.reason), ["Does not lower the total"], "not the picked offer, not the unwanted card");
  assert.equal(model.unused.more, 0);
  assert.equal(planOf(cart, result, { stock: { checked: 9, total: 9 } }).stock, "");
  assert.equal(planOf(cart, result, { stock: { checked: 0, total: 9 } }).stock, "", "a skipped check is no partial check");
  // confirmed: the badge does not change
  const done = planOf(cart, result, { confirmed: true, onCart: false });
  assert.equal(done.badge.text, "Estimate");
  assert.equal(done.primary.action, "open-cart");
  // stepSummary and the confirmed plan carry the number on screen
  const confirmed = await buildConfirmedPlan(cart, result);
  assert.equal(`€${confirmed.totals.selectedTotal.toFixed(2)}`, model.total);
  assert.ok(stepSummary("plan", { optimizationResult: result }).includes(model.total));
}
{
  const many = plan(cart); outcomes = Array.from({ length: 25 }, (_, index) => ({ sellerIndex: 1, sellerName: "Seller02", offer: offer({ idArticle: `x${index}` }), reason: index % 2 ? "rules" : "printing" }));
  const { unused } = planOf(cart, many);
  assert.deepEqual([unused.rows.length, unused.more, unused.total], [20, 5, 25]);
  assert.deepEqual([...new Set(unused.rows.map((row) => row.reason))].sort(), ["Fails your wants rule", "Other printing"]);
}

// ── badge precedence ───────────────────────────────────────────────────────────────────────
{
  const base = plan(cart);
  const exact = { ...base, savings: 5, sellerCosts: base.sellerCosts.map((cost) => ({ ...cost, trusteeSource: "parsed_exact" })) };
  assert.equal(planOf(cart, exact).badge, null, "no badge before the user confirmed");
  assert.equal(planOf(cart, exact, { confirmed: true }).badge.text, "Confirmed");
  assert.equal(planOf(cart, { ...exact, estimated: true }).badge.text, "Estimate");
  assert.equal(planOf(cart, { ...exact, estimated: true }, { confirmed: true }).badge.text, "Estimate");
  const unknown = planOf(cart, { ...exact, estimated: true, shippingIncomplete: true, totalIncomplete: true, savings: 5 });
  assert.deepEqual([unknown.badge.text, unknown.saving, unknown.versus], ["Needs review", "", ""]);
  assert.equal(unknown.primary.disabled, false, "unknown shipping can still be confirmed, as before");
  const desired = Object.fromEntries(buildOfferGroups(cart.sellers).map((group, index) => [group.cardName, index ? group.requiredQuantity : 99]));
  const partial = planOf(cart, plan(cart, { desired }));
  assert.deepEqual([partial.badge.text, partial.saving, partial.primary.disabled], ["Needs review", "", true]);
  assert.match(partial.primary.note, /^\d+ copies are missing\. Adjust your quantities or printings first\.$/);
  assert.ok(partial.missing.length === 1 && /of 99 copies found/.test(partial.missing[0]));
}

// ── Wizard plan ────────────────────────────────────────────────────────────────────────────
for (const captures of [[], [cheap]]) {
  const result = plan(wizard, { captures });
  const model = planOf(wizard, result);
  assert.match(model.total, /^€\d+\.\d\d$/);
  assert.equal(model.badge.text, "Estimate", `stock: ${captures.length}`);
  const confirmed = await buildConfirmedPlan(wizard, result);
  assert.equal(`€${confirmed.totals.selectedTotal.toFixed(2)}`, model.total);
  assert.ok(stepSummary("plan", { optimizationResult: result }).includes(model.total));
}

// ── copies the seller's newest page does not show ──────────────────────────────────────────
{
  const copies = (...list) => planOf(wizard, { ...plan(wizard), unshownCopies: list.map(([cardName, quantity, shown]) => ({ cardName, sellerName: "Seller02", quantity, shown })) });
  assert.equal(planOf(wizard, plan(wizard)).unshown, null);
  const { unshown, primary } = copies(["Sol Ring", 4, 1], ["Opt", 1, 0]);
  assert.equal(unshown.title, "4 copies are not on the seller's newest page.");
  assert.match(unshown.text, /sold or already in your Cardmarket cart/);
  assert.deepEqual([unshown.rows, unshown.more, primary.disabled], [["Sol Ring at Seller02: 1 of 4 copies on the page", "Opt at Seller02: not on the page"], 0, false]);
  assert.equal(copies(["Opt", 1, 0]).unshown.title, "1 copy is not on the seller's newest page.");
  assert.equal(copies(...Array.from({ length: 12 }, () => ["Opt", 1, 0])).unshown.more, 2);
}

// ── no result yet, a failed confirmation ───────────────────────────────────────────────────
assert.deepEqual(planStepModel({ parsed: cart, result: null, busy: true }).primary, { label: "Preparing your plan…", action: "", disabled: true, note: "" });
assert.equal(planStepModel({ parsed: cart, result: null, blocked: "Enter a price for Sol Ring first." }).primary.note, "Enter a price for Sol Ring first.");
assert.equal(planOf(cart, plan(cart), { error: "Could not store confirmed plan." }).error, "Could not store confirmed plan.");

// ── Add ────────────────────────────────────────────────────────────────────────────────────
const add = (sellerName, cardName, quantity, addedQuantity = 0) => ({ sellerName, cardName, quantity, addedQuantity, condition: "Near Mint", language: "English", unitPrice: 1.5, wantsListId: "90000001" });
const addRows = [add("Seller02", "Sol Ring", 1, 1), add("Seller02", "Arcane Signet", 2, 1), add("Seller07", "Command Tower", 2, 1)];
const sellerPage = (seller, query = "?idWantslist=90000001") => ({ type: "seller-offers", seller: seller.toLowerCase(), url: `https://www.cardmarket.com/de/Magic/Users/${seller}/Offers/Singles${query}` });
{
  let model = addStepModel({ addRows, activePage: { type: "other", url: "" } });
  assert.deepEqual([model.position, model.count, model.percent, model.seller], ["Seller 1 of 2", "3 of 5 copies in cart", 60, "Seller02"]);
  assert.deepEqual(model.rows.map((row) => row.badge), ["In cart ×1", "ADD ×1"]);
  assert.deepEqual([model.open, model.href], [false, "https://www.cardmarket.com/en/Magic/Users/Seller02/Offers/Singles?idWantslist=90000001"]);
  assert.deepEqual(model.primary, { label: "Next seller: Seller07 →", action: "next-seller", disabled: false, note: "", outline: true });
  model = addStepModel({ addRows, activePage: sellerPage("Seller02") });
  assert.equal(model.open, true);
  assert.equal(addStepModel({ addRows, activePage: sellerPage("Seller02", "") }).open, false, "without the wants list the page has no marks");
  model = addStepModel({ addRows, seller: "seller07", activePage: sellerPage("Seller02") });
  assert.deepEqual([model.position, model.open, model.primary.label, model.primary.action, model.primary.outline], ["Seller 2 of 2", false, "Done adding, check my cart →", "walk-done", true]);
  const full = addRows.map((row) => ({ ...row, addedQuantity: row.quantity }));
  assert.equal(addStepModel({ addRows: full, seller: "seller07" }).primary.outline, false);
  assert.equal(addStepModel({ addRows: [add("A", "x", 1, 1), add("B", "y", 1)] }).seller, "B", "starts at the first seller with something to add");
}

// ── Check ──────────────────────────────────────────────────────────────────────────────────
const row = (extra) => ({ rowId: "r", sellerIndex: 0, sellerDisplayName: "Seller01", itemIndex: 0, cardName: "Sol Ring", condition: "NM", quantity: 1, selectedQuantity: 1, unitPrice: 2, decision: "selected", ...extra });
const small = { optimizationSessionId: "s1", source: "", totals: { selectedTotal: 324.13, savings: 12.4 }, sellers: [
  { sellerIndex: 0, sellerDisplayName: "Seller01", decision: "keep" }, { sellerIndex: 1, sellerDisplayName: "Seller09", decision: "drop" }],
rows: [row(), row({ cardName: "Swamp", quantity: 2 }), row({ sellerIndex: 1, sellerDisplayName: "Seller09", cardName: "Forest", quantity: 3, selectedQuantity: 0, decision: "rejected" })] };
const seen = (...rows) => ({ schemaVersion: 1, sessionId: "s1", status: "ok", message: "", rows: rows.map(([index, quantity, extra]) => ({ row: index, quantity, sellerName: "Seller01", ...extra })) });
const check = (record, extra = {}) => checkStepModel({ plan: small, progress: planProgress(small, record), usedSellers: 1, activePage: { type: "cart", url: "" }, ...extra });
{
  let model = check(seen([0, 1], [1, 2], [2, 1]));
  assert.deepEqual([model.mode, model.title, model.percent], ["open", "2 of 4 removals left", 50]);
  assert.deepEqual(model.groups.map((group) => [group.name, group.dropped, group.rows.map((one) => one.badge)]), [["Seller01", false, ["Keep 1 of 2"]], ["Seller09", true, ["REMOVE"]]]);
  assert.deepEqual([model.primary.label, model.primary.action, model.primary.disabled], ["Read cart again", "check-cart", false]);
  model = check(seen([0, 1], [1, 1]));
  assert.deepEqual([model.mode, model.title, model.primary.label, model.primary.action], ["done", "Your cart matches the plan", "Done", "plan-done"]);
  assert.equal(model.summary, "€324.13 from 1 seller · €12.40 saved");
  assert.equal(check(seen([0, 1], [1, 1]), { estimated: true }).summary, "€324.13 from 1 seller · €12.40 saved (estimate)");
  model = check(seen([0, 1], [1, 1], [null, 1, { cardName: "Black Lotus" }]));
  assert.deepEqual([model.mode, model.title, model.unknown[0].name, model.newPlan], ["open", "Nothing left to remove", "Black Lotus", true]);
  model = check(seen([1, 1]));
  assert.deepEqual([model.mode, model.missing.map((one) => [one.name, one.badge]), model.newPlan], ["open", [["Sol Ring", "1 missing"]], false]);
  assert.deepEqual(check(seen([0, 2], [1, 1])).mode, "open", "one copy too many");
  model = check({ ...seen(), status: "unreadable", message: "Cardmarket page changed: x." });
  assert.deepEqual([model.mode, model.alerts[0].tone, model.groups.length], ["unreadable", "danger", 0]);
  model = check(null, { activePage: { type: "other", url: "" } });
  assert.deepEqual([model.mode, model.title, model.primary.disabled, model.primary.note], ["open", "4 of 4 removals left", true, "Open your cart first"], "before the first read the plan itself is the list");
  assert.match(model.cartHref, /^https:\/\/www\.cardmarket\.com\/en\/Magic\/ShoppingCart$/);
  assert.equal(check(seen([0, 1], [1, 1]), { notice: { tone: "danger", text: "No answer" } }).alerts[0].text, "No answer");
}
{
  const wizardPlan = { ...small, source: "wizard-capture", sourceUrl: "https://www.cardmarket.com/de/Magic/Wants/ShoppingWizard/Results/1", rows: [...small.rows, row({ decision: "add", itemIndex: null, quantity: 0, selectedQuantity: 1, addQuantity: 1, cardName: "Island" })] };
  const wiz = (record) => checkStepModel({ plan: wizardPlan, progress: planProgress(wizardPlan, record), usedSellers: 1, activePage: { type: "cart", url: "" } });
  for (const record of [null, seen(), seen([3, 1])]) {
    const model = wiz(record);
    assert.deepEqual([model.wizard?.href, model.groups.length, model.missing.length], [wizardPlan.sourceUrl, 0, 0], "first the Wizard result has to get into the cart");
  }
  assert.equal(wiz(seen([0, 1])).wizard, null);
  assert.equal(wiz(seen([0, 1], [1, 1], [3, 1])).mode, "done");
  const unsafe = checkStepModel({ plan: { ...wizardPlan, sourceUrl: "https://evil.example/ShoppingWizard" }, progress: planProgress(wizardPlan, null) });
  assert.equal(unsafe.wizard.href, "https://www.cardmarket.com/en/Magic/Wants/ShoppingWizard");
}
assert.equal(summarizeConfirmedPlan({ plan: small }).addRows.length, 0);

// ── DOM: every state draws, text stays text ────────────────────────────────────────────────
const { Node } = fakeDocument();
const calls = [], run = (action, detail) => calls.push([action, detail]);
const drawn = (draw, model) => { const root = new Node("div"); draw(root, model, run); return root; };
const click = (root, text) => root.querySelectorAll("button").find((node) => node.text.includes(text)).fire("click");
assert.match(drawn(drawPlanStep, planOf(wizard, { ...plan(wizard), unshownCopies: [{ cardName: "Opt", sellerName: "Seller02", quantity: 1, shown: 0 }] })).text, /1 copy is not on.*Opt at Seller02: not on the page/s);
{
  const result = plan(cart, { captures: [cheap] });
  const root = drawn(drawPlanStep, planOf(cart, result, { stock: { checked: 8, total: 9 } }));
  assert.match(root.text, /Recommended total, delivered.*Save €.*vs €336\.53 now.*Estimate.*Buy from.*8 of 9 sellers checked.*Changes by seller.*unchanged.*Checked but not used.*How this was calculated.*Adjust quantities/);
  assert.ok(root.querySelectorAll("details").every((node) => node.open === false), "nothing technical open by default");
  await click(root, "Adjust quantities"); assert.equal(calls.pop()[0], "adjust");
  await click(root, "Back to seller stock"); assert.equal(calls.pop()[0], "open-stock");
  drawn(drawPlanStep, planStepModel({ parsed: cart, result: null, busy: true }));
}
{
  const root = drawn(drawAddStep, addStepModel({ addRows, activePage: sellerPage("Seller02") }));
  assert.match(root.text, /Seller 1 of 2.*3 of 5 copies in cart.*Seller02.*In cart ×1.*ADD ×1.*Click ADD.*Add selected articles/);
  assert.match(drawn(drawAddStep, addStepModel({ addRows, activePage: {} })).text, /Open Seller02's page on Cardmarket ↗/);
}
{
  let root = drawn(drawCheckStep, check(seen([0, 1], [1, 1], [2, 3], [null, 1, { cardName: "<img src=x>" }])));
  assert.match(root.text, /3 of 4 removals left.*Drop seller.*REMOVE.*Not in this plan.*<img src=x>/);
  assert.equal(root.querySelectorAll("img").length, 0);
  await click(root, "Use this cart for a new plan"); assert.equal(calls.pop()[0], "new-plan");
  root = drawn(drawCheckStep, check(seen([0, 1], [1, 1])));
  assert.match(root.text, /Your cart matches the plan.*€324\.13 from 1 seller.*Check out on Cardmarket as usual\. KAIKATA never places the order\./);
}
{
  const { Node } = fakeDocument(), root = new Node("div");
  const base = planOf(cart, plan(cart));
  const seller = { key: "0", name: "Seller06", country: "Italy", code: "IT", dropped: false, added: 0, removed: 18, total: "€10.09", rows: [] };
  drawPlanStep(root, { ...base, changes: [seller] }, () => {});
  drawPlanStep(root, { ...base, badge: null, changes: [seller] }, () => {});
  assert.doesNotMatch(root.text, /Confirmed|null/);
  assert.match(root.text, /Seller06−18/, "no stray 0 for a seller without additions");
}
console.log("✓ panel-plan-add-check: plan, add and check models and DOM");
