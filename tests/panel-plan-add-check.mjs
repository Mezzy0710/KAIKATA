// The Plan screen of the side panel: its pure model on the anonymized December pages and a smoke run of their DOM on a tiny fake document.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";
import { __testing } from "../src/app.mjs?v=20261230a1";
import { optimizeWithCandidates } from "../src/candidate-impact.mjs?v=20261230a1";
import { mergeCandidateOffers } from "../src/candidates.mjs?v=20261230a1";
import { buildConfirmedPlan } from "../src/confirmed-plan.mjs?v=20261230a1";
import { parseExtractedCartPayload } from "../src/importer.mjs?v=20261230a1";
import { wizardCaptureToCartPayload } from "../src/offer-demand-adapter.mjs?v=20261230a1";
import { drawPlanStep, planStepModel } from "../src/panel-step-plan.mjs?v=20261230a1";
import { reduceStockRun, stockStepModel } from "../src/panel-step-stock.mjs?v=20261230a1";
import { cartTotalNow } from "../src/seller-cost.mjs?v=20261230a1";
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
  assert.deepEqual(model.saving, { text: "same as your cart", tone: "" });
  assert.deepEqual([model.shipments, model.shipmentsLabel], [10, { text: "shipments", fewer: "" }]);
  assert.deepEqual([model.sellers.buy.length, model.sellers.gone.length, model.sellers.rest.length], [10, 0, 0]);
  assert.equal(rowSum(model), 33653, "the rows add up to the key number");
  assert.deepEqual([model.primary.label, model.primary.action, model.primary.disabled, model.primary.note], ["Use this plan", "confirm", false, "Next: put these cards in your cart"]);
  assert.deepEqual(model.adjust, { action: "adjust", label: "Change quantities or printings" });
  assert.equal(planOf(cart, plan(cart), { editable: false }).adjust, null);
  assert.doesNotMatch(JSON.stringify(model.how), /demand|dynamic|allocated|row\(s\)/i, "plain words");
  assert.deepEqual(model.sums.map((rows) => rows.map(([label]) => label)), [["Cards", "Shipping", "Trustee fees", "Your plan"], ["Your cart now"]]);
  assert.equal(model.sums[0].slice(0, 3).reduce((sum, [, amount]) => sum + cents(amount), 0), 33653);
}
{
  const result = plan(cart, { captures: [cheap] });
  const model = planOf(cart, result);
  assert.ok(result.savings > 1);
  assert.deepEqual(model.saving, { text: `€${result.savings.toFixed(2)} less than your cart`, tone: "good" });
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
  // the confirmed plan carries the number on screen
  const confirmed = await buildConfirmedPlan(cart, result);
  assert.equal(`€${confirmed.totals.selectedTotal.toFixed(2)}`, model.total);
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
    assert.deepEqual([model.primary.label, model.primary.action, model.primary.skip.label, model.primary.skip.action], ["Find a cheaper way", "search", `Skip and keep ${parsed === wizard ? "the Wizard result" : "my cart"}`, "skip-sync"]);
    assert.match(model.search.takes, /^Takes about \d to \d min$/);
    assert.ok(model.sellers.buy.every((seller) => seller.shipping.startsWith("€") && !seller.added && !seller.removed));
  }
  // During: first the cart, on a later check the plan from before. Nothing can be confirmed.
  const targets = names.map((sellerName) => ({ sellerName }));
  let run = reduceStockRun(null, { type: "start", runId: "r", wantsListId: LIST, targets, startedAt: NOW - 60000 });
  run = reduceStockRun(run, { type: "progress", progress: { phase: "waiting", sellerName: names[1] } });
  const fresh = (name) => read(name, { capturedAt: new Date(NOW - 30000).toISOString() });
  const running = checkOf(parsed, { phase: "before", run, captures: [fresh(names[0])] });
  assert.deepEqual([planOf(parsed, null, { check: running }).mode, planOf(parsed, plan(parsed), { check: running }).mode], ["now", "plan"]);
  for (const result of [null, plan(parsed)]) assert.deepEqual(planOf(parsed, result, { check: running }).primary, { label: "Use this plan", action: "", disabled: true, note: "Keep this Cardmarket tab open. You can use other tabs." });
  // Stopped after five: a plan with those five, and the rest can still be read.
  const stopped = reduceStockRun(run, { type: "finish", result: { cancelled: true } });
  const five = checkOf(parsed, { run: stopped, captures: names.slice(0, 5).map(fresh) });
  const model = planOf(parsed, plan(parsed), { check: five });
  assert.deepEqual([model.mode, model.primary.action, model.search.title, model.search.next.label], ["plan", "confirm", "Only 5 of 10 sellers compared", "Continue comparing"]);
  assert.equal(model.sellers.buy.find((seller) => seller.name === names[7]).warning, "Not read: you stopped the check.");
  assert.equal(rowSum(model), cents(model.total));
  // Cardmarket slowed the check down: partly read and unread sellers say so in their row.
  let slow = reduceStockRun(run, { type: "progress", progress: { phase: "seller-complete", sellerName: names[2], savedSellerCount: 0, stoppedReason: "HTTP 429" } });
  slow = reduceStockRun(slow, { type: "finish", result: { stoppedReason: "Cardmarket asked KAIKATA to slow down (HTTP 429)." } });
  const limited = planOf(parsed, plan(parsed), { check: checkOf(parsed, { run: slow, captures: [fresh(names[0]), read(names[1], { complete: false, hits: 40, stoppedReason: "HTTP 429 on page 2." })] }) });
  const marks = Object.fromEntries(limited.sellers.buy.map((seller) => [seller.name, [seller.mark, seller.warning]]));
  assert.deepEqual([marks[names[0]], marks[names[1]], marks[names[2]]], [["", ""], ["partial", "HTTP 429 on page 2."], ["unread", "HTTP 429"]]);
  assert.match(limited.needs[0].text, /slow down/);
  // The end of the check: no "Prepare" press, the plan is on its way.
  assert.deepEqual(planOf(parsed, null, { check: checkOf(parsed, { phase: "before", ending: true }) }).primary, { label: "Working out the cheapest way…", action: "", disabled: true, note: "" });
}
{
  // A card that could not be read blocks the plan before and after the check.
  const blocked = "The price of Sol Ring could not be read. Read your cart again.";
  const before = planOf(cart, null, { blocked, check: checkOf(cart, { phase: "before" }) });
  assert.deepEqual([before.needs[0].text, before.primary.disabled, before.primary.skip.disabled], [blocked, true, true]);
  const after = planOf(cart, null, { blocked });
  assert.deepEqual([after.needs.map((need) => need.text), after.primary.disabled], [[blocked], true]);
  assert.deepEqual([planOf(cart, null).needs[0].title, planOf(cart, null).primary.action], ["The plan could not be worked out", "optimize"]);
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
  assert.deepEqual([unknown.badge.text, unknown.saving, unknown.sums.length], ["Needs review", { text: "not complete", tone: "warn" }, 1]);
  assert.equal(unknown.primary.disabled, false, "unknown shipping can still be confirmed, as before");
  const desired = Object.fromEntries(buildOfferGroups(cart.sellers).map((group, index) => [group.cardName, index ? group.requiredQuantity : 99]));
  const partial = planOf(cart, plan(cart, { desired }));
  assert.deepEqual([partial.badge.text, partial.saving.tone, partial.primary.disabled], ["Needs review", "warn", true]);
  assert.match(`${partial.saving.text}; ${partial.primary.note}`, /^\d+ copies missing; First decide about the missing cards\.$/);
  assert.ok(partial.needs.length === 1 && /^Only \d+ of 99 copies of .* found$/.test(partial.needs[0].title));
}

