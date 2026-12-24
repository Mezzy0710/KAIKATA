import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { buildShippingIndex } from "../src/parser.mjs";
import { __testing } from "../src/app.mjs";

// Demand model (roadmap step 5): when versions of a card merge or split, and a demand filled by several offers.
const shippingData = JSON.parse(await readFile(new URL("../shipping_data.json", import.meta.url), "utf8"));
__testing.state.shippingData = shippingData;
__testing.state.variantPreferences = {};
const shippingRecords = buildShippingIndex(shippingData);
const EPSILON = 0.005;

function seller(sellerName, items, sellerCountry = "Germany") {
  return {
    sellerName,
    sellerCountry,
    countrySource: "manual",
    shippingMethod: "Standardbrief",
    trackingStatus: "untracked",
    shippingValue: 0,
    trusteeValue: 0,
    articleValue: items.reduce((sum, item) => sum + item.price * (item.quantity || 1), 0),
    total: null,
    items: items.map((item, index) => ({
      id: `${sellerName}-${index}`,
      cardName: item.cardName,
      setName: item.setName || "",
      collectorNumber: item.collectorNumber || "",
      condition: "Near Mint",
      quantity: item.quantity || 1,
      price: item.price,
      productId: item.productId || "",
      rawLine: `${item.quantity || 1}x ${item.cardName} ${item.price}`
    }))
  };
}

function run(sellers, desired = {}) {
  const groups = __testing.buildOfferGroups(sellers);
  __testing.state.desiredQuantityByCard = Object.fromEntries(groups.map((group) => [group.cardName, desired[group.cardName] ?? 1]));
  return { groups, result: __testing.optimizeCart(sellers, groups) };
}

const copiesOf = (result, cardName) => result.selectedOffers.filter((offer) => offer.comparableCardName === cardName).reduce((sum, offer) => sum + offer.requiredQuantity, 0);

// --- 1. Keys: when versions merge, when they split.
{
  // Different sellers list "Sol Ring" and "Sol Ring (V.1)": alternatives of one card -> one demand.
  const merged = __testing.buildOfferGroups([
    seller("A", [{ cardName: "Sol Ring", price: 1 }]),
    seller("B", [{ cardName: "Sol Ring (V.1)", price: 1.2 }])
  ]);
  assert.deepEqual(merged.map((group) => group.cardName), ["Sol Ring"]);
  assert.equal(merged[0].offers.length, 2);

  // One seller holds two versions: separate products -> one demand per version, suffix kept.
  const split = __testing.buildOfferGroups([
    seller("A", [{ cardName: "Swamp (V.1)", price: 0.1, quantity: 7 }, { cardName: "Swamp (V.2)", price: 0.1, quantity: 7 }]),
    seller("B", [{ cardName: "Swamp (V.1)", price: 0.2, quantity: 7 }, { cardName: "Sol Ring", price: 1 }])
  ]);
  assert.deepEqual(split.map((group) => group.cardName), ["Sol Ring", "Swamp (V.1)", "Swamp (V.2)"]);
  assert.equal(split.find((group) => group.cardName === "Swamp (V.1)").offers.length, 2, "V.1 from both sellers competes");
  assert.equal(split.find((group) => group.cardName === "Swamp (V.2)").offers.length, 1);

  // An embedded set name is never a version: still merged.
  const sets = __testing.buildOfferGroups([
    seller("A", [{ cardName: "Island (Foundations)", price: 0.1 }, { cardName: "Island (Dominaria)", price: 0.1 }])
  ]);
  assert.deepEqual(sets.map((group) => group.cardName), ["Island"]);

  // productId is carried on the offers.
  const withId = __testing.buildOfferGroups([seller("A", [{ cardName: "Sol Ring", price: 1, productId: "12345" }])]);
  assert.equal(withId[0].offers[0].productId, "12345");
}

