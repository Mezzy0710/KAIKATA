// A chosen plan (fewer shipments, swapped cards) on its way through Apply: confirmed as shown, and after
// "Plan without this offer" the choices for the cards still open count on (plan-hold.mjs with plan-choices.mjs).
import assert from "node:assert/strict";
import { SOURCES, plain, round, state, suite } from "./helpers/december.mjs";
import { copies, panel, ready, stocked, total } from "./helpers/plan-choices.mjs";
import { currentPlanChoices, lastInputs, planChoicesInput, planHold, setPlanHold } from "../src/candidates-flow.mjs?v=20261228b1";
import { buildConfirmedPlan } from "../src/confirmed-plan.mjs?v=20261228b1";
import { offerId } from "../src/panel-plan-choices.mjs?v=20261228b1";
import { buildHold, carryProgress, planBase } from "../src/plan-hold.mjs?v=20261228b1";
import { cartRecord, planProgress } from "../src/plan-progress.mjs?v=20261228b1";

const { test, finish } = suite("plan-hold-choices");
const RUNS = Number(process.env.CHOICE_RUNS) || 14;
const AT = "2026-12-24T12:00:00.000Z";
let seed = 11;
const random = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
const any = (list) => list[Math.floor(random() * list.length)];
const wanted = () => Object.values(state.desiredQuantityByCard).reduce((sum, count) => sum + count, 0);
const planned = (offers) => offers.map((offer) => `${offer.sellerIndex}|${offer.articleId || offer.itemIndex}|${offer.requiredQuantity}`).sort();

// "Use this plan": what is stored must be what was on screen.
async function use(label) {
  const result = state.optimizationResult, plan = plain(await buildConfirmedPlan(state.parsed, result));
  const carried = plain(carryProgress(plan, planHold())), base = plain(planBase(plan.optimizationSessionId, result, lastInputs()));
  assert.equal(round(plan.totals.selectedTotal), total(), `${label}: the confirmed total`);
  const rows = new Map();
  for (const row of plan.rows) if (row.selectedQuantity || row.addQuantity) {
    const key = `${row.sellerIndex}|${row.articleId || row.itemIndex}`;
    rows.set(key, (rows.get(key) || 0) + (row.decision === "add" ? row.addQuantity : row.selectedQuantity));
  }
  const shown = new Map();
  for (const entry of planned(result.selectedOffers)) { const at = entry.lastIndexOf("|"), key = entry.slice(0, at); shown.set(key, (shown.get(key) || 0) + Number(entry.slice(at + 1))); }
  assert.deepEqual([...rows].sort(), [...shown].sort(), `${label}: the confirmed offers and copies`);
  assert.equal(copies(result), wanted(), `${label}: every wanted copy`);
  // Every planned copy can be found again later, also one from an offer the optimizer never compared.
  for (const { demandIndex, sellerIndex, itemIndex } of base.allocations) {
    assert.ok(base.groups[demandIndex].offers.some((offer) => offer.sellerIndex === sellerIndex && offer.itemIndex === itemIndex), `${label}: ${base.groups[demandIndex].cardName} is remembered`);
  }
  return { plan, base, carried };
}
const readCart = (plan, copiesByRow) => planProgress(plan, cartRecord(plan, null, { schemaVersion: 1, sessionId: plan.optimizationSessionId, status: "ok", message: "", loadedAt: AT, updatedAt: AT,
  rows: Object.entries(copiesByRow).map(([row, quantity]) => ({ row: Number(row), quantity })) }));
const cheapSwap = (view, not = []) => ready(view).filter(({ demand, chosen }) => !not.includes(demand) && !chosen).sort((a, b) => a.figure.extra - b.figure.extra)[0];