// ── Wizard plan ────────────────────────────────────────────────────────────────────────────
for (const captures of [[], [cheap]]) {
  const result = plan(wizard, { captures });
  const model = planOf(wizard, result);
  assert.match(model.total, /^€\d+\.\d\d$/);
  assert.equal(model.badge?.text, captures.length ? "Estimate" : undefined, `stock: ${captures.length}`);
  assert.equal(rowSum(model), cents(model.total), "the rows add up to the key number");
  const confirmed = await buildConfirmedPlan(wizard, result);
  assert.equal(`€${confirmed.totals.selectedTotal.toFixed(2)}`, model.total);
}

// ── copies the seller's newest page does not show ──────────────────────────────────────────
{
  const copies = (...list) => planOf(wizard, { ...plan(wizard), unshownCopies: list.map(([cardName, quantity, shown], index) => ({ id: `id-${index}`, cardName, sellerName: "Seller02", quantity, shown })) });
  assert.deepEqual(planOf(wizard, plan(wizard)).needs, []);
  const { needs, primary } = copies(["Sol Ring", 4, 1], ["Opt", 1, 0]);
  assert.deepEqual(needs.map((need) => need.title), ["Sol Ring may be sold", "Opt may be sold"], "one problem per card");
  assert.match(needs[0].text, /^Seller02’s newest page shows 1 of 4 copies\. Check it before you order\.$/);
  assert.match(needs[1].text, /does not show it\. It can also be in your Cardmarket cart already/);
  assert.match(needs[0].actions[0].href, /\/Users\/Seller02\/Offers\/Singles$/);
  assert.deepEqual([needs[1].actions[1].action, needs[1].actions[1].detail, primary.disabled], ["still-there", { id: "id-1" }, false]);
  // A saving that depends on them is neither green nor certain (known error 3).
  const saving = (unshownCopies) => planOf(wizard, { ...plan(wizard), savings: 4.2, unshownCopies }).saving, one = { cardName: "Opt", sellerName: "Seller02", quantity: 3, shown: 1, where: "page" };
  assert.deepEqual(saving([]), { text: "€4.20 less than the Wizard", tone: "good" });
  assert.deepEqual(saving([one]), { text: "€4.20 less, if 2 copies are still there", tone: "warn" });
  assert.match(planOf(wizard, { ...plan(wizard), unshownCopies: [{ ...one, where: "wizard" }] }).needs[0].text, /^Your newest Wizard result shows 1 of 3 copies at Seller02\./);
  // Many of them share one line, with a row for each.
  const many = copies(...Array.from({ length: 12 }, (_, index) => [`Card ${index}`, 1, 0])).needs;
  assert.deepEqual([many.length, many[0].title, many[0].list.length, many[0].list.at(-1).title], [1, "12 cards may be sold", 11, "2 more"]);
}

