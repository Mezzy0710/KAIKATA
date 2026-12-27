// "Plan without this offer" and planning again (src/plan-hold.mjs, src/candidates-flow.mjs) on the December
// cart and Wizard result: what is in the user's cart stays in the plan and is never asked for twice.
import assert from "node:assert/strict";
import { SOURCES, buildOfferGroups, capture, extension, itemsOf, plain, state, stockRow, suite, withStock } from "./helpers/december.mjs";
import { lastInputs, planHold, setPlanHold } from "../src/candidates-flow.mjs?v=20261230a1";
import { buildConfirmedPlan } from "../src/confirmed-plan.mjs?v=20261230a1";
import { buildHold, carryProgress, lessWanted, planBase } from "../src/plan-hold.mjs?v=20261230a1";
import { cartRecord, planProgress } from "../src/plan-progress.mjs?v=20261230a1";
import { runPlanOptimization } from "../src/candidates-flow.mjs?v=20261230a1";

const { test, finish } = suite("plan-hold");
let seed = 7;
const random = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
const AT = "2026-12-24T12:00:00.000Z";

// Two foreign sellers and one of the cart offer copies of the dearest cards, each a little cheaper.
function stock() {
  const rows = itemsOf(state.parsed).sort((a, b) => b.item.price - a.item.price).slice(0, 8), known = state.parsed.sellers[1];
  const offers = (name, cut) => rows.map((row, index) => ({ ...stockRow(row, { idArticle: `${cut}${index}77`, price: Math.max(0.02, Math.round(row.item.price * (1 - cut / 100) * 100) / 100), available: Math.max(1, row.item.quantity), sellerName: name }) }));
  return [capture("Fresh01", offers("Fresh01", 40)), capture("Fresh02", offers("Fresh02", 35)), capture(known.sellerName, offers(known.sellerName, 30), { sellerCountry: known.sellerCountry })];
}
async function planNow(captures) {
  setPlanHold(null);
  const { result } = withStock(captures);
  const plan = plain(await buildConfirmedPlan(state.parsed, result));
  return { plan, base: plain(planBase(plan.optimizationSessionId, result, lastInputs())) };
}
async function planAgain(hold) {
  setPlanHold(plain(hold));
  const result = runPlanOptimization();
  if (result.partialPlan) return { result };
  const plan = plain(await buildConfirmedPlan(state.parsed, result));
  const carried = plain(carryProgress(plan, planHold()));
  return { result, plan, base: plain(planBase(plan.optimizationSessionId, result, lastInputs())), carried, progress: planProgress(plan, cartRecord(plan, carried?.added, carried?.check)) };
}
const nameOf = (plan, row) => `${row.cardName}@${row.sellerDisplayName}#${row.articleId}`;
// Copies in the cart per listing, of the rows the plan wants.
function inCart(plan, progress) {
  const map = new Map();
  progress.rows.forEach((one, index) => { const copies = Math.min(one.cart, one.keep); if (copies) { const key = nameOf(plan, plan.rows[index]); map.set(key, (map.get(key) || 0) + copies); } });
  return map;
}
const cartWith = (plan, copies) => ({ schemaVersion: 1, sessionId: plan.optimizationSessionId, status: "ok", message: "", loadedAt: AT, updatedAt: AT, rows: Object.entries(copies).map(([row, quantity]) => ({ row: Number(row), quantity })) });
// The cart once the user has done all the plan says: the listings the optimizer bought, as the cart page shows
// them. Built from the run's result, not from the plan's own counts, and read by the cart page's own matching.
function boughtCart(result) {
  const sellers = new Map();
  for (const offer of result.selectedOffers) {
    const seller = lastInputs().sellers[offer.sellerIndex], own = Number.isInteger(offer.itemIndex) ? seller.items[offer.itemIndex] : null;
    const name = offer.sellerName || seller.sellerName, row = own || offer;
    if (!sellers.has(name)) sellers.set(name, []);
    sellers.get(name).push({
      articleId: String(offer.articleId || offer.stockArticleId || own?.articleId || ""), productId: String(row.productId || ""), cardName: row.cardName,
      collectorNumber: row.collectorNumber || "", setName: row.setName || "", condition: row.condition, language: row.language || "", foil: row.foil,
      signed: row.signed, altered: row.altered, price: offer.unitPrice, quantity: offer.requiredQuantity
    });
  }
  return [...sellers].map(([name, items]) => ({ name, items }));
}
const stateOfCart = (plan, sellers) => planProgress(plan, cartRecord(plan, null, { ...plain(extension.CartforgeMatching.buildCheckProgress(plan, { sellers: plain(sellers) })), loadedAt: AT, updatedAt: AT })).state;
const copiesWanted = () => buildOfferGroups(state.parsed.sellers).reduce((sum, group) => sum + (state.desiredQuantityByCard[group.cardName] ?? 1), 0);

