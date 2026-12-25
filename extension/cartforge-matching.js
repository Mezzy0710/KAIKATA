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

  const DETAILS = ["collector", "productId", "language", "foil", "signed", "altered", "condition"];
  const flag = (value) => (typeof value === "boolean" ? String(value) : "");
  const samePrice = (left, right) => Math.abs(left - right) <= PRICE_EPSILON;

  // The same card with no known difference. The price is compared apart.
  function sameCopy(left, right) {
    return Boolean(left.name) && left.name === right.name && DETAILS.every((field) => fieldMatches(left[field], right[field]));
  }

  // Another printing, equal in everything else. Here a detail the cart page does not show counts as different.
  const baseName = (name) => name.replace(/ v \d+$/, "");
  const differ = (left, right) => Boolean(left && right && left !== right);
  const otherVersion = (left, right) => baseName(left.name) === baseName(right.name)
    && (differ(left.collector, right.collector) || differ(left.productId, right.productId) || left.name !== right.name);
  const equalApartFromPrinting = (left, right) => ["condition", "language"].every((field) => left[field] && left[field] === right[field])
    && ["foil", "signed", "altered"].every((field) => left[field] === (right[field] || "false"));

  function describe(row) {
    return {
      articleId: String(row.articleId || ""),
      productId: String(row.productId || ""),
      language: String(row.language || "").trim().toLowerCase(),
      foil: flag(row.foil),
      signed: flag(row.signed),
      altered: flag(row.altered),
      condition: normalizeCondition(row.condition)
    };
  }

  // domRows: items read from one seller section (extractItem output), in document order.
  // planRows: confirmed-plan rows for that seller.
  // Returns one { status, keepQty, cartQty, planRow, addRow?, parts } per DOM row. `parts` says how
  // many of its copies stand for which plan row ([{ planRow, quantity }]); `addRow` is there when a
  // row holds both kept and added copies.
  //
  // Copies are matched, not rows: Cardmarket can give copies another article ID in the cart, join
  // them to a row that was there, or list them in a row of their own. A copy with a planned article
  // ID stands for that plan row. For the rest, cart rows and plan rows that agree in every known
  // detail are interchangeable, so what the plan buys is filled first and only copies above that
  // number are removals. In this order the copies are filled:
  //   1. those whose own article ID the plan buys
  //   2. those the plan does not know by ID, at the exact price before an older or newer one
  //   3. those whose own article ID the plan drops, but only where nobody can tell which copy is
  //      which: the plan keeps some of that article, or the row holds more copies than the plan
  //      knows, so others joined it. An article the plan drops completely stays a removal.
  //   4. copies of another printing, where the wants list takes any (`anyPrinting` on the plan row) and
  //      everything else is known to be equal, the price included
  // A copy the seller made cheaper after the plan was made is the planned one only if its own article ID says so
  // and no shown detail differs (`cheaperOwn`). It counts like in 1. An article the plan drops, or a cheaper copy
  // with another ID, is never recognized this way.
  // A row left over although the plan still needs that card in another printing names it: `otherPrinting`.
  // A later copy may move an earlier one to an equal plan row, but never pushes it out.
  function matchRowsToPlan(domRows, planRows, options = {}) {
    const sellerDropped = options.sellerDecision === "drop";
    const count = (value) => Math.max(0, Number.parseInt(value, 10) || 0);
    const plans = (planRows || []).map((row) => {
      const review = !sellerDropped && row.decision === "manual_review";
      const bought = !sellerDropped && (row.decision === "selected" || row.decision === "add");
      const buys = bought ? count((row.decision === "add" && row.addQuantity) || row.selectedQuantity || row.quantity || 1) : 0;
      const price = parsePrice(row.unitPrice);
      return {
        ...describe(row), row, review, buys, price,
        name: row.normalizedCardName || normalizeCardName(row.cardName),
        collector: normalizeCollector(row.collectorNumber),
        // A cart article whose price changed in the seller stock has two known prices.
        prices: [price, parsePrice(row.currentUnitPrice)].filter((value) => value !== null),
        today: parsePrice(row.currentUnitPrice) ?? price,
        drops: row.decision === "add" || review ? 0 : Math.max(0, count(row.quantity || 1) - buys),
        filled: 0, taken: false
      };
    });
    const rows = (domRows || []).map((domRow) => {
      const dom = {
        ...describe(domRow),
        cartQty: Math.max(1, count(domRow.quantity)),
        name: normalizeCardName(domRow.cardName),
        collector: readCollector(domRow),
        price: parsePrice(domRow.price),
        parts: new Map()
      };
      const hasPrice = (plan) => dom.price === null || !plan.prices.length || plan.prices.some((price) => samePrice(price, dom.price));
      // The ID alone is never enough: name, condition and price have to agree too.
      const exactOwn = dom.articleId ? plans.filter((plan) => plan.articleId === dom.articleId && plan.name === dom.name
        && fieldMatches(dom.collector, plan.collector) && fieldMatches(dom.condition, plan.condition) && hasPrice(plan)) : [];
      const cheaperOwn = dom.articleId && !exactOwn.length ? plans.filter((plan) => plan.buys && plan.articleId === dom.articleId && sameCopy(dom, plan)
        && dom.price > 0 && plan.today !== null && dom.price < plan.today - PRICE_EPSILON) : [];
      const own = exactOwn.length ? exactOwn : cheaperOwn;
      // What the page does not show about a row, its plan row knows.
      const known = { ...dom };
      for (const field of DETAILS) known[field] = dom[field] || own.find((plan) => plan[field])?.[field] || "";
      const alike = plans.filter((plan) => sameCopy(known, plan));
      // A price is also right when it is the older or newer one of an equal article of the plan:
      // copies added at today's price can join a row that still shows the cart's price.
      const linked = alike.filter(hasPrice).concat(exactOwn).flatMap((plan) => plan.prices);
      const exact = (plan) => dom.price === null || plan.price === null || samePrice(plan.price, dom.price);
      const like = alike.filter((plan) => hasPrice(plan) || plan.prices.some((price) => linked.some((other) => samePrice(price, other))));
      return { ...dom, own, exact: like.filter(exact), like: [...like.filter(exact), ...like.filter((plan) => !exact(plan))] };
    });

    const put = (dom, plan, quantity) => {
      dom.parts.set(plan, (dom.parts.get(plan) || 0) + quantity);
      plan.filled += quantity;
    };
    const left = (dom) => dom.cartQty - [...dom.parts.values()].reduce((sum, quantity) => sum + quantity, 0);
    // One more copy of a row for something the plan buys, if need be by moving a copy of another row.
    const fill = (dom, fits, seen = new Set()) => {
      const free = fits(dom).find((plan) => plan.filled < plan.buys);
      if (free) { put(dom, free, 1); return true; }
      for (const plan of fits(dom)) {
        if (!plan.buys || seen.has(plan)) continue;
        seen.add(plan);
        const other = rows.find((row) => row !== dom && row.parts.get(plan) > 0 && fill(row, fits, seen));
        if (!other) continue;
        put(other, plan, -1);
        put(dom, plan, 1);
        return true;
      }
      return false;
    };
    const fillUp = (dom, fits, quantity) => { for (let copy = 0; copy < quantity && fill(dom, fits); copy += 1); };

    // A row to look at first is left alone, and buys nothing for the rest.
    const reviewed = (dom, fits) => {
      const plan = fits.find((entry) => entry.review && !entry.taken);
      if (!plan) return;
      plan.taken = true;
      dom.review = plan;
    };
    rows.forEach((dom) => reviewed(dom, dom.own));
    const open = rows.filter((dom) => !dom.review);
    open.forEach((dom) => dom.own.forEach((plan) => {
      const quantity = Math.min(left(dom), plan.buys - plan.filled);
      if (quantity > 0) put(dom, plan, quantity);
    }));
    const dropped = (dom) => dom.own.reduce((sum, plan) => sum + plan.drops, 0);
    const known = (dom) => dom.own.reduce((sum, plan) => sum + (plan.row.decision === "add" ? 0 : count(plan.row.quantity || 1)), 0);
    open.forEach((dom) => fillUp(dom, (row) => row.exact, left(dom) - dropped(dom)));
    open.forEach((dom) => fillUp(dom, (row) => row.like, left(dom) - dropped(dom)));
    open.forEach((dom) => { if (dom.cartQty > known(dom) || dom.own.some((plan) => plan.buys > 0)) fillUp(dom, (row) => row.like, left(dom)); });
    const others = (row) => (row.own.length ? [] : plans.filter((plan) => plan.buys && otherVersion(row, plan)));
    const allowed = (row) => others(row).filter((plan) => plan.row.anyPrinting === true && equalApartFromPrinting(row, plan)
      && row.price !== null && plan.today !== null && samePrice(row.price, plan.today));
    // Only for what is still short: a copy matched above stays where it is.
    open.forEach((dom) => allowed(dom).forEach((plan) => {
      const quantity = Math.min(left(dom), plan.buys - plan.filled);
      if (quantity > 0) put(dom, plan, quantity);
    }));
    open.forEach((dom) => { if (!dom.own.length && left(dom) === dom.cartQty) reviewed(dom, dom.like); });

    // Copies above what the plan buys belong to the plan row that drops them, the own article first.
    const drop = (dom, fits) => {
      if (dom.review || dom.over || !left(dom)) return;
      dom.over = fits.find((plan) => plan.drops > 0);
      if (dom.over) dom.over.drops -= Math.min(dom.over.drops, left(dom));
    };
    rows.forEach((dom) => drop(dom, dom.own));
    rows.forEach((dom) => drop(dom, dom.like));

    return rows.map((dom) => {
      const { cartQty, review, over } = dom;
      if (review) return { status: "review", keepQty: null, cartQty, planRow: review.row, parts: [{ planRow: review.row, quantity: cartQty }] };
      const extra = left(dom);
      const keepQty = cartQty - extra;
      const bought = plans.filter((plan) => dom.parts.get(plan) > 0);
      if (!keepQty) {
        const planRow = over?.row || null;
        const other = !sellerDropped && !planRow && others(dom).find((plan) => plan.filled < plan.buys);
        // Every article of a dropped seller goes, matched or not. Elsewhere a row the plan does not know is never a removal.
        return { status: sellerDropped || planRow ? "remove" : "unmatched", keepQty: sellerDropped || planRow ? 0 : null, cartQty, planRow, ...(other ? { otherPrinting: other.row } : {}), parts: [{ planRow, quantity: cartQty }] };
      }
      const main = bought.find((plan) => plan.row.decision === "selected") || bought[0];
      const add = bought.find((plan) => plan !== main && plan.row.decision === "add");
      const surplus = over || main;
      const parts = bought.map((plan) => ({ planRow: plan.row, quantity: dom.parts.get(plan) }));
      if (extra) parts.push({ planRow: surplus.row, quantity: extra });
      // Compared with the live cart quantity, so a row the user already reduced reads as done.
      return { status: extra ? "reduce" : "keep", keepQty, cartQty, planRow: main.row, ...(add ? { addRow: add.row } : {}), parts };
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

  // "Modern Masters 2017" or "#269", whatever the row shows.
  function printingOf(row) {
    const set = String(row.setName || row.expansion || "").trim(), collector = readCollector(row);
    return set && !/^#/.test(set) ? set : collector ? `#${collector}` : "";
  }

  // What the cart page tells the KAIKATA panel about the confirmed plan (storage key
  // cartforgeCheckProgressV1, read by src/plan-progress.mjs): which plan row each cart row is.
  //   page.health    result of the cart page's health check; not ok → "unreadable", without rows
  //   page.sellers   [{ name, items }] as read from the page
  // A cart row whose copies stand for several plan rows is written once for each, with its copies.
  // rows[].row is the index in plan.rows, null for a row the plan does not know. `otherPrintingOf` is the
  // plan row that still needs this card in another printing, `printing` the one in the cart.
  // What one seller's parcel costs, from the lines of the cart's summary ("Shipping", then "1,25 €"). Null unless
  // article value, shipping and trustee fee add up to the total the page shows.
  function parcelCosts(text) {
    const lines = String(text || "").split("\n").map((line) => line.trim()).filter(Boolean);
    // Label and amount stand on two lines, or on one where the page's styles are missing.
    const found = (label, from = 0) => {
      for (let at = from; at < lines.length; at += 1) {
        if (!lines[at].toLowerCase().startsWith(label)) continue;
        const rest = lines[at].slice(label.length).trim();
        if (rest && !/^\d/.test(rest)) continue;
        const amount = rest || lines[at + 1] || "";
        return { at, value: /^\d[\d.]*,\d{2}\s*€$/.test(amount) ? parsePrice(amount) : null };
      }
      return null;
    };
    const first = found("article value");
    if (!first) return null;
    const amount = (label) => found(label, first.at)?.value ?? null;
    const articleValue = first.value, shipping = amount("shipping"), fee = amount("trustee service") ?? 0, total = amount("total");
    if ([articleValue, shipping, total].includes(null) || Math.abs(articleValue + shipping + fee - total) > 0.005) return null;
    const chosen = lines.slice(lines.findIndex((line) => /^select shipping method/i.test(line)) + 1).find((line) => /\(\s*[\d.,]+\s*€\s*\)/.test(line)) || "";
    return { articleValue, shipping, fee, method: chosen.replace(/\s*\(\s*[\d.,]+\s*€\s*\).*$/, "").slice(0, 60) };
  }

  // Every article of the cart page with its match: { item, match, sellerName }.
  function matchedRows(plan, sellers) {
    const nameKey = (name) => String(name || "").toLowerCase().trim().replace(/\s+/g, " ");
    // A seller can have more than one block on the page; its plan rows are used once.
    const groups = new Map();
    for (const seller of sellers) {
      const key = nameKey(seller.name);
      if (!groups.has(key)) groups.set(key, { name: String(seller.name || ""), items: [] });
      groups.get(key).items.push(...(seller.items || []));
    }
    return [...groups].flatMap(([key, group]) => {
      const planSeller = (plan?.sellers || []).find((entry) => nameKey(entry.sellerDisplayName) === key);
      const own = planSeller ? (plan.rows || []).filter((row) => row.sellerIndex === planSeller.sellerIndex) : [];
      const items = mergeRowCopies(group.items);
      return matchRowsToPlan(items, own, { sellerDecision: planSeller?.decision }).map((match, index) => ({ item: items[index], match, sellerName: group.name }));
    });
  }

  // For removing (cart-press-content.js): is every card the plan buys in this cart, and which articles go?
  // Only rows marked REMOVE or "KEEP n OF m" that belong to a plan row, never "?" or REVIEW.
  function planRemovals(plan, sellers) {
    const matched = matchedRows(plan, sellers), held = new Map(), removals = [], articles = {};
    for (const { item, match } of matched) {
      const articleId = String(item.articleId || ""), extra = match.cartQty - (match.keepQty ?? match.cartQty);
      if (articleId) articles[articleId] = (articles[articleId] || 0) + match.cartQty;
      for (const { planRow, quantity } of match.parts) if (planRow) held.set(planRow, (held.get(planRow) || 0) + quantity);
      const planRow = extra > 0 && ["remove", "reduce"].includes(match.status) ? match.parts.at(-1).planRow : null;
      if (planRow) removals.push({ articleId, row: plan.rows.indexOf(planRow), quantity: extra, cartQty: match.cartQty });
    }
    const buys = (row) => (row.decision === "add" ? Number(row.addQuantity || row.selectedQuantity) : row.decision === "selected" ? Number(row.selectedQuantity) : 0) || 0;
    return { complete: (plan?.rows || []).every((row) => (held.get(row) || 0) >= buys(row)), removals, articles };
  }

  function buildCheckProgress(plan, { health = null, sellers = [] } = {}) {
    const progress = { schemaVersion: 1, sessionId: String(plan?.optimizationSessionId || ""), status: "ok", message: "", rows: [], parcels: [] };
    if (health && health.ok === false) {
      return { ...progress, status: "unreadable", message: String(health.message || "The cart page could not be read.") };
    }
    for (const seller of sellers) if (seller.parcel) progress.parcels.push({ sellerName: String(seller.name || ""), ...seller.parcel });
    for (const { item, match, sellerName } of matchedRows(plan, sellers)) {
      const { parts, otherPrinting } = match;
      for (const { planRow, quantity } of parts) progress.rows.push({
        row: planRow ? plan.rows.indexOf(planRow) : null,
        quantity,
        sellerName,
        cardName: String(item.cardName || ""),
        condition: String(item.condition || ""),
        unitPrice: parsePrice(item.price),
        ...(otherPrinting ? { otherPrintingOf: plan.rows.indexOf(otherPrinting), printing: printingOf(item) } : {})
      });
    }
    return progress;
  }

  globalThis.CartforgeMatching = {
    buildCheckProgress,
    planRemovals,
    parcelCosts,
    normalizeCardName,
    normalizeCondition,
    normalizeCollector,
    parsePrice,
    printingOf,
    matchRowsToPlan,
    markLabel,
    stripMarkText
  };
})();
