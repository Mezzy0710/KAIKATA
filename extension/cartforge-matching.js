// KAIKATA row matching for the Cardmarket cart overlay. Pure: no DOM access.
// Loaded as a content script before content-script.js; exposes globalThis.CartforgeMatching.
(() => {
  const CONDITION_CODES = {
    "mint": "mt", "mt": "mt", "m": "mt",
    "near mint": "nm", "nm": "nm",
    "excellent": "ex", "ex": "ex", "exc": "ex",
    "good": "gd", "gd": "gd",
    "light played": "lp", "lp": "lp",
    "played": "pl", "pl": "pl",
    "poor": "po", "po": "po"
  };
  const PRICE_EPSILON = 0.005;

  // Same normalization the confirmed plan uses for `normalizedCardName`
  // (src/confirmed-plan.mjs normalizePlanKey). The plan keeps "(V.2)"-style suffixes,
  // so they are kept here too.
  function normalizeCardName(value) {
    return String(value || "")
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-z0-9]+/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  function normalizeCondition(value) {
    const text = String(value || "").toLowerCase().replace(/\s+/g, " ").trim();
    return CONDITION_CODES[text] || text;
  }

  function normalizeCollector(value) {
    return String(value || "").replace(/^#/, "").trim().toLowerCase();
  }

  // "0,39 €" → 0.39, "1.234,56 €" → 1234.56, 12.5 → 12.5
  function parsePrice(value) {
    if (typeof value === "number") return Number.isFinite(value) ? value : null;
    const text = String(value || "").replace(/[^\d,.-]/g, "");
    if (!text) return null;
    const normalized = text.includes(",") ? text.replace(/\./g, "").replace(",", ".") : text;
    const number = Number.parseFloat(normalized);
    return Number.isFinite(number) ? number : null;
  }

  // Page rows carry the collector number either as its own field, as a "#123" set
  // label, or as a "#123" line in the row text.
  function readCollector(domRow) {
    if (domRow.collectorNumber) return normalizeCollector(domRow.collectorNumber);
    if (/^#\w+$/.test(String(domRow.setName || "").trim())) return normalizeCollector(domRow.setName);
    const match = String(domRow.rawLine || "").match(/(?:^|\n)\s*#(\w+)\s*(?:\n|$)/);
    return match ? normalizeCollector(match[1]) : "";
  }

  // Empty on either side means "unknown", not "different".
  function fieldMatches(left, right) {
    return !left || !right || left === right;
  }

  function rowMatches(dom, plan) {
    if (!dom.name || dom.name !== plan.name) return false;
    if (!fieldMatches(dom.collector, plan.collector)) return false;
    if (!fieldMatches(dom.condition, plan.condition)) return false;
    // A cart article whose price changed in the seller stock has two known prices.
    const prices = [plan.price, plan.currentPrice].filter((price) => price !== null && price !== undefined);
    return dom.price === null || !prices.length || prices.some((price) => Math.abs(dom.price - price) <= PRICE_EPSILON);
  }

  // domRows: items read from one seller section (extractItem output), in document order.
  // planRows: confirmed-plan rows for that seller.
  // Returns one { status, keepQty, cartQty, planRow } per DOM row. Each plan row is
  // consumed once; among equal rows the same article id wins, then plan order.
  // Extra copies of a cart article are a second plan row ("add"). Once they are in the cart, both
  // can stand for one cart row: keepQty is their sum, and `addRow` names the add row that this
  // cart row covers too. The two belong together by article id, or, because Cardmarket can give
  // copies another id in the cart, as the same card, version, condition and price.
  function matchRowsToPlan(domRows, planRows, options = {}) {
    const sellerDropped = options.sellerDecision === "drop";
    const candidates = (planRows || []).map((row) => ({
      row,
      used: false,
      articleId: String(row.articleId || ""),
      name: row.normalizedCardName || normalizeCardName(row.cardName),
      collector: normalizeCollector(row.collectorNumber),
      productId: String(row.productId || ""),
      language: String(row.language || "").trim().toLowerCase(),
      foil: typeof row.foil === "boolean" ? String(row.foil) : "",
      condition: normalizeCondition(row.condition),
      price: parsePrice(row.unitPrice),
      currentPrice: parsePrice(row.currentUnitPrice)
    }));
    const pricesOf = (entry) => [entry.price, entry.currentPrice].filter((price) => price !== null);
    const sameDetails = (left, right) => left.name === right.name
      && ["collector", "productId", "language", "foil", "condition"].every((field) => fieldMatches(left[field], right[field]))
      && pricesOf(left).some((price) => pricesOf(right).some((other) => Math.abs(price - other) <= PRICE_EPSILON));
    const plannedQty = (row) => Number((row.decision === "add" && row.addQuantity) || row.selectedQuantity || row.quantity || 1);

    const rows = (domRows || []).map((domRow) => ({
      cartQty: Math.max(1, Number.parseInt(domRow.quantity, 10) || 1),
      articleId: String(domRow.articleId || ""),
      name: normalizeCardName(domRow.cardName),
      collector: readCollector(domRow),
      condition: normalizeCondition(domRow.condition),
      price: parsePrice(domRow.price)
    }));
    const found = new Map();
    const take = (dom, fits) => {
      const candidate = candidates.find((entry) => !entry.used && rowMatches(dom, entry) && fits(entry));
      if (!candidate) return;
      candidate.used = true;
      found.set(dom, candidate);
    };
    // Twins at one seller differ only in their article id. The id alone is never enough: a
    // Wizard article can get another id once it is in the cart.
    rows.forEach((dom) => { if (dom.articleId) take(dom, (entry) => entry.articleId === dom.articleId); });
    rows.forEach((dom) => { if (!found.has(dom)) take(dom, () => true); });
    // The other half of a cart row that holds more copies than its plan row: "selected" and "add".
    // Every pair with the same article id is made first, then by details.
    const halves = new Map();
    const pair = (fits) => found.forEach((entry, dom) => {
      const wanted = { selected: "add", add: "selected" }[entry.row.decision];
      if (sellerDropped || !wanted || halves.has(dom) || dom.cartQty <= plannedQty(entry.row)) return;
      const half = candidates.find((other) => !other.used && other.row.decision === wanted && fits(entry, other));
      if (!half) return;
      half.used = true;
      halves.set(dom, half);
    });
    pair((entry, other) => entry.articleId && other.articleId === entry.articleId);
    pair(sameDetails);

    return rows.map((dom) => {
      const { cartQty } = dom;
      const candidate = found.get(dom);
      if (sellerDropped) {
        // Every article of a dropped seller goes, matched or not.
        return { status: "remove", keepQty: 0, cartQty, planRow: candidate?.row || null };
      }
      if (!candidate) {
        return { status: "unmatched", keepQty: null, cartQty, planRow: null };
      }
      const planRow = candidate.row;
      if (planRow.decision === "manual_review") {
        return { status: "review", keepQty: null, cartQty, planRow };
      }
      // "add" rows (schema v2) are wants-page articles the plan buys: once in the cart they are kept.
      if (planRow.decision === "selected" || planRow.decision === "add") {
        const half = halves.get(dom);
        const [ownRow, addRow] = half && planRow.decision === "add" ? [half.row, planRow] : [planRow, half?.row];
        const keepQty = plannedQty(ownRow) + (addRow ? plannedQty(addRow) : 0);
        // Compared with the live cart quantity, so a row the user already reduced reads as done.
        return { status: cartQty > keepQty ? "reduce" : "keep", keepQty, cartQty, planRow: ownRow, ...(addRow ? { addRow } : {}) };
      }
      return { status: "remove", keepQty: 0, cartQty, planRow };
    });
  }

  function markLabel(match) {
    if (match.status === "keep") return "KEEP";
    if (match.status === "remove") return "REMOVE";
    if (match.status === "reduce") return `KEEP ${match.keepQty} OF ${match.cartQty}`;
    if (match.status === "review") return "REVIEW";
    return "?";
  }

  // Removes the text of KAIKATA marks from an element's innerText so extraction reads
  // exactly what it would read without marks. Marks sit at the start of a line (they
  // are prepended to a row); each mark removes its first line-start occurrence plus a
  // directly following line break.
  function stripMarkText(text, markTexts) {
    let result = String(text || "");
    for (const markText of markTexts || []) {
      const needle = String(markText || "");
      if (!needle) continue;
      let from = 0;
      while (from <= result.length) {
        const index = result.indexOf(needle, from);
        if (index < 0) break;
        const atLineStart = index === 0 || /\n[ \t]*$/.test(result.slice(Math.max(0, index - 8), index));
        if (atLineStart) {
          const end = index + needle.length;
          const skipBreak = result[end] === "\n" ? 1 : 0;
          result = result.slice(0, index) + result.slice(end + skipBreak);
          break;
        }
        from = index + 1;
      }
    }
    return result;
  }

  // Live counter summary from mark statuses (article counts use cart quantities).
  function summarizeMarks(marks) {
    return (marks || []).reduce((summary, mark) => {
      if (mark.status === "remove") summary.removeArticles += Number(mark.cartQty) || 1;
      if (mark.status === "reduce") summary.reduceRows += 1;
      if (mark.status === "unmatched") summary.unmatchedRows += 1;
      if (mark.status === "review") summary.reviewRows += 1;
      return summary;
    }, { removeArticles: 0, reduceRows: 0, unmatchedRows: 0, reviewRows: 0 });
  }

  // The cart page can hold a second, flattened copy of a row (see dropNestedDuplicateRows in
  // content-script.js): one article is one row, and the readable copy wins.
  function mergeRowCopies(items) {
    const readable = (item) => (item.condition ? 2 : 0) + (String(item.rawLine || "").includes("\n") ? 1 : 0);
    const flattened = (item) => /^\d+x\S/.test(String(item.rawLine || "").trim()) && !String(item.rawLine).includes("\n");
    const cleanNames = new Set(items.filter((item) => !flattened(item)).map((item) => normalizeCardName(item.cardName)));
    const byArticle = new Map();
    const rows = [];
    for (const item of items) {
      if (flattened(item) && cleanNames.has(normalizeCardName(item.cardName))) continue;
      const id = String(item.articleId || "");
      if (id && byArticle.has(id)) {
        const at = byArticle.get(id);
        if (readable(item) > readable(rows[at])) rows[at] = item;
        continue;
      }
      if (id) byArticle.set(id, rows.length);
      rows.push(item);
    }
    return rows;
  }

  // What the cart page tells the KAIKATA panel about the confirmed plan (storage key
  // cartforgeCheckProgressV1, read by src/plan-progress.mjs): which plan row each cart row is.
  //   page.health    result of the cart page's health check; not ok → "unreadable", without rows
  //   page.sellers   [{ name, items }] as read from the page
  // A cart row that covers a kept and an added part is written once for each, with its copies.
  // rows[].row is the index in plan.rows, null for a row the plan does not know.
  function buildCheckProgress(plan, { health = null, sellers = [] } = {}) {
    const progress = { schemaVersion: 1, sessionId: String(plan?.optimizationSessionId || ""), status: "ok", message: "", rows: [] };
    if (health && health.ok === false) {
      return { ...progress, status: "unreadable", message: String(health.message || "The cart page could not be read.") };
    }
    const nameKey = (name) => String(name || "").toLowerCase().trim().replace(/\s+/g, " ");
    const planRows = plan?.rows || [];
    // A seller can have more than one block on the page; its plan rows are used once.
    const groups = new Map();
    for (const seller of sellers) {
      const key = nameKey(seller.name);
      if (!groups.has(key)) groups.set(key, { name: String(seller.name || ""), items: [] });
      groups.get(key).items.push(...(seller.items || []));
    }
    for (const [key, group] of groups) {
      const planSeller = (plan?.sellers || []).find((entry) => nameKey(entry.sellerDisplayName) === key);
      const own = planSeller ? planRows.filter((row) => row.sellerIndex === planSeller.sellerIndex) : [];
      const items = mergeRowCopies(group.items);
      matchRowsToPlan(items, own, { sellerDecision: planSeller?.decision }).forEach((match, index) => {
        const added = match.addRow ? Math.min(Number(match.addRow.addQuantity || match.addRow.selectedQuantity || 1), match.cartQty - Number(match.planRow.selectedQuantity || match.planRow.quantity || 1)) : 0;
        const record = (planRow, quantity) => progress.rows.push({
          row: planRow ? planRows.indexOf(planRow) : null,
          quantity,
          sellerName: group.name,
          cardName: String(items[index].cardName || ""),
          condition: String(items[index].condition || ""),
          unitPrice: parsePrice(items[index].price)
        });
        record(match.planRow, match.cartQty - added);
        if (added) record(match.addRow, added);
      });
    }
    return progress;
  }

  globalThis.CartforgeMatching = {
    buildCheckProgress,
    normalizeCardName,
    normalizeCondition,
    normalizeCollector,
    parsePrice,
    matchRowsToPlan,
    markLabel,
    stripMarkText,
    summarizeMarks
  };
})();