for (const [source, load] of SOURCES) {
  await test(`${source}: a sold card leaves everything that is in the cart alone`, async () => {
    load();
    const { plan, base } = await planNow(stock());
    const adds = plan.rows.flatMap((row, index) => (row.decision === "add" ? [index] : []));
    assert.ok(adds.length >= 3, `needs adds, has ${adds.length}`);
    const [done, sold] = adds, wizard = plan.source === "wizard-capture";
    const added = { sessionId: plan.optimizationSessionId, quantities: { [plan.rows[done].articleId]: plan.rows[done].addQuantity }, updatedAt: AT };
    const progress = planProgress(plan, cartRecord(plan, added, null)), before = inCart(plan, progress);
    const next = await planAgain(buildHold({ plan, progress, base, without: sold, why: "sold", at: AT }));
    const after = inCart(next.plan, next.progress);
    for (const [listing, copies] of before) assert.ok((after.get(listing) || 0) >= copies, `${listing} stays, and counts as in the cart`);
    assert.ok(!next.plan.rows.some((row) => row.articleId === plan.rows[sold].articleId && row.decision !== "rejected"), "the sold offer is out");
    assert.equal(next.result.insufficientGroups.length, 0);
    assert.equal(next.result.selectedOffers.reduce((sum, offer) => sum + offer.requiredQuantity, 0), copiesWanted(), "every wanted copy is planned once");
    const row = next.progress.rows.find((one, index) => next.plan.rows[index].articleId === plan.rows[done].articleId);
    assert.deepEqual([row.state, row.missing], ["kept", 0], "not asked for again");
    if (wizard) assert.equal(next.progress.inCart, false);
    assert.equal(runPlanOptimization().selectedTotal, next.result.selectedTotal, "the same plan after a reload");
  });

  await test(`${source}: random progress, one offer after the other sold`, async () => {
    let ends = 0, finished = 0;
    for (let round = 0; round < 40; round += 1) {
      load();
      let { plan, base } = await planNow(stock()), previous = null, carried = null;
      const gone = new Set();
      for (let step = 0; step < 3; step += 1) {
        // The cart page is read with any part of the plan in the cart; what was there stays there.
        const known = planProgress(plan, cartRecord(plan, carried?.added, carried?.check)).rows, copies = {};
        plan.rows.forEach((row, index) => {
          const start = Math.min(known[index].cart, known[index].keep || known[index].cart), keep = known[index].keep;
          const now = start + Math.floor(random() * (Math.max(0, keep - start) + 1));
          if (now) copies[index] = now;
        });
        const progress = planProgress(plan, cartRecord(plan, null, cartWith(plan, copies)));
        const open = progress.rows.filter((one) => one.keep > one.cart && plan.rows[one.index].articleId);
        if (!open.length) break;
        // New cards usually have a second seller here, the others of a Wizard result do not.
        const fresh = open.filter((one) => one.add), from = fresh.length && random() < 0.8 ? fresh : open;
        const out = from[Math.floor(random() * from.length)].index, before = inCart(plan, progress);
        gone.add(plan.rows[out].articleId);
        const next = await planAgain(buildHold({ plan, progress, base, previous, without: out, why: "changed", at: AT }));
        const label = `${source}, round ${round}, step ${step}`;
        if (!next.plan) { // no seller is left for that card: the Plan screen says so, and nothing can be confirmed
          const names = next.result.insufficientGroups.map((group) => group.displayCardName || group.cardName);
          assert.deepEqual(names.length, 1, label);
          assert.ok(names[0].startsWith(plan.rows[out].cardName.replace(/ \(V\..*/, "")), `${label}: ${names} instead of ${plan.rows[out].cardName}`);
          ends += 1;
          break;
        }
        const after = inCart(next.plan, next.progress);
        for (const [listing, held] of before) assert.ok((after.get(listing) || 0) >= held, `${label}: ${listing} keeps ${held}, has ${after.get(listing) || 0}`);
        for (const row of next.plan.rows) if (gone.has(row.articleId) && row.decision === "add") assert.fail(`${label}: ${row.cardName} is offered again`);
        assert.equal(next.result.selectedOffers.reduce((sum, offer) => sum + offer.requiredQuantity, 0), copiesWanted(), label);
        // Adding and removing what is left leads to a finished cart; with one copy less or one card more it is not.
        const cart = boughtCart(next.result), [first, ...others] = cart;
        assert.equal(stateOfCart(next.plan, cart), "done", `${label}: the cart with everything the run bought`);
        const [one, ...rest] = first.items, fewer = one.quantity > 1 ? [{ ...one, quantity: one.quantity - 1 }, ...rest] : rest;
        assert.equal(stateOfCart(next.plan, [{ ...first, items: fewer }, ...others]), "open", `${label}: one copy short`);
        assert.equal(stateOfCart(next.plan, [...cart, { name: first.name, items: [{ ...one, articleId: "1", cardName: "Black Lotus", quantity: 1 }] }]), "open", `${label}: a card the plan does not know`);
        finished += 1;
        previous = planHold(); ({ plan, base, carried } = next);
      }
    }
    assert.ok(ends < 30, "most rounds find another seller");
    assert.ok(finished >= 40, `the finished cart was checked ${finished} times`);
  });
}

await test("buying without a card lowers the wanted copies by those that are not in the cart yet", () => {
  const offer = { sellerIndex: 1, articleId: "7" }, cartOffer = { sellerIndex: 0, itemIndex: 2, articleId: "8" };
  const base = { groups: [{ cardName: "a", offers: [offer] }, { cardName: "b", offers: [offer, cartOffer] }],
    allocations: [{ demandIndex: 0, sellerIndex: 1, quantity: 1 }, { demandIndex: 1, sellerIndex: 1, quantity: 2 }, { demandIndex: 1, sellerIndex: 0, itemIndex: 2, quantity: 1 }].map((one) => ({ itemIndex: undefined, ...one })) };
  const wanted = { a: 1, b: 3, c: 4 }, add = { decision: "add", sellerIndex: 1, articleId: "7" };
  assert.deepEqual(lessWanted({ base, row: add, copies: 3, wanted }), { a: 0, b: 1, c: 4 }, "both demands the offer served");
  assert.deepEqual(lessWanted({ base, row: add, copies: 1, wanted }), { a: 0, b: 3, c: 4 }, "a copy in the cart stays wanted");
  assert.deepEqual(lessWanted({ base, row: { decision: "selected", sellerIndex: 0, itemIndex: 2 }, copies: 1, wanted: {}, groups: [{ cardName: "b", requiredQuantity: 3 }] }), { b: 2 });
  assert.equal(lessWanted({ base, row: { ...add, articleId: "9" }, copies: 1, wanted }), null, "not of this plan: nothing changes");
  assert.deepEqual(wanted, { a: 1, b: 3, c: 4 });
});

await test("changing a plan made from a cart keeps only what was added", async () => {
  SOURCES[0][1]();
  const { plan, base } = await planNow(stock());
  const done = plan.rows.findIndex((row) => row.decision === "add"), added = { sessionId: plan.optimizationSessionId, quantities: { [plan.rows[done].articleId]: plan.rows[done].addQuantity }, updatedAt: AT };
  const hold = buildHold({ plan, progress: planProgress(plan, cartRecord(plan, added, null)), base, all: false, at: AT });
  assert.deepEqual(hold.kept.map((one) => one.articleId), [plan.rows[done].articleId]);
  assert.equal(buildHold({ plan, progress: planProgress(plan, cartRecord(plan, null, null)), base, all: false }), null, "nothing added: plan freely");
  assert.equal(carryProgress(plan, null), null);
});
setPlanHold(null);
finish("sold offers, kept copies, carried progress, random orders on the December pages");