// --- 2. One demand filled by several offers.
{
  const sellers = [
    seller("A", [{ cardName: "Mountain", price: 0.1, quantity: 3 }, { cardName: "Filler A", price: 0.2 }]),
    seller("B", [{ cardName: "Mountain", price: 0.12, quantity: 3 }, { cardName: "Filler B", price: 0.2 }]),
    seller("C", [{ cardName: "Mountain", price: 5, quantity: 2 }])
  ];
  const { result } = run(sellers, { Mountain: 5 });
  assert.equal(copiesOf(result, "Mountain"), 5, "5 Mountains planned although no listing holds more than 3 of the cheap ones");
  assert.equal(result.insufficientGroups.length, 0);
  for (const offer of result.selectedOffers) {
    assert.ok(offer.requiredQuantity <= offer.quantity, `${offer.sellerName}: no more than listed`);
  }
  assert.equal(new Set(result.selectedOffers.map((offer) => `${offer.sellerIndex}:${offer.itemIndex}`)).size, result.selectedOffers.length, "one entry per listing");
  assert.ok(!result.selectedOffers.some((offer) => offer.sellerName === "C"), "the 5 EUR listing is not needed");

  // Together still not enough -> insufficient, best partial offers, honest warning.
  const short = run(sellers, { Mountain: 9 });
  assert.equal(short.result.insufficientGroups.length, 1);
  assert.ok(short.result.warnings.some((w) => w.includes("Mountain") && w.includes("8 of 9 requested copies allocated") && w.includes("1 missing")));

  // One listing is enough, and splitting would not pay: one row.
  const single = run([seller("A", [{ cardName: "Plains", price: 0.1, quantity: 4 }]), seller("B", [{ cardName: "Plains", price: 0.3, quantity: 9 }])], { Plains: 4 });
  assert.equal(single.result.selectedOffers.length, 1);
  assert.equal(single.result.selectedOffers[0].requiredQuantity, 4);

  // One listing is enough, but both parcels are needed anyway: the copies go where they are cheapest.
  const kept = [{ cardName: "Alpha", price: 3 }], other = [{ cardName: "Beta", price: 3 }];
  const split = run([
    seller("A", [...kept, { cardName: "Plains", price: 0.1, quantity: 2 }]),
    seller("B", [...other, { cardName: "Plains", price: 1, quantity: 4 }])
  ], { Plains: 4 });
  assert.deepEqual(split.result.selectedOffers.filter((offer) => offer.cardName === "Plains").map((offer) => [offer.sellerName, offer.requiredQuantity]).sort(), [["A", 2], ["B", 2]]);
  assert.equal(copiesOf(split.result, "Plains"), 4);
  // At the same price nothing is gained by splitting: one listing holds them all.
  const same = run([
    seller("A", [...kept, { cardName: "Plains", price: 1, quantity: 2 }]),
    seller("B", [...other, { cardName: "Plains", price: 1, quantity: 4 }])
  ], { Plains: 3 });
  assert.deepEqual(same.result.selectedOffers.filter((offer) => offer.cardName === "Plains").map((offer) => [offer.sellerName, offer.requiredQuantity]), [["B", 3]]);
}

// --- 3. Fuzz vs brute force: every way to spread the copies, also of demands one listing could fill.
function mulberry32(seed) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const random = mulberry32(20261218);
const randomInt = (min, max) => min + Math.floor(random() * (max - min + 1));

// Every way to split `quantity` over listings with capacities.
function allocations(listings, quantity) {
  const out = [];
  const walk = (index, left, taken) => {
    if (index === listings.length) {
      if (left === 0) out.push(taken);
      return;
    }
    for (let count = 0; count <= Math.min(left, listings[index].quantity); count += 1) {
      walk(index + 1, left - count, count ? [...taken, { offer: listings[index], count }] : taken);
    }
  };
  walk(0, quantity, []);
  return out;
}

function bruteForce(sellers, groups, desired) {
  let best = Infinity;
  const entries = [];
  const walk = (groupIndex) => {
    if (groupIndex === groups.length) {
      const trial = __testing.scoreSelection(entries, sellers, shippingRecords);
      best = Math.min(best, trial.total);
      return;
    }
    const group = groups[groupIndex];
    const wanted = desired[group.cardName];
    for (const allocation of allocations(group.offers, wanted)) {
      const mark = entries.length;
      allocation.forEach(({ offer, count }) => entries.push({ ...offer, requiredQuantity: count }));
      walk(groupIndex + 1);
      entries.length = mark;
    }
  };
  walk(0);
  return best;
}