for (const [name, load] of SOURCES) {
  await test(`${name}: a sold card leaves the other choices, and what is in the cart, alone`, async () => {
    setPlanHold(null);
    stocked(load);
    const one = panel();
    const first = cheapSwap(one.settle());
    await one.done(one.choices.swap(first.id));
    const second = cheapSwap(one.settle(), [first.demand]);
    await one.done(one.choices.swap(second.id));
    const bought = await use(name), rowOf = (offer) => bought.plan.rows.findIndex((row) => offer.source === "candidate" ? row.decision === "add" && row.articleId === String(offer.articleId) : row.sellerIndex === offer.sellerIndex && row.itemIndex === offer.itemIndex);
    // The first chosen card is in the cart, the second is open, and a third one was sold.
    const inCart = rowOf(first.offer), open = rowOf(second.offer);
    assert.ok(inCart >= 0 && open >= 0);
    const holders = new Map(one.settle().offers.map(({ demand }) => [demand, true]));
    const sold = bought.plan.rows.findIndex((row, index) => index !== inCart && index !== open && row.selectedQuantity && row.cardName !== first.offer.cardName && row.cardName !== second.offer.cardName && [...holders.keys()].some((demand) => demand === row.cardName || demand.startsWith(`${row.cardName} [`)));
    assert.ok(sold >= 0);
    const progress = readCart(bought.plan, { [inCart]: first.wanted });
    setPlanHold(plain(buildHold({ plan: bought.plan, progress, base: bought.base, without: sold, at: AT })));
    one.toasts.length = 0;
    one.rerun();
    const view = one.settle();
    assert.equal(view.waiting, false);
    assert.deepEqual(one.toasts, [], "nothing is said about a choice that is in the cart already");
    assert.deepEqual(one.choices.saved().swaps.map(({ card }) => card), [second.demand], "the open choice stays");
    const offers = state.optimizationResult.selectedOffers;
    assert.ok(offers.some((offer) => offerId(offer) === offerId(second.offer)), "and is in the new plan");
    assert.ok(offers.some((offer) => offerId(offer) === offerId(first.offer) && offer.requiredQuantity >= first.wanted), "like the card in the cart");
    assert.ok(!offers.some((offer) => String(offer.articleId) === String(bought.plan.rows[sold].articleId)), "the sold offer is not");
    assert.ok(!view.offers.some(({ demand }) => demand === first.demand || /in your cart/.test(demand)), "a card in the cart is not offered for a swap");
    const next = await use(`${name}, again`), now = planProgress(next.plan, cartRecord(next.plan, next.carried.added, next.carried.check));
    assert.equal(now.rows.find((_, index) => String(next.plan.rows[index].articleId) === String(first.offer.articleId) && next.plan.rows[index].sellerIndex === first.offer.sellerIndex).missing, 0, "not asked for again");
    // A reload finds the same plan at once.
    const before = { total: total(), offers: planned(offers) }, saved = one.choices.saved();
    panel({ saved });
    assert.deepEqual({ total: total(), offers: planned(state.optimizationResult.selectedOffers) }, before);
  });
}

await test("random choices, progress and sold offers: confirmed as shown, nothing in the cart is lost", async () => {
  let choices = 0, again = 0;
  for (let run = 0; run < RUNS; run += 1) {
    setPlanHold(null);
    stocked(SOURCES[run % SOURCES.length][1]);
    const one = panel();
    let previous = null;
    for (let step = 0; step < 3; step += 1) {
      const label = `run ${run}, step ${step}`;
      let view = one.settle();
      if (view.rows.length > 1 && random() < 0.6) { const row = any(view.rows.slice(1)); await one.done(one.choices.choose(row.parcels)); assert.ok(state.optimizationResult.usedSellers.length <= row.parcels, label); choices += 1; view = one.settle(); }
      if (random() < 0.8 && ready(view).length) { await one.done(one.choices.swap(any(ready(view)).id)); choices += 1; }
      const { plan, base, carried } = await use(label);
      const known = planProgress(plan, cartRecord(plan, carried?.added, carried?.check)).rows, cart = {};
      plan.rows.forEach((_, index) => { const { cart: has, keep } = known[index], start = Math.min(has, keep); const now = start + Math.floor(random() * (Math.max(0, keep - start) + 1)); if (now) cart[index] = now; });
      const progress = readCart(plan, cart), open = progress.rows.filter((row) => row.keep > row.cart);
      if (!open.length) break;
      const out = any(open).index;
      previous = plain(buildHold({ plan, progress, base, previous, without: out, at: AT }));
      const level = one.choices.saved()?.parcels ?? null;
      setPlanHold(previous);
      one.rerun(); view = one.settle();
      assert.equal(view.waiting, false, label);
      const offers = state.optimizationResult.selectedOffers;
      for (const kept of previous?.kept || []) {
        const copiesOf = (list, read) => list.filter((entry) => entry.sellerIndex === kept.sellerIndex && entry.itemIndex === kept.offer.itemIndex).reduce((sum, entry) => sum + read(entry), 0);
        assert.ok(offers.filter((offer) => offerId(offer) === offerId({ ...kept, itemIndex: kept.offer.itemIndex })).reduce((sum, offer) => sum + offer.requiredQuantity, 0) >= kept.quantity, `${label}: ${kept.demand} stays (${copiesOf(offers, (offer) => offer.requiredQuantity)})`);
      }
      if (state.optimizationResult.partialPlan) break; // nobody else sells it
      for (const { card, seller, article } of one.choices.saved()?.swaps || []) assert.ok(offers.some((offer) => offerId(offer) === `${seller}|${article}`), `${label}: the choice for ${card} counts on`);
      if (level && view.rows.some(({ parcels }) => parcels <= level)) assert.ok(state.optimizationResult.usedSellers.length <= level || one.choices.saved().swaps.length, `${label}: still at most ${level} shipments`);
      again += 1;
    }
  }
  assert.ok(choices > 10 && again > 6, `${choices} choices, ${again} new plans`);
});

await test("the worker gets the same demands as the panel", () => {
  assert.ok(planHold());
  const input = planChoicesInput(), choices = currentPlanChoices();
  assert.ok(input.offerGroups.length > input.heldFrom);
  assert.equal(input.every.length, input.offerGroups.length);
  assert.deepEqual(input.offerGroups.map((group) => group.cardName), input.every.map((group) => group.cardName));
  assert.deepEqual(choices.settled, input.settled);
  assert.doesNotThrow(() => structuredClone(input));
});
setPlanHold(null);
finish("fewer shipments and swaps, confirmed, partly in the cart, one offer sold");
