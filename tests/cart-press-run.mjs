// The order of a run that changes the cart (src/cart-press.mjs), against a small Cardmarket: it starts only
// after the question, reads the cart first, does one card at a time and stops at anything unexpected.
import assert from "node:assert/strict";
import { createCartPress, pressMinutes, pressRows, PAUSE_MS } from "../src/cart-press.mjs?v=20261230a1";
import { confirmPress, pressQuestion } from "../src/panel-press-confirm.mjs?v=20261230a1";
import { createOfferSearch } from "../src/offer-search.mjs?v=20261230a1";
import { cartRecord, planProgress } from "../src/plan-progress.mjs?v=20261230a1";
import { fakeDocument } from "./helpers/fake-dom.mjs";

const sellers = [0, 1, 2].map((sellerIndex) => ({ sellerIndex, sellerDisplayName: `Seller0${sellerIndex}`, decision: sellerIndex === 2 ? "drop" : "keep" }));
const row = (sellerIndex, articleId, cardName, more = {}) => ({ sellerIndex, sellerDisplayName: `Seller0${sellerIndex}`, articleId, cardName, condition: "Near Mint", unitPrice: 2, quantity: 1, selectedQuantity: 1, decision: "selected", ...more });
const add = (sellerIndex, articleId, cardName, copies = 1) => row(sellerIndex, articleId, cardName, { quantity: 0, selectedQuantity: copies, addQuantity: copies, decision: "add" });
const PLAN = { optimizationSessionId: "s1", source: "", sellers, rows: [row(0, "1", "Sol Ring"), row(0, "2", "Swamp", { quantity: 3 }), row(2, "3", "Forest", { selectedQuantity: 0, decision: "rejected" }), add(1, "11", "Arcane Signet", 2), add(1, "12", "Command Tower"), add(0, "13", "Island")] };

// cart: article → copies. offers: article → { price, available }. A press on the last copy takes the offer away.
// unmatched: articles the cart page cannot assign to their plan row (the seller lowered the price since).
function market({ plan = PLAN, cart = { 1: 1, 2: 3, 3: 1 }, offers = {}, proven = () => true, takes = () => true, header, during = () => {}, unmatched = [] } = {}) {
  const shop = { ...Object.fromEntries(plan.rows.filter((one) => one.articleId).map((one) => [one.articleId, { price: one.unitPrice, available: 5, condition: "NM" }])), ...offers };
  const log = [], waits = [], states = [], known = { plan, added: null, check: null };
  let clock = Date.parse("2026-12-25T12:00:00Z"), consent = null, page = "", loaded = 0;
  const stamp = () => new Date(clock += 1000).toISOString();
  const read = () => ({ plan: known.plan, progress: known.plan && planProgress(known.plan, cartRecord(known.plan, known.added, known.check)) });
  const host = {
    claimCartPress: async (one) => { if (consent) return false; consent = one; log.push(`consent ${one.kind} ${one.rows.join()}`); return true; },
    beatCartPress: async (runId) => consent?.runId === runId,
    releaseCartPress: async () => { consent = null; log.push("released"); },
    openPage: async (url) => {
      assert.doesNotMatch(url, /checkout/i);
      page = url.includes("ShoppingCart") ? "cart" : "seller"; loaded = stamp();
      log.push(page === "cart" ? "cart" : `page ${new URL(url).searchParams.get("name")}`);
      during("open", { page, press, known, host });
      return { ok: true, tabId: 7 };
    },
    checkCartIn: async (tabId, asked) => {
      assert.equal(page, "cart"); assert.equal(asked, known.plan);
      const rows = Object.entries(cart).filter(([, quantity]) => quantity).map(([articleId, quantity]) => {
        const row = plan.rows.findIndex((one) => one.articleId === articleId);
        return unmatched.includes(articleId) ? { row: null, quantity, sellerName: plan.rows[row].sellerDisplayName, cardName: plan.rows[row].cardName } : { row, quantity };
      });
      return { ok: true, progress: { schemaVersion: 1, sessionId: plan.optimizationSessionId, status: "ok", message: "", rows, cartCount: header === undefined ? rows.length : header, loadedAt: loaded, updatedAt: loaded } };
    },
    findOffer: async (tabId, { articleId }) => ({ ok: true, pages: 1, cartCopies: 0, offer: shop[articleId]?.available ? { ...shop[articleId] } : null }),
    pressCart: async (tabId, message) => {
      assert.ok(consent && consent.runId === message.runId && consent.rows.includes(message.row), "only with the consent stored");
      const { articleId, cardName } = plan.rows[message.row];
      log.push(`${message.action} ${message.quantity ? `${message.quantity}× ` : ""}${cardName}`);
      during("press", { press, known });
      if (!takes(cardName)) return { ok: true, pressed: true, proven: false };
      if (message.action === "remove") { cart[articleId] = plan.rows[message.row].selectedQuantity; return { ok: true, pressed: true, proven: true }; }
      cart[articleId] = (cart[articleId] || 0) + message.quantity;
      if (!proven(cardName)) return { ok: true, pressed: true, proven: false };
      known.added = { sessionId: plan.optimizationSessionId, quantities: { ...known.added?.quantities, [articleId]: cart[articleId] }, updatedAt: stamp() };
      return { ok: true, pressed: true, proven: true };
    }
  };
  const search = createOfferSearch({ host, redraw() {} });
  const press = createCartPress({
    host, read, redraw: () => { if (press.current) states.push(press.current.step); }, cartUrl: () => "https://www.cardmarket.com/en/Magic/ShoppingCart", tookCheck: (check) => { known.check = check; },
    show: async (index) => {
      const { plan: now, progress } = read(), seen = progress.rows[index];
      const error = await search.show({ ...now.rows[index], index }, { sessionId: "s1", inCart: seen.cart, left: seen.missing, copies: 99 });
      return { error, state: search.current?.state, tabId: search.current?.tabId };
    },
    wait: async (ms) => { waits.push(ms); }, random: () => 0.5, newId: () => "run"
  });
  const run = (kind = "add") => press.start({ kind, sessionId: "s1", rows: pressRows(known.plan, read().progress, kind) });
  return { log, waits, states, cart, known, press, run, search, read };
}
const presses = (one) => one.log.filter((line) => /^(add|remove) /.test(line));