// ── a failed confirmation ──────────────────────────────────────────────────────────────────
assert.equal(planOf(cart, plan(cart), { error: "Could not store confirmed plan." }).error, "Could not store confirmed plan.");

// ── DOM: every state draws, text stays text ────────────────────────────────────────────────
const { Node } = fakeDocument();
const calls = [], run = (action, detail) => calls.push([action, detail]);
const drawn = (draw, model) => { const root = new Node("div"); draw(root, model, run); return root; };
const click = (root, text) => root.querySelectorAll("button").find((node) => node.text.includes(text)).fire("click");
assert.match(drawn(drawPlanStep, planOf(wizard, { ...plan(wizard), unshownCopies: [{ id: "one", cardName: "Opt", sellerName: "Seller02", quantity: 1, shown: 0 }] })).text, /Opt may be sold.*Open the seller.*It is still there/s);
{
  const result = plan(cart, { captures: [cheap] });
  const check = checkOf(cart, { captures: [read("Seller02")], planNames: new Set(["seller02"]) });
  const root = drawn(drawPlanStep, planOf(cart, result, { check }));
  assert.match(root.text, /^€\d+\.\d\d€\d+\.\d\d less than your cartestimate9shipments,1 fewer.*Only 1 of 10 sellers compared.*Continue comparing.*Buy from 9 sellersshippingtotal.*1 new.*shipping €\d+\.\d\d€\d+\.\d\dIn your plan.*New.*Other offers.*Does not lower the total.*Sellers leaving your cart.*Change quantities/);
  assert.ok(root.querySelectorAll("details").every((node) => node.open === false), "every seller and line is closed at first");
  assert.doesNotMatch(root.text, /null|undefined|NaN|Seller\d+[+−]0/);
  await click(root, "Change quantities"); assert.equal(calls.pop()[0], "adjust");
  await click(root, "Continue comparing"); assert.equal(calls.pop()[0], "search");
  await click(root, "estimate"); assert.match(root.text, /Cards€.*Trustee fees.*Your plan€.*Your cart now€/, "the figure opens its sums");
  await click(root, "estimate");
  const ship = root.all().filter((node) => node.className === "s-ship");
  assert.equal(ship.length, 1 + 9 + 1, "one shipping cell per row, in the same column as the heading");
  // The same seller stays open while the plan changes around it.
  const seller = () => root.querySelectorAll("details").find((node) => /Seller02/.test(node.text));
  seller().open = true;
  drawPlanStep(root, planOf(cart, plan(cart), { check }), run);
  assert.equal(seller().open, true);
}
for (const extra of [{ check: checkOf(wizard, { phase: "before" }) }, { busy: true }, {}]) assert.match(drawn(drawPlanStep, planOf(wizard, null, extra)).text, /your Wizard result.*Your Wizard result/);
console.log("✓ panel-plan-add-check: model and DOM of the Plan screen");
