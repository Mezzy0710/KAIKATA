// Random seller stock on the December cart and Wizard result: rules that hold for every plan.
import assert from "node:assert/strict";
import { applyWantsCapture } from "../src/candidates-flow.mjs?v=20261225z7";
import { capture, copiesOf, itemsOf, listData, plain, round, SOURCES, state, stockRow, suite, withStock } from "./helpers/december.mjs";

const { test, finish } = suite("stock-property");
function random(seed) { return () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; }; }
const CODES = ["Mint", "Near Mint", "Excellent", "Good", "Poor"];
await test("random stock: never more copies than there are, only read prices, only allowed offers, same wanted copies", () => {
  const next = random(20261223), pick = list => list[Math.floor(next() * list.length)];
  for (let round_ = 0; round_ < 60; round_ += 1) {
    const [source, prepare] = pick(SOURCES);
    prepare();
    const listed = next() < 0.5;
    if (listed) applyWantsCapture({ data: listData });
    const wizardRules = source === "Wizard result" && !listed;
    const all = itemsOf(state.parsed), wanted = plain(state.desiredQuantityByCard);
    const read_ = new Map(all.map(({ seller, item }) => [`${seller.sellerName}|${item.articleId}`, { quantity: item.quantity, prices: [item.price], name: item.cardName }]));
    let id = 8000;
    // With something in the user's cart, copies a Wizard result chose can be missing from the page.
    const cartEmpty = round_ % 2 === 0, stillThere = source === "Wizard result" && !cartEmpty;
    const captures = ["Seller08", "Seller06", "Seller09", "FreshSeller"].filter(() => next() < 0.7).map(name => {
      const own = all.filter(({ seller }) => seller.sellerName === name).filter(() => next() < 0.7).map(entry => stockRow(entry, { price: round(entry.item.price * (0.8 + next() * 0.4)), available: 1 + Math.floor(next() * 10) }));
      const others = Array.from({ length: Math.floor(next() * 12) }, () => stockRow(pick(all), {
        idArticle: String(id++), price: next() < 0.15 ? null : round(next() * 6), available: 1 + Math.floor(next() * 8), language: pick(["English", "English", "German"]),
        condition: pick(CODES), ...(next() < 0.1 ? { stockUnknown: true } : {})
      }));
      const offers = [...own, ...others];
      for (const offer of offers) if (offer.price !== null && !offer.stockUnknown) {
        const key = `${name}|${offer.idArticle}`, known = read_.get(key);
        read_.set(key, { quantity: Math.max(offer.available, stillThere ? known?.quantity || 0 : 0), prices: [...(known?.prices || []), offer.price], name: offer.cardName, offer });
      }
      return capture(name, offers, { cartEmpty });
    });
    const { result } = withStock(captures);
    assert.deepEqual(state.desiredQuantityByCard, wanted);
    const counts = new Map();
    for (const offer of result.selectedOffers) {
      const key = `${offer.sellerName}|${offer.articleId}`, known = read_.get(key);
      assert.ok(known, `round ${round_}: ${key} was never read`);
      counts.set(key, (counts.get(key) || 0) + offer.requiredQuantity);
      assert.ok(known.prices.includes(offer.unitPrice), `round ${round_}: ${key} costs ${offer.unitPrice}`);
      if (offer.source !== "candidate") continue;
      if (wizardRules || (listed && !known.offer.cardName.startsWith("Swamp"))) assert.equal(known.offer.language, "English");
      if (wizardRules || listed) assert.ok(!["Good", "Poor"].includes(known.offer.condition), `round ${round_}: ${known.offer.condition}`);
    }
    for (const [key, count] of counts) assert.ok(count <= read_.get(key).quantity, `round ${round_}: ${count} of ${read_.get(key).quantity} ${key}`);
    const total = Object.values(wanted).reduce((sum, count) => sum + count, 0);
    assert.equal(copiesOf(result.selectedOffers) + result.insufficientGroups.reduce((sum, group) => sum + group.missingQuantity, 0), total, `round ${round_}`);
  }
});

finish("60 random captures: capacity, read prices, allowed offers, wanted copies");
