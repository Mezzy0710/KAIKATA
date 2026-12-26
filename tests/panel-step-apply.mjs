// The Apply screen: the pure model (order, states, next press), the two progress records behind it, the
// search for an offer on the seller's page, and the DOM on a tiny fake document.
import assert from "node:assert/strict";
import { applyStepModel, drawApplyStep, wizardAddress } from "../src/panel-step-apply.mjs?v=20261230a1";
import { cartRecord, correctedAdditions, planProgress } from "../src/plan-progress.mjs?v=20261230a1";
import { createOfferSearch, judgeOffer } from "../src/offer-search.mjs?v=20261230a1";
import { fakeDocument } from "./helpers/fake-dom.mjs";

const sellers = [{ sellerIndex: 0, sellerDisplayName: "Seller01", decision: "keep" }, { sellerIndex: 1, sellerDisplayName: "Seller02", decision: "keep" },
  { sellerIndex: 2, sellerDisplayName: "Seller03", decision: "keep" }, { sellerIndex: 3, sellerDisplayName: "Seller09", decision: "drop" }];
const row = (sellerIndex, cardName, extra = {}) => ({ sellerIndex, sellerDisplayName: sellers[sellerIndex].sellerDisplayName, itemIndex: 0, cardName, condition: "Near Mint", language: "English", quantity: 1, selectedQuantity: 1, unitPrice: 2, articleId: "", decision: "selected", ...extra });
const add = (sellerIndex, cardName, articleId, quantity = 1, extra = {}) => row(sellerIndex, cardName, { itemIndex: null, articleId, quantity: 0, selectedQuantity: quantity, addQuantity: quantity, decision: "add", ...extra });
const cartPlan = { optimizationSessionId: "s1", source: "", sellers, rows: [
  row(0, "Sol Ring", { articleId: "1" }), row(0, "Swamp", { articleId: "2", quantity: 3, selectedQuantity: 1 }), row(3, "Forest", { articleId: "3", quantity: 2, selectedQuantity: 0, decision: "rejected" }),
  add(1, "Arcane Signet", "11", 2), add(1, "Command Tower", "12"), add(2, "Island", "13")] };
const wizardPlan = { ...cartPlan, source: "wizard-capture", sourceUrl: "https://www.cardmarket.com/de/Magic/Wants/ShoppingWizard/Results/1",
  rows: [row(0, "Sol Ring", { articleId: "1" }), row(0, "Swamp", { articleId: "2", quantity: 2, selectedQuantity: 2 }), row(3, "Forest", { articleId: "3", selectedQuantity: 0, decision: "rejected" }), ...cartPlan.rows.slice(3)] };

const T = (minute) => new Date(Date.UTC(2026, 11, 24, 12, minute)).toISOString();
const added = (quantities, minute = 5) => ({ sessionId: "s1", quantities, updatedAt: T(minute) });
// rows: [plan row or null, copies, details]. loaded: when the cart page was opened.
const seen = (rows, loaded = 1, extra = {}) => ({ schemaVersion: 1, sessionId: "s1", status: "ok", message: "", loadedAt: T(loaded), updatedAt: T(loaded + 1), rows: rows.map(([index, quantity, more]) => ({ row: index, quantity, ...more })), ...extra });
const summary = { total: "€324.13", saving: { text: "€12.40 saved", tone: "good" }, badge: { text: "Estimate" }, shipments: 8, shipmentsLabel: { text: "shipments, ", fewer: "2 fewer" } };
const page = (type, extra = {}) => ({ activePage: { type, url: "", seller: "", ...extra } });
const model = (plan, adds, check, extra = {}) => applyStepModel({ plan, progress: planProgress(plan, cartRecord(plan, adds, check)), checked: Boolean(check && !check.carried), summary, ...extra });
const states = (one) => Object.fromEntries(one.groups.flatMap((group) => group.blocks.flatMap((block) => block.rows.map((card) => [`${group.id}:${card.name}`, card.state?.word || (card.button ? (card.button.disabled ? "Show (later)" : "Show") : "")]))));