// ── the whole plan: cards one by one, then the removals with a run of their own ────────────
{
  const one = market();
  assert.deepEqual(await one.run(), { ended: "done", error: "" });
  assert.deepEqual(one.log, ["consent add 3,4,5", "cart", "page Arcane Signet", "add 2× Arcane Signet", "page Command Tower", "add 1× Command Tower", "page Island", "add 1× Island", "cart", "released"], "the cart is read first and last");
  assert.deepEqual(one.waits, [3000, 3000, 3000], "a pause before every card");
  assert.ok(PAUSE_MS[0] >= 2000 && PAUSE_MS[1] <= 4000);
  assert.equal(one.press.current, null);
  assert.deepEqual(one.cart, { 1: 1, 2: 3, 3: 1, 11: 2, 12: 1, 13: 1 }, "nothing was removed");

  one.log.length = 0;
  assert.deepEqual(await one.run("remove"), { ended: "done", error: "" });
  assert.deepEqual(one.log, ["consent remove 1,2", "cart", "remove Swamp", "cart", "remove Forest", "cart", "released"], "the cart is read again after each");
  assert.deepEqual(one.cart, { 1: 1, 2: 1, 3: 0, 11: 2, 12: 1, 13: 1 });
  assert.equal(one.read().progress.state, "done", "exactly the planned cart");
  assert.deepEqual(pressRows(one.known.plan, one.read().progress, "add"), []);
}
// A Wizard plan: every card comes from its seller's page, also the unchanged ones, never the dropped one.
{
  const one = market({ plan: { ...PLAN, source: "wizard-capture" }, cart: {}, header: 0 });
  assert.equal((await one.run()).ended, "done");
  assert.deepEqual(one.cart, { 1: 1, 2: 1, 11: 2, 12: 1, 13: 1 });
}
// The user already added two by hand: the cart is read first, so they are not added again.
{
  const one = market({ cart: { 1: 1, 2: 3, 3: 1, 11: 1, 12: 1 } });
  await one.run();
  assert.deepEqual(presses(one), ["add 1× Arcane Signet", "add 1× Island"]);
  assert.equal(one.cart[11], 2);
}

// ── no proof on the page: the cart decides, and nothing is pressed twice ───────────────────
{
  let one = market({ proven: (name) => name !== "Command Tower" });
  assert.equal((await one.run()).ended, "done");
  assert.deepEqual(presses(one), ["add 2× Arcane Signet", "add 1× Command Tower", "add 1× Island"]);
  one = market({ takes: (name) => name !== "Command Tower" });
  const answer = await one.run();
  assert.equal(answer.ended, "failed");
  assert.match(answer.error, /Command Tower.*your cart did not change.*not try again/);
  assert.deepEqual(presses(one), ["add 2× Arcane Signet", "add 1× Command Tower"], "one press, then it stops");
  one = market({ takes: () => false, cart: { 1: 1, 2: 1, 3: 1, 11: 2, 12: 1, 13: 1 } });
  assert.match((await one.run("remove")).error, /Forest.*did not change/);
  assert.equal(presses(one).length, 1);
}

