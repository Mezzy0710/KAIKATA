// Plan, Add and Check in the side panel: pure models on the anonymized December pages and small
// synthetic plans, and a smoke run of their DOM on a tiny fake document.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";
import { __testing } from "../src/app.mjs?v=20261224k";
import { optimizeWithCandidates } from "../src/candidate-impact.mjs?v=20261224k";
import { mergeCandidateOffers } from "../src/candidates.mjs?v=20261224k";
import { buildConfirmedPlan } from "../src/confirmed-plan.mjs?v=20261224k";
import { parseExtractedCartPayload } from "../src/importer.mjs?v=20261224k";
import { wizardCaptureToCartPayload } from "../src/offer-demand-adapter.mjs?v=20261224k";
import { planProgress } from "../src/plan-progress.mjs?v=20261224k";
import { drawPlanStep, planStepModel } from "../src/panel-step-plan.mjs?v=20261224k";
import { reduceStockRun, stockStepModel } from "../src/panel-step-stock.mjs?v=20261224k";
import { cartTotalNow } from "../src/seller-cost.mjs?v=20261224k";
import { addStepModel, drawAddStep } from "../src/panel-step-add.mjs?v=20261224k";
import { checkStepModel, drawCheckStep } from "../src/panel-step-check.mjs?v=20261224k";
import { stepSummary, summarizeConfirmedPlan } from "../src/panel-steps.mjs?v=20261224k";
import { fakeDocument } from "./helpers/fake-dom.mjs";

const { state, buildOfferGroups, optimizeCart, makeVariantKey, normalizeOfferKey } = __testing;
const readText = (path) => readFile(new URL(path, import.meta.url), "utf8");
const shippingData = JSON.parse(await readText("../shipping_data.json"));
state.shippingData = shippingData;
state.variantPreferences = {};
const cart = parseExtractedCartPayload(await readText("fixtures/real-cart-2026-12.txt"), shippingData).parsed;
const sandbox = { URL };
for (const name of ["wants-parser", "wizard-parser"]) vm.runInNewContext(await readText(`../extension/cartforge-${name}.js`), sandbox);
const wizardData = JSON.parse(JSON.stringify(sandbox.CartforgeWizardParser.parseWizardResults(await readText("fixtures/pages-2026-12/wizard-results.html"))));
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

