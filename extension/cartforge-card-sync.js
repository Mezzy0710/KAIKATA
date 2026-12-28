// Reads the pages of single cards, one after the other, and stores their offers by card. Started only by
// the user's press in the panel; network, waiting and storage are injected by stock-sync-content.js.
// One page per card: the 50 cheapest offers under the filter in the address. Stored apart from the sellers'
// stock (cartforgeCandidatesV1), because a card's page says nothing about what a seller has besides.
// Pages read for the Watchlist (target.store "watch") have a place of their own: no plan is made from them.
(() => {
  const KEY = "kaikataCardPagesV1";
  const WATCH_KEY = "kaikataWatchPagesV1";
  const FRESH_MS = 24 * 60 * 60 * 1000;
  const MAX_PAGES = 100;
  const BASE_URL = "https://www.cardmarket.com";
  const pathOfCard = /^\/[a-z]{2}\/[A-Za-z]+\/(Cards\/[^/]+|Products\/Singles\/[^/]+\/[^/]+|Products)\/?$/i;
  // Page kinds understand their address on their own: one may take a filter that the other ignores.
  const kindOf = (url) => (/\/Cards\//i.test(new URL(url, BASE_URL).pathname) ? "card" : "version");
  // Without the version, accents and punctuation: a page may write a name a little differently.
  const nameKey = (name) => String(name || "").replace(/\s*\(V\.\d+\)\s*$/i, "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "");

  function validTarget(target) {
    try {
      const url = new URL(String(target?.url || ""), BASE_URL);
      return url.protocol === "https:" && /(^|\.)cardmarket\.com$/i.test(url.hostname) && !url.username && !url.port
        && pathOfCard.test(url.pathname) && (kindOf(url) === "card" || !/\/Products\/?$/i.test(url.pathname) || /^\d+$/.test(url.searchParams.get("idProduct") || ""))
        && Boolean(target.key && nameKey(target.cardName)) && Array.isArray(target.countries);
    } catch {
      return false;
    }
  }

  // Did the page use the filter that was asked for? target: countries [{ id, name }], languages [{ id, name }],
  // conditions [codes]; an empty list asks for nothing. Only the page's own words count.
  // The Watchlist also draws conclusions from what a page does not show: a filter nobody asked for counts as ignored.
  const conditionsOf = (filter) => (new Set(filter.conditions).size === 7 ? [] : filter.conditions); // all seven: no wish
  function filterApplied(target, filter) {
    if (!filter) return false;
    // Only foils, or none, although nobody asked for that.
    if (filter.foil && !(filter.foil === "Y" && /[?&]isFoil=Y\b/.test(target.url))) return false;
    const same = (asked, used) => (!asked?.length && !(target.store === "watch" && used.length)) || (asked?.length === used.length && asked.every((value) => used.includes(value)));
    return same(target.countries.map(({ id }) => id), filter.countries)
      && same((target.languages || []).map(({ id }) => id), filter.languages)
      && same(target.conditions, conditionsOf(filter));
  }

  const SHORT_NAMES = { "S-Chinese": "Simplified Chinese", "T-Chinese": "Traditional Chinese" };
  const language = (name) => SHORT_NAMES[name] || name;

  // Offers that are what was asked for, whether or not the page used its filter.
  function fits(target, offer) {
    const among = (list, value) => !list?.length || list.includes(value);
    return among(target.countries.map(({ name }) => name), offer.sellerCountry)
      && among((target.languages || []).map(({ name }) => language(name)), language(offer.language))
      && among(target.conditions, offer.conditionCode);
  }

  // An offer whose country or language could not be read can be one of those asked for.
  const unclear = (target, offer) => (target.countries.length > 0 && !offer.sellerCountry) || (target.languages?.length > 0 && !offer.language);

  const isFresh = (record, now) => { const age = now - Date.parse(record?.capturedAt || ""); return age >= 0 && age <= FRESH_MS; };

  // Why the whole run has to end after this answer; "" goes on.
  function accessStop(response, name) {
    if (response.status === 429) return `Cardmarket asked to slow down (HTTP 429) at ${name}.`;
    if (/\/login/i.test(String(response.url || ""))) return "Redirected to the login page. Log in on Cardmarket and try again.";
    return response.status === 200 || response.status === 404 ? "" : `The page of ${name} returned HTTP ${response.status}.`;
  }

  async function run({
    parser, isReadableOffer, targets = [], maxPages = MAX_PAGES, fetchPage, sleep, random = Math.random, storage,
    now = () => Date.now(), isCancelled = () => false, onProgress = () => {}
  }) {
    const budget = Math.max(1, Math.min(Math.floor(Number(maxPages)) || MAX_PAGES, MAX_PAGES));
    const valid = targets.filter(validTarget), ignored = new Set();
    const cards = [];
    let pagesFetched = 0, offersSaved = 0, stoppedReason = "", cancelled = false;
    const stopByUser = () => { cancelled = true; stoppedReason = "Stopped by you."; };
    onProgress({ phase: "started", cardCount: valid.length, pagesFetched });

    for (const [index, target] of valid.entries()) {
      const at = { cardName: target.cardName, cardIndex: index + 1, cardCount: valid.length };
      if (isCancelled()) { stopByUser(); break; }
      if (ignored.has(kindOf(target.url))) { cards.push({ key: target.key, cardName: target.cardName, state: "skipped" }); continue; }
      if (pagesFetched >= budget) { stoppedReason = `One check reads at most ${budget} pages.`; break; }
      if (pagesFetched) {
        const waitingMs = 2000 + Math.floor(Math.max(0, Math.min(0.999999, Number(random()) || 0)) * 2001);
        onProgress({ phase: "waiting", ...at, pagesFetched, waitingMs });
        await sleep(waitingMs);
        if (isCancelled()) { stopByUser(); break; }
      }
      onProgress({ phase: "page", ...at, pagesFetched });
      let response, html = "";
      try {
        response = await fetchPage(new URL(target.url, BASE_URL).toString());
        pagesFetched += 1;
        stoppedReason = accessStop(response, target.cardName);
        if (!stoppedReason && response.status === 200) html = await response.text();
      } catch {
        if (isCancelled()) stopByUser(); else stoppedReason = `Network error at ${target.cardName}.`;
      }
      if (stoppedReason) break;
      if (response.status === 404) { cards.push({ key: target.key, cardName: target.cardName, state: "not-found" }); continue; }

      const readAt = now(), read = parser.parseCardPage(html, String(response.url || target.url), new Date(readAt).toISOString());
      if (read.isChallenge) { stoppedReason = `The page of ${target.cardName} was a check or error page instead of offers.`; break; }
      // Only a logged-in page says which sellers do not ship to the user.
      if (read.meta.loggedOut) { stoppedReason = "You are not logged in on Cardmarket. Log in and try again."; break; }
      if (nameKey(read.meta.cardName) !== nameKey(target.cardName)) { cards.push({ key: target.key, cardName: target.cardName, state: "other-card" }); continue; }

      const applied = filterApplied(target, read.meta.filter);
      if (!applied) ignored.add(kindOf(target.url));
      const matching = read.offers.filter((offer) => fits(target, offer));
      const offers = matching.filter((offer) => offer.unavailable !== true && offer.sellerName && isReadableOffer(offer));
      const record = {
        key: target.key, cardName: target.cardName, url: target.url, capturedAt: new Date(readAt).toISOString(),
        countries: target.countries.map(({ name }) => name), filterApplied: applied, shown: read.meta.shown, more: read.meta.more, lastPrice: read.meta.lastPrice,
        otherOffers: read.offers.length - matching.length, offers,
        // For a page that ignored its filter: did it use none at all? Then it shows the cheapest offers of everyone.
        unfiltered: Boolean(read.meta.filter) && !read.meta.filter.foil && ![read.meta.filter.countries, read.meta.filter.languages, conditionsOf(read.meta.filter)].some((list) => list.length),
        unread: read.offers.filter((offer) => offer.unavailable !== true && (unclear(target, offer) || (fits(target, offer) && !(offer.sellerName && isReadableOffer(offer))))).length
      };
      const place = target.store === "watch" ? WATCH_KEY : KEY;
      const stored = (await storage.get(place))?.[place] || {};
      await storage.set({ [place]: { ...Object.fromEntries(Object.entries(stored).filter(([, entry]) => isFresh(entry, readAt))), [target.key]: record } });
      offersSaved += offers.length;
      cards.push({ key: target.key, cardName: target.cardName, state: applied ? "read" : "filter-ignored", offers: offers.length,
        ...(applied ? {} : { page: kindOf(target.url), silent: !read.meta.filter }) });
      onProgress({ phase: "card-complete", ...at, pagesFetched, offersSaved });
    }

    const read = cards.filter(({ state }) => state === "read" || state === "filter-ignored").length;
    const result = { ok: read > 0 || (!stoppedReason && !valid.length), cards, cardCount: valid.length, read, pagesFetched, offersSaved, cancelled, stoppedReason: stoppedReason || null };
    onProgress({ phase: "finished", ...result });
    return result;
  }

  globalThis.CartforgeCardSync = { KEY, validTarget, filterApplied, run };
  if (typeof module !== "undefined") module.exports = globalThis.CartforgeCardSync;
})();