// ── sold, dearer, stopped, a changed plan, a page not understood ───────────────────────────
{
  let one = market({ offers: { 12: { price: 2, available: 0 } } });
  assert.deepEqual([(await one.run()).ended, one.search.current.state, presses(one).length], ["offer", "sold", 1], "the plan has to change first, so the rest is not added");
  one = market({ offers: { 11: { price: 9, available: 5, condition: "NM" } } });
  assert.deepEqual([(await one.run()).ended, one.search.current.state, presses(one).length], ["offer", "dearer", 0]);

  one = market({ during: (what, { press }) => { if (what === "press") press.stop(); } });
  assert.deepEqual([(await one.run()).ended, presses(one).length, one.log.at(-1)], ["stopped", 1, "released"], "Stop ends it after the card it is working on");
  one = market({ during: (what, { page, press }) => { if (page === "seller") press.stop(); } });
  assert.deepEqual([(await one.run()).ended, presses(one).length], ["stopped", 0], "not pressed after Stop");

  one = market({ during: (what, { known }) => { if (what === "press") known.plan = null; } });
  assert.deepEqual([(await one.run()).ended, presses(one).length], ["failed", 1], "Start over ends it");
  one = market({ cart: {}, header: null });
  assert.match((await one.run()).error, /could not see whether your cart is empty/);
  assert.equal(presses(one).length, 0);

  one = market();
  const both = await Promise.all([one.run(), one.run()]);
  assert.deepEqual([both.map((answer) => answer.ended), presses(one).length], [["done", "failed"], 3], "a double press is one run");
}

// ── the question before every run ──────────────────────────────────────────────────────────
// A copy that is in the cart, but not as planned (the seller lowered the price): the run says so and does not call it gone.
{
  const cheaper = market({ unmatched: ["12"] });
  const { ended, error } = await cheaper.run();
  assert.equal(ended, "failed");
  assert.match(error, /^Command Tower is in your cart, but not as planned .*Do not add it again/);
  assert.deepEqual(presses(cheaper), ["add 2× Arcane Signet", "add 1× Command Tower", "add 1× Island"], "one press each, none repeated");
  assert.equal(cheaper.cart[12], 1);
  // The same when the seller's page gave no proof and the cart had to say it.
  const unproven = market({ unmatched: ["12"], proven: (name) => name !== "Command Tower" });
  assert.match((await unproven.run()).error, /^Command Tower is in your cart, but not as planned/);
  assert.equal(presses(unproven).filter((line) => /Command Tower/.test(line)).length, 1);
}
{
  const cards = [{ name: "Arcane Signet", quantity: 2, seller: "Seller02" }, { name: "Command Tower", quantity: 1, seller: "Seller02" }, { name: "Island", quantity: 1, seller: "Seller01" }];
  const adding = pressQuestion({ kind: "add", cards, total: "€230.04", estimate: true }), text = JSON.stringify(adding);
  assert.equal(adding.title, "Put 3 cards (4 copies) in your real cart?");
  for (const part of [/about €230\.04 with shipping/, /buys nothing, you pay on Cardmarket yourself/, /Leave the Cardmarket tab alone/, /stop at any time/, /Only go on if you want to buy these cards/, /may suspend accounts/, /own risk/]) assert.match(text, part);
  assert.equal(adding.yes, "Yes, add 3 cards");
  const removing = pressQuestion({ kind: "remove", cards: cards.slice(0, 1) });
  assert.equal(removing.title, "Remove 1 card (2 copies) from your real cart?");
  assert.match(removing.lead, /^Arcane Signet from Seller02\. If a card of your plan is missing from the cart, nothing is removed\./);
  assert.deepEqual([removing.yes, removing.risk], ["Yes, remove 1 card", ""]);
  assert.deepEqual([pressMinutes(1), pressMinutes(29)], [1, 5]);

  const { Node } = fakeDocument(), keys = [];
  Object.assign(document, { addEventListener: (type, listener) => keys.push(listener), removeEventListener: (type, listener) => keys.splice(keys.indexOf(listener), 1) });
  Node.prototype.remove = function remove() { this.parent.children = this.parent.children.filter((one) => one !== this); };
  const footer = new Node("div"), classes = new Set();
  footer.classList = { add: (name) => classes.add(name), remove: (name) => classes.delete(name) };
  const buttons = () => footer.querySelectorAll("button");
  let answer = confirmPress(adding, footer);
  assert.equal(footer.children[0].getAttribute("role"), "alertdialog");
  assert.deepEqual([buttons().map((one) => one.text), document.activeElement.text, classes.has("asking")], [["Not now", "Yes, add 3 cards"], "Not now", true], "the focus is on the harmless button");
  assert.equal(await confirmPress(adding, footer), false, "asked once at a time");
  await buttons()[0].fire("click");
  assert.deepEqual([await answer, footer.children.length, classes.size, keys.length], [false, 0, 0, 0]);
  answer = confirmPress(adding, footer);
  keys[0]({ key: "Escape", preventDefault() {}, stopPropagation() {} });
  assert.equal(await answer, false, "Escape means Not now");
  answer = confirmPress(adding, footer);
  await buttons()[1].fire("click");
  assert.equal(await answer, true);
}
console.log("✓ cart-press-run: order, one press each, proof by the cart, stop, question");
