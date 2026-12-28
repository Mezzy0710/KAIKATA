// What Scryfall knows about one card: how much Commander decks play it, in which sets it was printed, whether
// it is on the Reserved List or in Standard, and the versions that are announced. One question per card, asked
// when its price is opened (switch "Card pictures and facts") or on a press; the answer is kept for a week.
// Scryfall's data stays in this browser: its rules do not allow passing it on, so it is not in the price files.
import { UPCOMING_URL, cardNameKey, compactUpcoming, isPlayingCard } from "./upcoming-printings.mjs";
import { roleOf } from "./card-roles.mjs";

export const CARD_FACTS_KEY = "kaikataCardFactsV1";
export const CARD_FACTS_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_CARDS = 60, MAX_PAGES = 3, PAUSE_MS = 600; // Scryfall allows two searches a second
// Every set has them, and hundreds of printings say nothing about one.
const BASIC_LAND = /^(Snow-Covered )?(Plains|Island|Swamp|Mountain|Forest)$|^Wastes$/i;

export const hasCardFacts = (name) => !BASIC_LAND.test(String(name).trim());
const dayOf = (now) => new Date(now).toISOString().slice(0, 10);
const plainName = (name) => String(name).replace(/\s+\(V\.\d+\)\s*$/i, "").replace(/"/g, "").trim();

// Scryfall also finds cards that only have this name on one side ("Emeritus of Truce // Swords to Plowshares").
function sameCard(cards, name) {
  const wanted = cardNameKey(name), exact = cards.filter((card) => cardNameKey(card?.name) === wanted);
  return exact.length ? exact : cards.filter((card) => cardNameKey(card?.name).split(" / ")[0] === wanted);
}

// Can it be the commander of a deck? Such a card has its own page of decks at EDHREC.
const canLead = (card) => /^Legendary\b.*\bCreature\b/.test(card.type_line || "") || /can be your commander/i.test([card.oracle_text, ...(card.card_faces || []).map((face) => face?.oracle_text)].join(" "));

/** The answer in the few fields the screen needs. `found: false`: Scryfall has no such card (tokens, art cards). */
export function compactFacts(cards, name, now = Date.now()) {
  const today = dayOf(now);
  const printings = sameCard(cards, name).filter((card) => isPlayingCard(card) && /^\d{4}-\d{2}-\d{2}$/.test(card.released_at));
  const base = { savedAt: Number(now), found: printings.length > 0 };
  if (!base.found) return base;
  const out = printings.filter((card) => card.released_at <= today && card.set_type !== "memorabilia").sort((a, b) => (a.released_at < b.released_at ? -1 : 1));
  const sets = new Map();
  for (const card of out) if (!sets.has(card.set)) sets.set(card.set, { code: card.set, name: card.set_name || "", day: card.released_at });
  const [first] = printings;
  return {
    ...base, oracleId: first.oracle_id || "", rank: Number.isInteger(first.edhrec_rank) ? first.edhrec_rank : null,
    reserved: first.reserved === true, standard: first.legalities?.standard === "legal",
    banned: first.legalities?.commander === "banned", leads: canLead(first), does: roleOf(first), sets: [...sets.values()], upcoming: compactUpcoming(printings, { now })
  };
}

async function askScryfall(name, fetchImpl, wait) {
  const query = new URLSearchParams({ q: `!"${plainName(name)}" game:paper`, unique: "prints", order: "released", dir: "asc" });
  const cards = [];
  let url = `${UPCOMING_URL}?${query}`;
  for (let page = 1; url; page += 1) {
    if (page > MAX_PAGES) throw new Error("the answer is longer than expected");
    if (page > 1) await wait(PAUSE_MS);
    const response = await fetchImpl(url, { headers: { Accept: "application/json" }, credentials: "omit", referrerPolicy: "no-referrer" });
    if (response?.status === 404) break; // Scryfall's answer for "no card found"
    if (!response?.ok) throw new Error(`HTTP ${response?.status ?? "no response"}`);
    const body = await response.json();
    if (!Array.isArray(body?.data)) throw new Error("unexpected answer");
    cards.push(...body.data);
    url = body.has_more ? body.next_page : "";
    if (url && !String(url).startsWith(`${UPCOMING_URL}?`)) throw new Error("unexpected address of the next page");
  }
  return cards;
}

/** storage: { get(key), set(key, value) }. */
export function createCardFacts({ storage, fetchImpl = (...args) => globalThis.fetch(...args), now = Date.now, wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms)) }) {
  const running = new Map();
  let cards = null;
  async function stored() {
    if (cards) return cards;
    let saved = null;
    try { saved = await storage.get(CARD_FACTS_KEY); } catch { /* asked again */ }
    return cards ||= saved?.schemaVersion === 1 && saved.cards && typeof saved.cards === "object" ? { ...saved.cards } : {};
  }
  // An answer without `does` was stored before 3.19.0 and is asked again.
  const fresh = (facts) => (facts && (!facts.found || typeof facts.does === "string") && now() - facts.savedAt >= 0 && now() - facts.savedAt < CARD_FACTS_MAX_AGE_MS ? facts : null);
  /** The stored answer of the last week, or null. */
  const read = async (name) => fresh((await stored())[cardNameKey(name)]);

  async function load(name) {
    const facts = await read(name);
    if (facts) return { ok: true, facts };
    let next;
    try { next = compactFacts(await askScryfall(name, fetchImpl, wait), name, now()); }
    catch (error) { return { ok: false, error: `Scryfall did not answer (${error?.message || "network error"}).` }; }
    cards = Object.fromEntries([[cardNameKey(name), next], ...Object.entries(await stored()).filter(([key, one]) => key !== cardNameKey(name) && fresh(one))]
      .sort(([, a], [, b]) => b.savedAt - a.savedAt).slice(0, MAX_CARDS));
    try { await storage.set(CARD_FACTS_KEY, { schemaVersion: 1, cards }); } catch { /* shown now, asked again next time */ }
    return { ok: true, facts: next };
  }
  return {
    read,
    /** Asks once per card at a time: { ok, facts } or { ok: false, error }. Never throws. */
    ask(name) {
      const key = cardNameKey(name);
      if (!running.has(key)) running.set(key, load(name).finally(() => running.delete(key)));
      return running.get(key);
    }
  };
}