// ── from a cart ────────────────────────────────────────────────────────────────────────────
{
  let one = model(cartPlan, null, null, page("other"));
  assert.deepEqual([one.left, one.done, one.labels[0]], [5, 0, "changes left"], "three cards to add, two rows to remove");
  assert.deepEqual(one.groups.map((group) => [group.id, group.hint, group.blocks.map((block) => [block.name, `${block.finished} of ${block.total}`, Boolean(block.current)])]), [
    ["add", "from the seller", [["Seller02", "0 of 2", true], ["Seller03", "0 of 1", false]]],
    ["rem", "once the new ones are in", [["Seller01", "0 of 1", false], ["Seller09", "0 of 1", false]]]]);
  assert.deepEqual(states(one), { "add:Arcane Signet": "Show", "add:Command Tower": "Show", "add:Island": "Show", "rem:Swamp": "Show (later)", "rem:Forest": "Show (later)" });
  assert.deepEqual([one.primary.label, one.primary.action, one.primary.kind], ["Add 3 cards", "press-ask", "add"]);
  assert.deepEqual([one.primary.skip.label, one.primary.skip.action, one.primary.skip.index], ["Show Arcane Signet, I add it myself", "show", 3], "by hand stays possible");

  // One of two copies is in: the card stays open and is not done.
  one = model(cartPlan, added({ 11: 1 }), null, page("other"));
  assert.deepEqual([one.left, one.done, one.groups[0].blocks[0].rows[0].part], [5, 0, "1 of 2 in your cart"]);
  one = model(cartPlan, added({ 11: 2 }), null, page("other"));
  assert.deepEqual([one.left, one.done, states(one)["add:Arcane Signet"], one.primary.label, one.primary.skip.index], [4, 1, "In cart", "Add 2 cards", 4]);
  // The seller whose page is open goes on.
  one = model(cartPlan, null, null, page("seller-offers", { seller: "seller03" }));
  assert.match(one.primary.skip.label, /^Show Island/);

  // Every new card is in: now the removals, on the cart page.
  const allIn = added({ 11: 2, 12: 1, 13: 1 });
  one = model(cartPlan, allIn, null, page("seller-offers", { seller: "seller03" }));
  assert.deepEqual([states(one)["rem:Swamp"], states(one)["rem:Forest"], one.primary.label, one.primary.action, one.primary.kind, one.primary.skip.action], ["Show", "Show", "Remove 2 cards", "press-ask", "remove", "open-cart"]);
  assert.equal(one.groups[1].blocks[0].current, true);
  assert.equal(one.groups[1].blocks[0].rows[0].part, "keep 1 of 3");
  one = model(cartPlan, allIn, seen([[0, 1], [1, 3], [2, 2], [3, 2], [4, 1], [5, 1]], 9), page("cart"));
  assert.deepEqual([one.primary.action, one.primary.skip.action, states(one)["rem:Swamp"]], ["press-ask", "check-cart", ""], "the marks are on that page");
  one = model(cartPlan, allIn, seen([[0, 1], [1, 1], [2, 2], [3, 2], [4, 1], [5, 1]], 9), page("cart"));
  assert.deepEqual([one.left, one.done, states(one)["rem:Swamp"]], [1, 4, "Removed"]);
  one = model(cartPlan, allIn, seen([[0, 1], [1, 1], [3, 2], [4, 1], [5, 1]], 9), page("cart"));
  assert.deepEqual([one.mode, one.primary.label, one.primary.action, one.primary.note, one.summary.total], ["done", "Check out on Cardmarket", "check-out", "You pay there, not here", "€324.13"]);
}