// ── Plan: cart ─────────────────────────────────────────────────────────────────────────────
const NOW = Date.parse("2026-12-24T12:00:00Z"), LIST = "90000001";
const planOf = (parsed, result, extra = {}) => planStepModel({ parsed, result, outcomes, ...extra });
const cents = (text) => Math.round(Number(text.replace("€", "")) * 100);
const rowSum = (model) => model.sellers.buy.reduce((sum, seller) => sum + cents(seller.total), 0);
const read = (sellerName, extra = {}) => ({ sellerName, sellerCountry: "Germany", wantsListId: LIST, capturedAt: new Date(NOW - 3600000).toISOString(), complete: true, hits: 1, offers: [], ...extra });
const checkOf = (parsed, extra = {}) => stockStepModel({ parsed, phase: "done", wantsListId: LIST, activePage: { type: "cart", url: "https://www.cardmarket.com/en/Magic/ShoppingCart" }, now: NOW, ...extra });
const kinds = (seller) => [...seller.planned, ...seller.others].map((one) => [one.name, one.quantity, one.tag || one.reason]);
{
  const model = planOf(cart, plan(cart));
  assert.equal(model.total, "€336.53");
  assert.deepEqual(model.saving, { text: "same as now", tone: "" });
  assert.deepEqual([model.shipments, model.shipmentsLabel], [10, { text: "shipments, as now", fewer: "" }]);
  assert.deepEqual([model.sellers.buy.length, model.sellers.gone.length, model.sellers.rest.length], [10, 0, 0]);
  assert.equal(rowSum(model), 33653, "the rows add up to the key number");
  assert.deepEqual([model.primary.label, model.primary.action, model.primary.disabled, model.primary.note], ["Use this plan", "confirm", false, "Your cart does not change until the next step"]);
  assert.deepEqual(model.secondary, { action: "adjust", label: "Adjust quantities or printings" });
  assert.equal(planOf(cart, plan(cart), { editable: false }).secondary, null);
  assert.doesNotMatch(JSON.stringify(model.how), /demand|dynamic|allocated|row\(s\)/i, "plain words");
  assert.deepEqual(model.costs.map(([label]) => label), ["Cards", "Shipping", "Trustee fees", "Plan", "Your cart now"]);
  assert.equal(model.costs.slice(0, 3).reduce((sum, [, amount]) => sum + cents(amount), 0), 33653);
}
{
  const result = plan(cart, { captures: [cheap] });
  const model = planOf(cart, result);
  assert.ok(result.savings > 1);
  assert.deepEqual(model.saving, { text: `€${result.savings.toFixed(2)} saved`, tone: "good" });
  assert.equal(model.badge.text, "Estimate", "a shipment with other contents has an estimated cost");
  assert.deepEqual([model.shipments, model.shipmentsLabel], [9, { text: "shipments,", fewer: "1 fewer" }]);
  assert.equal(rowSum(model), cents(model.total));
  const totals = model.sellers.buy.map((seller) => seller.value);
  assert.deepEqual(totals, [...totals].sort((a, b) => b - a), "the dearest shipment first");
  // Shipping is that of the planned cards, marked when it is an estimate.
  for (const { seller, sellerIndex } of result.usedSellers) {
    const cost = result.sellerCosts.find((one) => one.sellerIndex === sellerIndex), row = model.sellers.buy.find((one) => one.name === seller.sellerName);
    assert.equal(row.shipping, `€${cost.shippingValue.toFixed(2)}`, seller.sellerName);
  }
  // Opened: what the plan buys here first, then every other offer that was read, with its reason.
  const gains = model.sellers.buy.find((seller) => seller.name === "Seller02");
  assert.deepEqual([gains.added, gains.removed, gains.heading], [1, 0, "In your plan"]);
  assert.equal(gains.planned.find((one) => one.tag === "New").name, topRow.item.cardName);
  assert.deepEqual(gains.others.map((one) => [one.name, one.reason, one.condition]), [[topRow.item.cardName, "Does not lower the total", "GD"], ["Not In This Cart", "Not in your cart", "NM"]]);
  const left = [...model.sellers.buy, ...model.sellers.gone].find((seller) => seller.name === topRow.seller.sellerName);
  assert.deepEqual(kinds(left).filter(([name]) => name === topRow.item.cardName), [[topRow.item.cardName, 1, "Leaves your cart"]]);
  assert.equal(model.sellers.gone.length, 1);
  assert.deepEqual([model.sellers.gone[0].shipping, model.sellers.gone[0].total, model.sellers.gone[0].heading], ["", "", ""]);
  // Confirmed: the same screen, the next step is the cart.
  const done = planOf(cart, result, { confirmed: true });
  assert.equal(done.badge.text, "Estimate");
  assert.equal(done.primary.action, "open-cart");
  // stepSummary and the confirmed plan carry the number on screen
  const confirmed = await buildConfirmedPlan(cart, result);
  assert.equal(`€${confirmed.totals.selectedTotal.toFixed(2)}`, model.total);
  assert.ok(stepSummary("plan", { optimizationResult: result }).includes(model.total));
}
{
  // Fewer copies than the cart holds: kept and leaving copies of the same row add up.
  const swamp = cart.sellers.flatMap((seller) => seller.items.map((item) => ({ seller, item }))).find(({ item }) => Number(item.quantity) > 1);
  const group = buildOfferGroups(cart.sellers).find((one) => one.offers.some((offer) => offer.articleId === swamp.item.articleId));
  const model = planOf(cart, plan(cart, { desired: { [group.cardName]: 1 } }));
  const seller = model.sellers.buy.find((one) => one.name === swamp.seller.sellerName);
  assert.deepEqual(kinds(seller).filter(([name]) => name === swamp.item.cardName), [[swamp.item.cardName, 1, "Kept"], [swamp.item.cardName, swamp.item.quantity - 1, "Leaves your cart"]]);
  assert.equal(seller.removed, swamp.item.quantity - 1);
}
{
  // Every reason of the merge has its words; offers of sellers outside the plan stay visible.
  const reasons = ["compared", "in-cart", "rules", "printing", "otherCopy", "unreadable", "not-wanted"];
  const base = plan(cart);
  outcomes = reasons.map((reason, index) => ({ sellerIndex: 40, sellerName: "Elsewhere", offer: offer({ idArticle: `x${index}` }), reason })).reverse();
  const check = checkOf(cart, { captures: [read("Elsewhere", { sellerCountry: "France" }), read("Empty")], planNames: new Set(["elsewhere", "empty"]) });
  const { rest } = planOf(cart, base, { check }).sellers;
  assert.deepEqual(rest.map((seller) => [seller.name, seller.country, seller.others.length, seller.age]), [["Elsewhere", "France", 7, "Read 1 h ago"], ["Empty", "Germany", 0, "Read 1 h ago"]]);
  assert.deepEqual(rest[0].others.map((one) => one.reason), ["Does not lower the total", "Already in your cart", "Fails your wants rule", "Other printing", "Not the Wizard's language or condition", "Price or quantity not read", "Not in your cart"]);
  outcomes = [];
}

