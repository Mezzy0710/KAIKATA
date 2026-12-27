// How a printing was sold: in boosters, in a deck, or only in a special product, from the public file sold.json. Pure.
//
//   { version: 1, source, link, products: [[name, day, count, of]], sets: { fic: "2025-06-13" },
//     groups: [[kind, products, set, rarity, look, foil, only, ids]] }
//
// Made from MTGJSON by the price archive (docs/public-price-files.md there). A group holds printings of one finish that
// were sold the same way, so their prices can be compared. count, of: a bundle holds this many of so many cards.
// only: the card was never in a booster, in any printing. ids: Cardmarket product IDs, each as the difference to the one before.
import { PriceFileError } from "./price-files.mjs";

const KINDS = new Set(["booster", "collector", "deck", "secretlair", "bundle", "box", "kit", "promo"]);
const MAX_PRODUCTS = 20000, MAX_GROUPS = 60000;
const MIN_PEERS = 5; // fewer cards say nothing about what is typical

const isDay = (value) => typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value));
const count = (value) => Number.isInteger(value) && value > 0;
const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const inBoosters = (kind) => kind === "booster" || kind === "collector";

/** The checked content of sold.json. A kind this KAIKATA does not know is left out: its cards count as "not known". */
export function readSold(bytes) {
  let file;
  try { file = JSON.parse(new TextDecoder().decode(bytes)); } catch { throw new PriceFileError("damaged", "The list of how cards were sold is not JSON"); }
  if (file?.version !== 1) throw new PriceFileError("version", `How cards were sold, version ${file?.version}`);
  const damaged = () => new PriceFileError("damaged", "The list of how cards were sold has another format");
  const { products, sets, groups } = file;
  if (!Array.isArray(products) || products.length > MAX_PRODUCTS || !isObject(sets) || !Array.isArray(groups) || groups.length > MAX_GROUPS) throw damaged();
  if (!products.every((one) => Array.isArray(one) && typeof one[0] === "string" && isDay(one[1]) && (one.length < 3 || (count(one[2]) && count(one[3]))))) throw damaged();
  if (!Object.values(sets).every(isDay)) throw damaged();
  const kept = [];
  for (const group of groups) {
    if (!Array.isArray(group)) throw damaged();
    const [kind, sold, set, rarity, look, foil, only, ids] = group;
    if (!Array.isArray(sold) || !sold.every((i) => products[i]) || !Object.hasOwn(sets, set) || typeof rarity !== "string" || typeof look !== "string" || !Array.isArray(ids) || !ids.length || !ids.every(count)) throw damaged();
    if (KINDS.has(kind)) kept.push([kind, sold, set, rarity, look, foil ? 1 : 0, only ? 1 : 0, ids]);
  }
  return { products, sets, groups: kept };
}

function idsOf(group) {
  let at = 0;
  return group[7].map((step) => (at += step));
}

// The cards one can be compared with: the same boosters and rarity, or the same product. A Secret Lair holds only a few
// cards, so there it is every card that was never in boosters and only came in products of that kind.
function peersOf(sold, group) {
  const [kind, products, , , , foil, only] = group;
  if (inBoosters(kind)) return { scope: "boosters", ids: idsOf(group) };
  const all = (test) => [...new Set(sold.groups.filter((one) => one[5] === foil && !inBoosters(one[0]) && test(one)).flatMap(idsOf))];
  const same = all((one) => one[1].some((i) => products.includes(i)) && (!only || one[6] === 1));
  if (same.length >= MIN_PEERS || !only) return { scope: "product", ids: same };
  // `inKind`: both finishes, to see whether every printing of such a card was sold this way (why-price.mjs).
  const inKind = sold.groups.filter((one) => one[0] === kind && one[6] === 1).flatMap(idsOf);
  return { scope: "kind", ids: all((one) => one[0] === kind && one[6] === 1), inKind: new Set(inKind) };
}

/**
 * { [id]: { nonfoil, foil } } for these product IDs, each null when it is not known:
 * { kind, products: [{ name, day, pick }], day, rarity, special, only, peers: { scope, ids, inKind? } }.
 */
export function soldAbout(sold, productIds) {
  const wanted = new Set(productIds.map(Number)), found = {};
  if (!sold) return found;
  for (const id of wanted) found[id] = { nonfoil: null, foil: null };
  for (const group of sold.groups) {
    let peers = null;
    for (const id of idsOf(group)) {
      if (!wanted.has(id)) continue;
      const [kind, products, set, rarity, look, foil, only] = group;
      peers ||= peersOf(sold, group);
      found[id][foil ? "foil" : "nonfoil"] = {
        kind, products: products.map((i) => ({ name: sold.products[i][0], day: sold.products[i][1], pick: sold.products[i][2] === 1 ? sold.products[i][3] : 0 })),
        day: sold.sets[set], rarity, special: look !== "", only: only === 1, peers: { ...peers, ids: peers.ids.length >= MIN_PEERS ? peers.ids : [] }
      };
    }
  }
  return found;
}
