/**
 * Scryfall module tests: exercises the real src/scryfall.mjs with a mocked
 * global fetch, so no network is needed and the module's own logic is covered
 * (URL, EUR/USD fallback, error mapping, caching, bulk lookup).
 */
import {
  getReferencePrice,
  enrichCardsWithReferencePrices,
  clearCache,
  getCacheStats,
} from "../src/scryfall.mjs";

const CARDS = {
  "lightning bolt": { name: "Lightning Bolt", prices: { eur: "1.50", usd: "2.00" } },
  "dark confidant": { name: "Dark Confidant", prices: { eur: null, usd: "45.00" } },
  "counterspell": { name: "Counterspell", prices: { eur: "0.80" } },
  "no price card": { name: "No Price Card", prices: { eur: null, usd: null } },
};

const calls = [];
let mode = "ok";

globalThis.fetch = async (url) => {
  calls.push(String(url));
  if (mode === "throw") throw new TypeError("network down");
  if (mode === "429") return { ok: false, status: 429, json: async () => ({}) };
  if (mode === "500") return { ok: false, status: 500, json: async () => ({}) };
  const name = new URL(url).searchParams.get("fuzzy").trim().toLowerCase().replace(/\s+/g, " ");
  const card = CARDS[name];
  if (!card) return { ok: false, status: 404, json: async () => ({ object: "error" }) };
  return { ok: true, status: 200, json: async () => card };
};

let failures = 0;
function check(label, condition, detail = "") {
  if (condition) {
    console.log(`✓ ${label}`);
  } else {
    failures += 1;
    console.error(`✗ ${label}${detail ? `: ${detail}` : ""}`);
  }
}

function reset(nextMode = "ok") {
  clearCache();
  calls.length = 0;
  mode = nextMode;
}

// 1. EUR price, URL shape
reset();
const bolt = await getReferencePrice("Lightning Bolt");
check("EUR price is used when present", bolt.price === 1.5 && bolt.currency === "EUR" && bolt.error === false, JSON.stringify(bolt));
check("fuzzy URL is called once", calls.length === 1 && calls[0].startsWith("https://api.scryfall.com/cards/named?fuzzy=Lightning%20Bolt"), calls[0]);

// 2. USD fallback
const bob = await getReferencePrice("Dark Confidant");
check("USD fallback when EUR is missing", bob.price === 45 && bob.currency === "USD", JSON.stringify(bob));

// 3. Cache: same name with different case/spacing does not refetch
const before = calls.length;
const boltAgain = await getReferencePrice("  lightning   BOLT ");
check("normalized cache hit skips fetch", calls.length === before && boltAgain.price === 1.5);
check("cache stats count entries", getCacheStats().size === 2, JSON.stringify(getCacheStats()));

// 4. Error mapping
reset();
check("404 → not_found", (await getReferencePrice("Totally Fake Card")).reason === "not_found");
check("no prices → no_price_available", (await getReferencePrice("No Price Card")).reason === "no_price_available");
reset("429");
check("429 → rate_limited", (await getReferencePrice("Counterspell")).reason === "rate_limited");
reset("500");
check("500 → api_error", (await getReferencePrice("Counterspell")).reason === "api_error");
reset("throw");
check("thrown fetch → network_error", (await getReferencePrice("Counterspell")).reason === "network_error");

// 5. Invalid input never fetches
reset();
for (const input of [null, undefined, "", "   ", 42]) {
  const result = await getReferencePrice(input);
  check(`invalid input ${JSON.stringify(input)} → invalid_input`, result.error === true && result.reason === "invalid_input", JSON.stringify(result));
}
check("invalid input makes no request", calls.length === 0, `${calls.length} calls`);

// 6. Bulk lookup dedupes names
reset();
const bulk = await enrichCardsWithReferencePrices(["Lightning Bolt", "Counterspell", "Lightning Bolt", "Unknown Card"]);
check("bulk returns one entry per unique name", bulk.size === 3, `size ${bulk.size}`);
check("bulk fetches each unique name once", calls.length === 3, `${calls.length} calls`);
check("bulk keys are normalized names", bulk.get("counterspell")?.price === 0.8);
check("bulk keeps errors per card", bulk.get("unknown card")?.reason === "not_found");
check("bulk of empty input is empty", (await enrichCardsWithReferencePrices([])).size === 0);

if (failures > 0) {
  console.error(`\n❌ ${failures} Scryfall check(s) failed`);
  process.exit(1);
}
console.log("\n✅ All Scryfall tests passed (real module, mocked fetch)");
