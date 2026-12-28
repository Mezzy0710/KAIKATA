// Commander ranks of the cards one card is compared with ("Why does it cost this much?"). One question to Scryfall for
// up to 75 names, when the card is opened and "Card pictures and facts" is on; each rank is kept for a week.
// Like everything from Scryfall it stays in this browser.
import { cardNameKey } from "./upcoming-printings.mjs";

export const GROUP_RANKS_KEY = "kaikataGroupRanksV1";
export const GROUP_RANKS_URL = "https://api.scryfall.com/cards/collection";
export const MAX_NAMES = 75; // Scryfall takes no more in one question
const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000, MAX_STORED = 600;

const plainName = (name) => String(name).replace(/\s+\(V\.\d+\)\s*$/i, "").replace(/"/g, "").trim();
const keyOf = (name) => cardNameKey(plainName(name));

/** storage: { get(key), set(key, value) }. */
export function createGroupRanks({ storage, fetchImpl = (...args) => globalThis.fetch(...args), now = Date.now }) {
  async function stored() {
    try {
      const saved = await storage.get(GROUP_RANKS_KEY), age = (one) => now() - one.savedAt;
      if (saved?.schemaVersion === 1) return Object.fromEntries(Object.entries(saved.ranks).filter(([, one]) => age(one) >= 0 && age(one) < MAX_AGE_MS));
    } catch { /* asked again */ }
    return {};
  }
  let before = Promise.resolve(); // one question after the other, or two answers would overwrite each other's ranks
  /** names: { [id]: card name }. Resolves to { [id]: rank, 0 without one }, or null when Scryfall did not answer. Never throws. */
  return function ranksOf(names) { return (before = before.then(() => ask(names))); };
  async function ask(names) {
    const ranks = await stored(), missing = [...new Set(Object.values(names).filter((name) => !ranks[keyOf(name)]).map(plainName))];
    if (missing.length > MAX_NAMES) return null;
    if (missing.length) {
      let cards;
      try {
        const response = await fetchImpl(GROUP_RANKS_URL, {
          method: "POST", headers: { Accept: "application/json", "Content-Type": "application/json" }, credentials: "omit", referrerPolicy: "no-referrer",
          body: JSON.stringify({ identifiers: missing.map((name) => ({ name })) })
        });
        if (!response?.ok) throw new Error(`HTTP ${response?.status ?? "no response"}`);
        cards = (await response.json())?.data;
        if (!Array.isArray(cards)) throw new Error("unexpected answer");
      } catch (error) { console.info("[KAIKATA] Commander ranks:", error?.message); return null; }
      const found = new Map();
      for (const card of cards) {
        const rank = Number.isInteger(card?.edhrec_rank) ? card.edhrec_rank : 0, key = cardNameKey(card?.name);
        // Cardmarket names some two-sided cards by their front.
        for (const one of [key, key.split(" / ")[0]]) if (!found.get(one)) found.set(one, rank);
      }
      for (const name of missing) ranks[keyOf(name)] = { rank: found.get(keyOf(name)) ?? 0, savedAt: now() };
      const kept = Object.entries(ranks).sort(([, a], [, b]) => b.savedAt - a.savedAt).slice(0, MAX_STORED);
      try { await storage.set(GROUP_RANKS_KEY, { schemaVersion: 1, ranks: Object.fromEntries(kept) }); } catch { /* used now, asked again next time */ }
    }
    return Object.fromEntries(Object.entries(names).map(([id, name]) => [id, ranks[keyOf(name)]?.rank || 0]));
  }
}