// ── from a Wizard result ───────────────────────────────────────────────────────────────────
{
  let one = model(wizardPlan, null, null, page("other"));
  assert.deepEqual([one.left, one.labels.join(), one.groups.map((group) => group.id).join()], [5, "cards to add,in your cart", "wiz,add"]);
  assert.deepEqual(one.untick, [], "nothing to untick while KAIKATA adds the cards");
  assert.deepEqual(model(wizardPlan, null, null, page("wizard")).untick.map((card) => card.name), ["Forest"]);
  assert.deepEqual([one.primary.action, one.primary.label, one.primary.skip.action], ["press-ask", "Add 5 cards", "open-wizard"]);
  assert.ok(Object.values(states(one)).every((word) => word === ""), "first the Wizard result");
  assert.equal(model(wizardPlan, null, null, page("wizard")).primary.action, "open-cart");
  assert.equal(model(wizardPlan, null, null, page("wizard")).primary.skip.action, "press-ask");
  assert.equal(model(wizardPlan, null, seen([]), page("cart")).primary.action, "press-ask");
  one = model(wizardPlan, null, seen([[0, 1], [1, 2]]), page("cart"));
  assert.deepEqual([one.left, one.done, one.untick.length, one.primary.label, one.groups[0].blocks[0].finished], [3, 2, 0, "Add 3 cards", 2]);
  // Forgot to untick a card: it is a removal, and it waits.
  one = model(wizardPlan, null, seen([[0, 1], [1, 2], [2, 1]]), page("cart"));
  assert.deepEqual([one.groups.at(-1).id, one.groups.at(-1).hint, one.left, one.labels[0]], ["rem", "once the new ones are in", 4, "changes left"]);
  // The Wizard could not add one: it is offered like any other card.
  one = model(wizardPlan, added({ 11: 2, 12: 1, 13: 1 }), seen([[0, 1]]), page("other"));
  assert.deepEqual([states(one)["wiz:Swamp"], one.primary.label, one.primary.skip.index], ["Show", "Add 1 card", 1]);
  assert.equal(one.groups[0].blocks[0].waits, false, "the block with the open card is open");
  assert.equal(model({ ...cartPlan, rows: [add(1, "Nykthos, Shrine to Nyx", "20")] }, null, null, page("other")).primary.skip.label, "Show Nykthos, I add it myself");
  one = model(wizardPlan, added({ 11: 2, 12: 1, 13: 1 }), seen([[0, 1], [1, 2]]), page("seller-offers"));
  assert.equal(one.mode, "done");
  assert.equal(wizardAddress(wizardPlan), wizardPlan.sourceUrl);
  for (const sourceUrl of ["https://evil.example/en/Magic/Wants/ShoppingWizard/1", "http://www.cardmarket.com/en/Magic/Wants/ShoppingWizard", "https://www.cardmarket.com/en/Magic/Checkout", "", undefined]) {
    assert.equal(wizardAddress({ sourceUrl }), "https://www.cardmarket.com/en/Magic/Wants/ShoppingWizard");
  }
}

// ── sold, dearer, fewer, not found ─────────────────────────────────────────────────────────
{
  const at = (search, extra = page("seller-offers", { seller: "seller02" })) => model(cartPlan, null, null, { search: { index: 3, ...search }, ...extra });
  for (const [search, word, note] of [
    [{ state: "sold" }, "Sold", "Arcane Signet was sold since the check"],
    [{ state: "dearer", price: 3.5 }, "Now €3.50", "Arcane Signet is dearer now: €3.50 instead of €2.00"],
    [{ state: "worse" }, "Changed", "Arcane Signet is offered in a worse condition now"],
    [{ state: "fewer", available: 1, left: 2 }, "Only 1", "Only 1 of 2 copies left. Add it first if you want it"],
    [{ state: "missing" }, "Not found", "Arcane Signet is not on the pages KAIKATA can see"]]) {
    const one = at(search);
    assert.deepEqual([states(one)["add:Arcane Signet"], one.primary.label, one.primary.action, one.primary.note, one.primary.skip.action], [word, "Plan without this offer", "plan-without", note, "show-again"]);
    assert.equal(one.left, 5, "nothing is done by a search");
  }
  let one = at({ state: "opening" });
  assert.deepEqual([one.primary.disabled, states(one)["add:Arcane Signet"], states(one)["add:Island"]], [true, "Opening", "Show (later)"]);
  one = at({ state: "found" });
  assert.deepEqual([states(one)["add:Arcane Signet"], one.primary.action, one.primary.outline, one.primary.skip.label, one.primary.skip.action], ["Page open", "open-cart", true, "Let KAIKATA add 3 cards", "press-ask"], "the press on the page is the user's");
  assert.equal(at({ state: "found" }, page("other")).primary.skip.label, "Show Arcane Signet, I add it myself", "that page is not in front any more");
  assert.equal(at({ state: "in-cart?" }).primary.label, "Check my cart");
  // The one copy that was left is in: the offer has no more.
  one = model(cartPlan, added({ 11: 1 }), null, { search: { index: 3, state: "fewer", available: 1, left: 2 }, ...page("seller-offers") });
  assert.deepEqual([states(one)["add:Arcane Signet"], one.primary.note], ["No more", "The seller has no more copies of Arcane Signet"]);
  // A card that reached the cart is done, whatever an older search said.
  one = model(cartPlan, added({ 11: 2 }), null, { search: { index: 3, state: "sold" }, ...page("other") });
  assert.deepEqual([states(one)["add:Arcane Signet"], one.primary.skip.index], ["In cart", 4]);
}