let generated = 0;
let hits = 0;
let needMulti = 0;
const misses = [];
while (generated < 150) {
  const sellerCount = randomInt(2, 3);
  const cardCount = randomInt(2, 3);
  const offersBySeller = Array.from({ length: sellerCount }, () => []);
  const desired = {};
  for (let card = 0; card < cardCount; card += 1) {
    const name = `Card ${card + 1}`;
    desired[name] = randomInt(1, 4);
    for (let s = 0; s < sellerCount; s += 1) {
      if (random() < 0.75) {
        offersBySeller[s].push({ cardName: name, price: randomInt(5, 300) / 100, quantity: randomInt(1, 3) });
      }
    }
  }
  const sellers = offersBySeller.map((items, index) => seller(`S${index + 1}`, items));
  const groups = __testing.buildOfferGroups(sellers);
  if (groups.length < cardCount) continue;
  // Keep only instances every demand can fill, with several copies of a card at two sellers or more.
  const capacity = (group) => group.offers.reduce((sum, offer) => sum + offer.quantity, 0);
  if (groups.some((group) => capacity(group) < desired[group.cardName])) continue;
  const multi = groups.some((group) => desired[group.cardName] > 1 && group.offers.length > 1);
  if (!multi) continue;
  generated += 1;
  needMulti += 1;

  const optimum = bruteForce(sellers, groups, desired);
  const { result } = run(sellers, desired);
  groups.forEach((group) => assert.equal(copiesOf(result, group.cardName), desired[group.cardName], `Cart #${generated}: ${group.cardName} fully planned`));
  result.selectedOffers.forEach((offer) => assert.ok(offer.requiredQuantity <= offer.quantity, `Cart #${generated}: listing capacity`));
  assert.ok(result.selectedTotal >= optimum - EPSILON, `Cart #${generated}: search ${result.selectedTotal} below the optimum ${optimum}`);
  if (Math.abs(result.selectedTotal - optimum) < EPSILON) {
    hits += 1;
  } else if (misses.length < 3) {
    misses.push({ cart: generated, optimum: optimum.toFixed(2), got: result.selectedTotal.toFixed(2) });
  }
}
const hitRate = hits / generated;
console.log(`Multi-offer fuzz hit rate vs brute force: ${(hitRate * 100).toFixed(1)}% (${hits}/${generated})`);
if (misses.length) console.log("Sample misses:", JSON.stringify(misses));
assert.ok(hitRate >= 0.9, `Multi-offer fuzz hit rate ${hitRate} should stay >= 90%.`);

// --- 4. Performance: 35 cards / ~150 offers / 6 sellers, some demands need several offers.
{
  const perfRandom = mulberry32(35150);
  const pick = (min, max) => min + Math.floor(perfRandom() * (max - min + 1));
  const sellerItems = Array.from({ length: 6 }, () => []);
  const desired = {};
  let offers = 0;
  for (let card = 0; card < 35; card += 1) {
    const name = `Perf Card ${card + 1}`;
    desired[name] = card % 5 === 0 ? 3 : 1;
    const holders = new Set();
    while (holders.size < 4) holders.add(pick(0, 5));
    for (const s of holders) {
      sellerItems[s].push({ cardName: name, price: pick(5, 400) / 100, quantity: card % 5 === 0 ? pick(1, 2) : pick(1, 3) });
      offers += 1;
    }
  }
  const sellers = sellerItems.map((items, index) => seller(`P${index + 1}`, items));
  const started = performance.now();
  const { result } = run(sellers, desired);
  const elapsed = performance.now() - started;
  console.log(`Perf: 35 cards / ${offers} offers / 6 sellers in ${Math.round(elapsed)} ms (${result.selectedOffers.length} entries)`);
  assert.ok(elapsed < 1500, `Optimization took ${elapsed} ms`);
  assert.equal(result.insufficientGroups.length, 0);
}

console.log("✅ demand-model passed");
