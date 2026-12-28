// New versions of cards that are announced but not out yet, from Scryfall. One general question
// ("which paper cards are not released yet?"), so no card of the user's order leaves the browser.
// Nothing here runs by itself: the caller invokes downloadUpcomingPrintings() from a button click.
//
// Only what has been shown publicly is known. "No new version" never means that none will come.

export const UPCOMING_STORAGE_KEY = "kaikataUpcomingPrintingsV1";
export const UPCOMING_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
export const UPCOMING_URL = "https://api.scryfall.com/cards/search";
const MAX_PAGES = 12; // 175 cards a page; a fully revealed set with its extras has about 1,000
const PAUSE_MS = 600; // Scryfall allows two searches a second
const NOT_A_CARD = new Set(["token", "double_faced_token", "emblem", "art_series"]);

/** No token, art card or oversized card. */
export const isPlayingCard = (card) => Boolean(card?.name) && !NOT_A_CARD.has(card.layout) && !card.oversized;

const dayOf = (now) => new Date(now).toISOString().slice(0, 10);

/**
 * One key for a card on Cardmarket and Scryfall: without "(V.2)", accents and punctuation. Scryfall
 * repeats the name of a card printed on both sides ("X // X"), Cardmarket does not.
 */
export function cardNameKey(name) {
  const plain = String(name ?? "").replace(/\s+\(V\.\d+\)\s*$/i, "").replace(/æ/gi, "ae").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  const sides = plain.split(" // ").map((side) => side.replace(/[^a-z0-9]+/g, " ").trim()).filter(Boolean);
  return [...new Set(sides)].join(" / ");
}

/** Keep only what the check needs. Basic lands are left out: every set has them. */
export function compactUpcoming(cards, { now = Date.now() } = {}) {
  const today = dayOf(now);
  return (Array.isArray(cards) ? cards : [])
    .filter((card) => isPlayingCard(card) && /^\d{4}-\d{2}-\d{2}$/.test(card.released_at) && card.released_at > today
      && !/^Basic\b/.test(card.type_line || ""))
    .map((card) => ({
      name: card.name,
      setName: card.set_name || "",
      releasedAt: card.released_at,
      finishes: Array.isArray(card.finishes) ? card.finishes : [],
      language: card.lang || "en",
      firstPrinting: card.reprint === false,
      ...(card.cardmarket_id ? { idProduct: card.cardmarket_id } : {})
    }));
}

/**
 * Ask Scryfall and store the answer. Never throws; on any failure nothing is written and the previous
 * answer stays. `storage` is `{ get(key), set(key, value) }`.
 */
export async function downloadUpcomingPrintings({ storage, fetchImpl = globalThis.fetch, now = Date.now(), wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms)) } = {}) {
  const cards = [];
  try {
    const query = new URLSearchParams({ q: `date>${dayOf(now)} game:paper`, unique: "prints", order: "released" });
    let url = `${UPCOMING_URL}?${query}`;
    for (let page = 1; url; page += 1) {
      if (page > MAX_PAGES) throw new Error("the answer is longer than expected");
      if (page > 1) await wait(PAUSE_MS);
      const response = await fetchImpl(url, { headers: { Accept: "application/json" } });
      if (response?.status === 404) break; // Scryfall's answer for "no card found"
      if (!response?.ok) throw new Error(`HTTP ${response?.status ?? "no response"}`);
      const body = await response.json();
      if (!Array.isArray(body?.data)) throw new Error("unexpected answer");
      cards.push(...body.data);
      url = body.has_more ? body.next_page : "";
      if (url && !String(url).startsWith(`${UPCOMING_URL}?`)) throw new Error("unexpected address of the next page");
    }
  } catch (error) {
    return { ok: false, error: `Could not load the upcoming cards from Scryfall (${error?.message || "network error"}).` };
  }
  const upcoming = { schemaVersion: 1, savedAt: Number(now), printings: compactUpcoming(cards, { now }) };
  try {
    await storage.set(UPCOMING_STORAGE_KEY, upcoming);
  } catch (error) {
    return { ok: false, error: `The upcoming cards could not be saved (${error?.message || "storage error"}).` };
  }
  return { ok: true, upcoming };
}

/** Stored answer → what is still to come, by card. Null when nothing usable is stored. */
export function createUpcomingLookup(upcoming, { now = Date.now() } = {}) {
  if (upcoming?.schemaVersion !== 1 || !Array.isArray(upcoming.printings) || !Number.isFinite(upcoming.savedAt)) return null;
  const today = dayOf(now);
  const byCard = new Map();
  for (const printing of upcoming.printings) {
    if (!(printing.releasedAt > today)) continue;
    const key = cardNameKey(printing.name);
    if (!byCard.has(key)) byCard.set(key, []);
    byCard.get(key).push(printing);
  }
  // Cardmarket lists some flip cards by their first name only.
  for (const [key, printings] of [...byCard]) {
    const front = key.split(" / ")[0];
    if (!byCard.has(front)) byCard.set(front, printings);
  }
  for (const printings of byCard.values()) printings.sort((a, b) => (a.releasedAt < b.releasedAt ? -1 : a.releasedAt > b.releasedAt ? 1 : 0));
  return {
    savedAt: upcoming.savedAt,
    stale: now - upcoming.savedAt >= UPCOMING_MAX_AGE_MS,
    printingsOf: (cardName) => byCard.get(cardNameKey(cardName)) || []
  };
}

// Measured for first printings, non-foil, that cost €5 or more a week before release (24 Dec 2026: three sets,
// each set's cards added up, −42 %, −43 % and −62 %). A new version of an older card was not measured.
const MIN_PRICE_FOR_RELEASE = 5;
export const releaseDayFact = (price, foil) => (price >= MIN_PRICE_FOR_RELEASE && !foil
  ? 'In all three sets measured on Cardmarket, new cards of €5 or more together were 42 to 62 % cheaper on release day than a week before.' : '');