// ── while KAIKATA changes the cart (cart-press.mjs) ─────────────────────────────────────────
{
  const run = { kind: "add", sessionId: "s1", total: 3, at: 1, row: 4, step: "pressing", stopping: false };
  let one = model(cartPlan, added({ 11: 2 }), null, { press: run, ...page("seller-offers", { seller: "seller02" }) });
  assert.deepEqual([one.primary.label, one.primary.action, one.primary.note], ["Stop", "press-stop", "Adding 2 of 3. Keep this panel open"]);
  assert.deepEqual([states(one)["add:Command Tower"], states(one)["add:Island"], one.newPlan], ["Adding", "Show (later)", false], "one card at a time, nothing else can be pressed");
  one = model(cartPlan, null, null, { press: { ...run, stopping: true } });
  assert.deepEqual([one.primary.label, one.primary.disabled], ["Stopping…", true]);
  assert.equal(model(cartPlan, null, null, { press: { ...run, row: null, step: "cart" } }).primary.note, "Reading your cart first");
  one = model(cartPlan, null, seen([[0, 1], [1, 3], [2, 2], [3, 2], [4, 1], [5, 1]], 9), { press: { ...run, kind: "remove", row: 2, at: 0, total: 2 }, ...page("cart") });
  assert.deepEqual([states(one)["rem:Forest"], one.primary.note], ["Removing", "Removing 1 of 2. Keep this panel open"]);
  one = model(cartPlan, null, seen([[0, 1], [1, 1], [3, 2], [4, 1], [5, 1]], 9), { press: run, ...page("cart") });
  assert.equal(one.primary.action, "press-stop", "finished only when the run is over");
}

