// The search for fewer shipments after the panel was closed and reopened (src/plan-choices.mjs).
// A file of its own: two searches over this market take most of the time a test file may run.
import assert from "node:assert/strict";
import { capture, cartResult, itemsOf, round, state, stockRow, suite } from "./helpers/december.mjs";
import { articlesOf, panel, total } from "./helpers/plan-choices.mjs";

const { test, finish } = suite("panel-plan-reload");

// Invented stock: the cart's sellers and four new ones offer a random part of the wanted cards.
function market(seed) {
  let s = seed >>> 0, id = 500000 + seed * 1000;
  const random = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
  const items = itemsOf(state.parsed), countries = ["Germany", "France", "Italy", "Spain"];
  return [...state.parsed.sellers.map((seller) => seller.sellerName), "Fresh0", "Fresh1", "Fresh2", "Fresh3"].map((name, at) => {
    const own = state.parsed.sellers.find((seller) => seller.sellerName === name), offers = [];
    for (const entry of items) {
      if (random() < 0.45) continue;
      const mine = own && entry.seller === own;
      offers.push(stockRow(entry, { sellerName: name, idArticle: mine && random() < 0.7 ? String(entry.item.articleId) : String(id++),
        price: mine ? entry.item.price : round(Math.max(0.05, entry.item.price * (0.65 + random() * 0.7))), available: 1 + Math.floor(random() * 4) }));
    }
    return capture(name, offers, { sellerCountry: own?.sellerCountry || countries[at % countries.length] });
  });
}
await test("after a reload, Undo all returns to the plan found for the chosen shipments, not a dearer one", async () => {
  cartResult();
  state.candidateSellers = market(11);
  const stock = state.candidateSellers, one = panel();
  one.open = false; // no figures beside the other offers: they take most of the time and change nothing here
  one.drain();
  await one.done(one.choices.choose(6));
  const level = { total: total(), articles: articlesOf(state.optimizationResult) };
  for (const id of ["2|1:cand:511013", "2|3:cand:511025"]) await one.done(one.choices.swap(id));
  assert.equal(one.choices.saved().swaps.length, 1, "both swaps are of the same card");
  assert.ok(total() > level.total, "the swaps cost something");
  const saved = JSON.parse(JSON.stringify(one.choices.saved()));

  cartResult();
  state.candidateSellers = stock;
  const two = panel({ saved });
  two.open = false;
  two.drain();
  await two.done(two.choices.undoAll());
  assert.deepEqual({ total: total(), articles: articlesOf(state.optimizationResult) }, level);
});

finish("Undo all after a reload");