// ── the seller check on the same screen ────────────────────────────────────────────────────
for (const [parsed, label] of [[cart, "your cart now"], [wizard, "your Wizard result"]]) {
  const now = `€${cartTotalNow(parsed.sellers).toFixed(2)}`, names = parsed.sellers.map((seller) => seller.sellerName);
  // Before: the cart as it is, whatever an older plan says.
  for (const result of [null, plan(parsed)]) {
    const model = planOf(parsed, result, { check: checkOf(parsed, { phase: "before" }) });
    assert.deepEqual([model.mode, model.total, model.label, model.shipments, model.saving.text], ["now", now, label, 10, ""]);
    assert.equal(rowSum(model), cents(now), `${label}: the rows add up to the key number`);
    assert.deepEqual([model.primary.label, model.primary.action, model.primary.skip.label, model.primary.skip.action], ["Look for better offers", "check-stock", "Skip, take it as it is", "skip-sync"]);
    assert.match(model.primary.note, /^Reads your 10 sellers’ pages, about \d to \d min$/);
    assert.ok(model.sellers.buy.every((seller) => seller.shipping.startsWith("€") && !seller.added && !seller.removed));
  }
  // During: first the cart, on a later check the plan from before. Nothing can be confirmed.
  const targets = names.map((sellerName) => ({ sellerName }));
  let run = reduceStockRun(null, { type: "start", runId: "r", wantsListId: LIST, targets, startedAt: NOW - 60000 });
  run = reduceStockRun(run, { type: "progress", progress: { phase: "waiting", sellerName: names[1] } });
  const fresh = (name) => read(name, { capturedAt: new Date(NOW - 30000).toISOString() });
  const running = checkOf(parsed, { phase: "before", run, captures: [fresh(names[0])] });
  assert.deepEqual([planOf(parsed, null, { check: running }).mode, planOf(parsed, plan(parsed), { check: running }).mode], ["now", "plan"]);
  for (const result of [null, plan(parsed)]) assert.deepEqual(planOf(parsed, result, { check: running }).primary, { label: "Use this plan", action: "", disabled: true, note: "Keep this Cardmarket tab open. You can use another one" });
  // Stopped after five: a plan with those five, and the rest can still be read.
  const stopped = reduceStockRun(run, { type: "finish", result: { cancelled: true } });
  const five = checkOf(parsed, { run: stopped, captures: names.slice(0, 5).map(fresh) });
  const model = planOf(parsed, plan(parsed), { check: five });
  assert.deepEqual([model.mode, model.primary.action, model.check.status.text, model.check.status.action.label], ["plan", "confirm", "5 of 10 sellers fully read", "Read the other 5"]);
  assert.equal(model.sellers.buy.find((seller) => seller.name === names[7]).warning, "Not read: you stopped the check.");
  assert.equal(rowSum(model), cents(model.total));
  // Cardmarket slowed the check down: partly read and unread sellers say so in their row.
  let slow = reduceStockRun(run, { type: "progress", progress: { phase: "seller-complete", sellerName: names[2], savedSellerCount: 0, stoppedReason: "HTTP 429" } });
  slow = reduceStockRun(slow, { type: "finish", result: { stoppedReason: "Cardmarket asked KAIKATA to slow down (HTTP 429)." } });
  const limited = planOf(parsed, plan(parsed), { check: checkOf(parsed, { run: slow, captures: [fresh(names[0]), read(names[1], { complete: false, hits: 40, stoppedReason: "HTTP 429 on page 2." })] }) });
  const marks = Object.fromEntries(limited.sellers.buy.map((seller) => [seller.name, [seller.mark, seller.warning]]));
  assert.deepEqual([marks[names[0]], marks[names[1]], marks[names[2]]], [["", ""], ["partial", "HTTP 429 on page 2."], ["unread", "HTTP 429"]]);
  assert.match(limited.check.alerts[0].text, /slow down/);
  // The end of the check: no "Prepare" press, the plan is on its way.
  assert.deepEqual(planOf(parsed, null, { check: checkOf(parsed, { phase: "before", ending: true }) }).primary, { label: "Preparing your plan…", action: "", disabled: true, note: "" });
}
{
  // A card that could not be read blocks the plan before and after the check.
  const blocked = "The price of Sol Ring could not be read. Read your cart again.";
  const before = planOf(cart, null, { blocked, check: checkOf(cart, { phase: "before" }) });
  assert.deepEqual([before.blocked, before.primary.disabled, before.primary.skip.disabled], [blocked, true, true]);
  const after = planOf(cart, null, { blocked });
  assert.deepEqual([after.blocked, after.primary.disabled, after.failed], [blocked, true, false]);
  assert.deepEqual([planOf(cart, null).failed, planOf(cart, null).primary.action], [true, "optimize"]);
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
  assert.deepEqual([unknown.badge.text, unknown.saving.text, unknown.costs.length], ["Needs review", "", 4]);
  assert.equal(unknown.primary.disabled, false, "unknown shipping can still be confirmed, as before");
  const desired = Object.fromEntries(buildOfferGroups(cart.sellers).map((group, index) => [group.cardName, index ? group.requiredQuantity : 99]));
  const partial = planOf(cart, plan(cart, { desired }));
  assert.deepEqual([partial.badge.text, partial.saving.text, partial.primary.disabled], ["Needs review", "", true]);
  assert.match(partial.primary.note, /^\d+ copies are missing\. Adjust your quantities or printings first\.$/);
  assert.ok(partial.missing.length === 1 && /of 99 copies found/.test(partial.missing[0]));
}