// ── what else can be in the way ────────────────────────────────────────────────────────────
{
  assert.equal(applyStepModel({}).mode, "none");
  let one = model(cartPlan, null, seen([], 1, { status: "unreadable", message: "Cardmarket page changed: x." }), page("cart"));
  assert.deepEqual([one.mode, one.alerts[0].tone, one.primary.action], ["unreadable", "danger", "check-cart"]);
  const full = [[0, 1], [1, 1], [3, 2], [4, 1], [5, 1]];
  one = model(cartPlan, null, seen([...full, [null, 1, { cardName: "Black Lotus" }]], 9), page("cart"));
  assert.deepEqual([one.mode, one.left, one.unknown[0].name, one.newPlan], ["open", 0, "Black Lotus", true], "an unknown card is no match, and never a removal");
  // The same card in another printing is named as that, with both printings.
  const other = { ...cartPlan, rows: cartPlan.rows.map((row, index) => (index === 4 ? { ...row, setName: "Modern Masters 2017" } : row)) };
  one = model(other, null, seen([[0, 1], [null, 1, { sellerName: "Seller02", cardName: "Command Tower", condition: "NM", otherPrintingOf: 4, printing: "#269" }]]), page("cart"));
  assert.deepEqual([one.unknown, one.newPlan, one.versions], [[], true, [{ name: "Command Tower", meta: "Seller02, NM", text: "1 copy", printing: "#269", planned: "Modern Masters 2017" }]]);
  {
    const { Node } = fakeDocument(), root = new Node("div");
    drawApplyStep(root, one, () => {});
    assert.match(root.text, /Another printing than planned.*In your cart: #269.*Your plan: Modern Masters 2017/s);
  }
  // A planned card left the cart: it is missing, and removals wait for it.
  one = model(cartPlan, null, seen([[1, 1], [2, 2], [3, 2], [4, 1], [5, 1]], 9), page("other"));
  assert.deepEqual([one.groups.map((group) => group.id).join(), states(one)["back:Sol Ring"], states(one)["rem:Forest"], one.primary.label], ["add,back,rem", "Show", "Show (later)", "Add 1 card"]);
  // Nothing left by the seller pages, but the cart itself was not read for this plan.
  const adds = { ...cartPlan, rows: cartPlan.rows.map((one) => ({ ...one, selectedQuantity: one.decision === "add" ? one.selectedQuantity : one.quantity, decision: one.decision === "add" ? "add" : "selected" })) };
  one = model(adds, added({ 11: 2, 12: 1, 13: 1 }), null, page("other"));
  assert.deepEqual([one.mode, one.left, one.primary.label], ["open", 0, "Check my cart"]);
  one = model(adds, null, seen([[0, 1], [1, 3], [2, 2], [3, 2], [4, 1], [5, 1]], 1, { carried: true }), page("other"));
  assert.deepEqual([one.mode, one.primary.label], ["open", "Check my cart"], "carried over from an older plan is no reading either");
  assert.equal(model(cartPlan, null, seen([[0, 1]], 9), { finished: true, ...page("other") }).alerts[0].strong, "You finished this plan.");
  // Saves of older versions: "the adds are done" lets the removals start.
  assert.equal(states(model(cartPlan, null, null, { declared: true, ...page("other") }))["rem:Forest"], "Show");
}

// ── two records that disagree: the newer reading of the cart decides ───────────────────────
{
  const cartOf = (adds, check) => planProgress(cartPlan, cartRecord(cartPlan, adds, check)).rows.map((one) => one.cart);
  assert.deepEqual(cartOf(null, null), [1, 3, 2, 0, 0, 0], "a plan made from a cart starts with that cart");
  assert.deepEqual(cartOf(added({ 11: 2 }, 5), seen([[0, 1]], 1)), [1, 0, 0, 2, 0, 0], "proven after the cart page was opened");
  assert.deepEqual(cartOf(added({ 11: 2 }, 5), seen([[0, 1], [3, 1]], 1)), [1, 0, 0, 2, 0, 0], "the same copies are not counted twice");
  assert.deepEqual(cartOf(added({ 11: 2 }, 5), seen([[0, 1], [3, 1]], 7)), [1, 0, 0, 1, 0, 0], "the user took one out again");
  assert.deepEqual(cartOf({ ...added({ 11: 2 }), sessionId: "old" }, null), [1, 3, 2, 0, 0, 0]);
  const corrected = correctedAdditions(cartPlan, added({ 11: 2 }, 5), seen([[3, 1]], 7));
  assert.deepEqual([corrected.quantities, corrected.updatedAt], [{ 11: 1 }, T(7)]);
  assert.equal(correctedAdditions(cartPlan, added({ 11: 2 }, 5), seen([[3, 1]], 1)), null, "the older reading corrects nothing");
  assert.equal(correctedAdditions(cartPlan, corrected, seen([[3, 1]], 7)), null, "written once");
}

// ── the search: one tab, two addresses, then sold ──────────────────────────────────────────
{
  const target = { ...cartPlan.rows[3], index: 3 }, hit = { price: 2, available: 4, condition: "NM" };
  const lookup = async (answers, options = {}) => {
    const opened = [], asked = [], states = [];
    const search = createOfferSearch({ redraw: () => states.push(search.current?.state), host: {
      openPage: async (url) => { opened.push(url); return { ok: true, tabId: 4 }; },
      findOffer: async (tabId, message) => { asked.push(message); return answers[Math.min(asked.length, answers.length) - 1]; }
    } });
    const error = await search.show(target, { sessionId: "s1", inCart: 0, left: 2, copies: 6, ...options });
    return { search, opened, asked, states, error };
  };
  const none = { ok: true, offer: null, pages: 1, cartCopies: 6 };
  let run = await lookup([{ ok: true, offer: hit }]);
  assert.deepEqual([run.opened.length, run.states, run.error], [1, ["opening", "found"], ""]);
  assert.deepEqual(run.asked[0], { articleId: "11", sellerName: "Seller02", inCart: 0, left: 2, maxPrice: 2.005 });
  run = await lookup([none, { ok: true, offer: hit }]);
  assert.deepEqual([run.opened.length, run.search.current.state], [2, "found"], "the name alone finds it");
  assert.match(run.opened[1], /Singles\?name=Arcane%20Signet&sortBy=name_asc$/);
  run = await lookup([none]);
  assert.deepEqual([run.opened.length, run.search.current.state], [2, "sold"]);
  assert.equal((await lookup([{ ...none, pages: 3 }])).search.current.state, "missing", "more pages than KAIKATA saw prove nothing");
  // More copies in the cart than KAIKATA knows of: it may be this card. Asked once, then it is sold.
  run = await lookup([{ ...none, cartCopies: 7 }]);
  assert.equal(run.search.current.state, "in-cart?");
  await run.search.show(target, { sessionId: "s1", inCart: 0, left: 2, copies: 6 });
  assert.equal(run.search.current.state, "sold");
  run = await lookup([{ ok: false, code: "challenge", error: "Login" }]);
  assert.deepEqual([run.error, run.search.current, run.opened.length], ["Login", null, 1], "an unreadable page is never a sold card");
  // A second press while the first page still loads: only the second counts.
  let release;
  const search = createOfferSearch({ redraw() {}, host: { openPage: (url) => (url.includes("Island") ? Promise.resolve({ ok: true, tabId: 4 }) : new Promise((resolve) => { release = () => resolve({ ok: true, tabId: 4 }); })), findOffer: async () => ({ ok: true, offer: hit }) } });
  const first = search.show(target, { sessionId: "s1", inCart: 0, left: 1, copies: 0 });
  await search.show({ ...cartPlan.rows[5], index: 5 }, { sessionId: "s1", inCart: 0, left: 1, copies: 0 });
  release(); await first;
  assert.deepEqual([search.current.index, search.current.state], [5, "found"]);

  assert.deepEqual(judgeOffer(target, { offer: hit }, 2), { state: "found" });
  assert.deepEqual(judgeOffer(target, { offer: { ...hit, price: 2.01 } }, 2), { state: "dearer", price: 2.01 });
  assert.deepEqual(judgeOffer(target, { offer: { ...hit, price: 1.5 } }, 2), { state: "found" }, "cheaper is fine");
  assert.deepEqual(judgeOffer(target, { offer: { ...hit, condition: "EX" } }, 2), { state: "worse" });
  assert.deepEqual(judgeOffer(target, { offer: { ...hit, available: 1 } }, 2), { state: "fewer", available: 1, left: 2 });
  assert.deepEqual(judgeOffer({ ...target, currentUnitPrice: 3 }, { offer: { ...hit, price: 3 } }, 1), { state: "found" }, "the price at the check counts");
}

// ── DOM ────────────────────────────────────────────────────────────────────────────────────
const { Node } = fakeDocument();
const calls = [], run = (action, detail) => calls.push([action, detail]);
const drawn = (one) => { const root = new Node("div"); drawApplyStep(root, one, run); return root; };
{
  const countries = new Map([[1, "Germany"]]);
  let root = drawn(model(cartPlan, added({ 11: 2 }), null, { countries, ...page("other") }));
  assert.match(root.text, /^4changes left1doneNew in your planfrom the seller.*Seller02.*1 of 2.*2× Arcane Signet.*In cart.*1× Command Tower.*Show.*Not needed any more/s);
  assert.doesNotMatch(root.text, /null|undefined|NaN|\bAdd\b/);
  const show = root.querySelectorAll("button").filter((node) => node.text === "Show");
  assert.deepEqual(show.map((node) => node.disabled), [false, false, true, true]);
  await show[1].fire("click");
  assert.deepEqual(calls.pop(), ["show", { index: 5 }]);
  const open = root.querySelectorAll("details").filter((node) => node.open);
  assert.equal(open.length, 1, "only the seller to work on is open");
  root = drawn(model(wizardPlan, null, null, page("other")));
  assert.match(root.text, /cards to add.*Unchanged.*Wizard result.*New in your plan/s);
  root = drawn(model(cartPlan, null, seen([[0, 1], [1, 1], [3, 2], [4, 1], [5, 1]], 9), page("cart")));
  assert.match(root.text, /Your cart matches the plan.*€324\.13.*€12\.40 saved.*estimate.*8shipments.*2 fewer/s);
  root = drawn(model(cartPlan, null, seen([[0, 1], [null, 1, { cardName: "<img src=x>" }]], 9), page("cart")));
  assert.match(root.text, /Not in this plan.*<img src=x>/s);
  assert.equal(root.querySelectorAll("img").length, 0);
  await root.querySelectorAll("button").find((node) => /new plan/.test(node.text)).fire("click");
  assert.equal(calls.pop()[0], "new-plan");
  for (const one of [applyStepModel({}), model(cartPlan, null, seen([], 1, { status: "unreadable", message: "x" }), page("cart"))]) assert.ok(drawn(one).text.length > 10);
}

// ── "Show" on a kept card of a plan built by buildConfirmedPlan (audit of 25 Dec 2026) ─────
// The rows above are made by hand. A real plan's kept rows had no seller name, so "Show" opened
// /Users/undefined/Offers/Singles and the seller's page answered "wrong page".
{
  const { SOURCES, state, plain, optimizeCart, buildOfferGroups } = await import("./helpers/december.mjs");
  const { buildConfirmedPlan } = await import("../src/confirmed-plan.mjs?v=20261230a1");
  for (const [source, load] of SOURCES) {
    load();
    const plan = plain(await buildConfirmedPlan(state.parsed, optimizeCart(state.parsed.sellers, buildOfferGroups(state.parsed.sellers)), { confirmedAt: "2026-12-25T00:00:00Z" }));
    const index = plan.rows.findIndex((row) => row.decision === "selected");
    const seller = plan.sellers.find((one) => one.sellerIndex === plan.rows[index].sellerIndex).sellerDisplayName;
    assert.ok(plan.rows.every((row) => row.sellerDisplayName === plan.sellers.find((one) => one.sellerIndex === row.sellerIndex).sellerDisplayName), `${source}: every row names its seller`);
    // Everything the plan keeps is in the cart, except that one card.
    const record = { schemaVersion: 1, sessionId: plan.optimizationSessionId, status: "ok", message: "", rows: plan.rows.flatMap((row, i) => (i !== index && row.selectedQuantity ? [{ row: i, quantity: row.selectedQuantity }] : [])) };
    const next = applyStepModel({ plan, progress: planProgress(plan, record), checked: true, activePage: { type: "other" } }).primary.skip;
    assert.deepEqual([next.action, next.index], ["show", index], source);
    const opened = [], asked = [];
    const search = createOfferSearch({ redraw() {}, host: { openPage: async (url) => { opened.push(url); return { ok: true, tabId: 1 }; }, findOffer: async (_tab, message) => { asked.push(message); return { ok: true, offer: null, pages: 1, cartCopies: 0 }; } } });
    await search.show({ ...plan.rows[index], index }, { sessionId: plan.optimizationSessionId, inCart: 0, left: 1, copies: 0 });
    assert.ok(opened.length > 0 && opened.every((url) => url.includes(`/Users/${encodeURIComponent(seller)}/Offers/Singles?`)), `${source}: ${opened[0]}`);
    assert.ok(asked.every((message) => message.sellerName === seller), `${source}: seller sent to the page`);
  }
}

// ── One copy too many of the card shown last, another card still to add (audit of 25 Dec 2026) ──
// The next press was "Show" for the card to remove, on its seller's page, and never moved on.
{
  const add = (articleId, cardName, sellerIndex) => ({ sellerIndex, sellerDisplayName: `S${sellerIndex}`, itemIndex: null, articleId, cardName, quantity: 0, selectedQuantity: 1, addQuantity: 1, unitPrice: 1, decision: "add" });
  const plan = { optimizationSessionId: "s", source: "", sellers: [0, 1].map((sellerIndex) => ({ sellerIndex, sellerDisplayName: `S${sellerIndex}`, decision: "keep" })), rows: [add("1", "Sol Ring", 0), add("2", "Island", 1)] };
  const check = { schemaVersion: 1, sessionId: "s", status: "ok", message: "", rows: [{ row: 0, quantity: 2 }], loadedAt: "2026-12-25T10:00:00Z" };
  const next = applyStepModel({ plan, progress: planProgress(plan, cartRecord(plan, null, check)), checked: true, search: { index: 0, sessionId: "s", state: "found" }, activePage: { type: "other" } }).primary.skip;
  assert.deepEqual([next.action, next.index], ["show", 1]);
}
console.log("✓ panel-step-apply: order, states, records, search and DOM");