// ── Wizard plan ────────────────────────────────────────────────────────────────────────────
for (const captures of [[], [cheap]]) {
  const result = plan(wizard, { captures });
  const model = planOf(wizard, result);
  assert.match(model.total, /^€\d+\.\d\d$/);
  assert.equal(model.badge.text, "Estimate", `stock: ${captures.length}`);
  assert.equal(rowSum(model), cents(model.total), "the rows add up to the key number");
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
  // A saving that depends on them is neither green nor certain (known error 3).
  const saving = (unshownCopies) => planOf(wizard, { ...plan(wizard), savings: 4.2, unshownCopies }).saving, one = { cardName: "Opt", sellerName: "Seller02", quantity: 3, shown: 1, where: "page" };
  assert.deepEqual(saving([]), { text: "€4.20 saved", tone: "good" });
  assert.deepEqual(saving([one]), { text: "€4.20 saved, if 2 copies are still there", tone: "warn" });
  const newer = planOf(wizard, { ...plan(wizard), unshownCopies: [{ ...one, where: "wizard" }] }).unshown;
  assert.deepEqual([newer.title, newer.rows], ["2 copies are not in the newest reading.", ["Opt at Seller02: 1 of 3 copies in your newest Wizard result"]]);
  assert.equal(copies(...Array.from({ length: 12 }, () => ["Opt", 1, 0])).unshown.more, 2);
}

// ── a failed confirmation ──────────────────────────────────────────────────────────────────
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
  const check = checkOf(cart, { captures: [read("Seller02")], planNames: new Set(["seller02"]) });
  const root = drawn(drawPlanStep, planOf(cart, result, { check }));
  assert.match(root.text, /^€\d+\.\d\d9€\d+\.\d\d savedestimateshipments,1 fewer.*1 of 10 sellers fully read.*Read the other 9.*Your 9 shipments\+1.*−1.*shippingtotal.*shipping €\d+\.\d\d€\d+\.\d\dIn your plan.*New.*Other offers.*Does not lower the total.*Leaving your cart.*Not in your plan.*What the total includesCards.*Adjust quantities/);
  assert.ok(root.querySelectorAll("details").every((node) => node.open === false), "every seller and fold is closed at first");
  assert.doesNotMatch(root.text, /null|undefined|NaN|Seller\d+[+−]0/);
  await click(root, "Adjust quantities"); assert.equal(calls.pop()[0], "adjust");
  await click(root, "Read the other 9"); assert.equal(calls.pop()[0], "check-stock");
  const ship = root.all().filter((node) => node.className === "s-ship");
  assert.equal(ship.length, 1 + 9 + 1, "one shipping cell per row, in the same column as the heading");
  // The same seller stays open while the plan changes around it.
  const seller = () => root.querySelectorAll("details").find((node) => /Seller02/.test(node.text));
  seller().open = true;
  drawPlanStep(root, planOf(cart, plan(cart), { check }), run);
  assert.equal(seller().open, true);
}
for (const extra of [{ check: checkOf(wizard, { phase: "before" }) }, { busy: true }, {}]) assert.match(drawn(drawPlanStep, planOf(wizard, null, extra)).text, /your Wizard result,estimate.*Your 10 shipments/);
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
console.log("✓ panel-plan-add-check: plan, add and check models and DOM");
