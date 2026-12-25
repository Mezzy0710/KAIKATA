// Pure reader for the page of one card (/<lang>/Magic/Cards/<name>, all versions) or of one version
// (/<lang>/Magic/Products/…/<name>). Load cartforge-wants-parser.js first for its HTML tree.
// Such a page shows the 50 cheapest offers of all sellers. Its own text says which filter was used:
// only that proves that an address was understood (readFilter).
(() => {
  const htmlParser = globalThis.CartforgeWantsParser;
  if (!htmlParser) throw new Error("CartforgeWantsParser must be loaded first");
  const { parseHtml, parseEuro, normalizeCondition } = htmlParser;
  const clean = (value) => String(value || "").replace(/\s+/g, " ").trim();
  const text = (node) => !node ? "" : node.tag === "#text" ? node.text :
    node.tag === "script" || node.tag === "style" ? "" : (node.children || []).map(text).join(" ");
  const words = (node) => clean(text(node));
  const all = (node, predicate, result = []) => {
    for (const child of node?.children || []) {
      if (child.tag === "#text") continue;
      if (predicate(child)) result.push(child);
      all(child, predicate, result);
    }
    return result;
  };
  const first = (node, predicate) => all(node, predicate)[0] || null;
  const hasClass = (name) => (node) => (` ${node?.attrs?.class || ""} `).replace(/\s+/g, " ").includes(` ${name} `);
  const tooltip = (node) => clean(node?.attrs?.["data-bs-original-title"] || node?.attrs?.["data-original-title"] || node?.attrs?.["aria-label"] || node?.attrs?.title);
  const LANGUAGES = new Set(["English", "French", "German", "Spanish", "Italian", "S-Chinese", "Simplified Chinese", "Japanese",
    "Portuguese", "Russian", "Korean", "T-Chinese", "Traditional Chinese"]);
  const SPECIAL = /^(foil|signed|altered|first edition|playset)$/i;
  const CHALLENGE = /(?:checking your browser|verify you are human|access denied|just a moment|captcha|cf-chl-|challenge-platform)/i;

  // "2177 Sales | 9536 Available items"
  const amount = (value) => { const digits = String(value || "").replace(/[.,\s]/g, ""); return /^\d+$/.test(digits) ? Number(digits) : null; };

  function parseRow(row, { cardName, capturedAt }) {
    const seller = first(row, (node) => node.tag === "a" && /\/Users\/[^/?#]+\/?$/.test(node.attrs.href || ""));
    const signs = all(row, (node) => Boolean(tooltip(node))).map(tooltip);
    const sign = (pattern) => signs.map((value) => value.match(pattern)).find(Boolean) || null;
    const image = first(row, (node) => /product-images\.s3\.cardmarket\.com\/1\/\d+\/\d+\//.test(node.attrs?.["data-bs-title"] || ""));
    const [, idExpansion = null, productId = ""] = image?.attrs["data-bs-title"].match(/\/1\/(\d+)\/(\d+)\//) || [];
    const attributes = first(row, hasClass("product-attributes")) || row;
    const condition = first(attributes, hasClass("article-condition"));
    const marks = all(attributes, (node) => Boolean(tooltip(node))).map(tooltip);
    const offer = first(row, hasClass("col-offer")) || row;
    const stockText = words(first(offer, hasClass("item-count")));
    const [, sales, items] = sign(/([\d.,]+)\s*Sales\s*\|\s*([\d.,]+)\s*Available items/i) || [];
    const conditionCode = words(first(condition, hasClass("badge")));
    const comment = first(first(row, hasClass("product-comments")), (node) => node.tag === "span" && hasClass("text-truncate")(node));
    return {
      idArticle: String(row.attrs.id || "").replace(/^articleRow/, ""),
      productId, idExpansion, cardName,
      sellerName: seller ? decodeURIComponent(seller.attrs.href.match(/\/Users\/([^/?#]+)/)[1]) : "",
      sellerCountry: sign(/^Item location:\s*(.+)$/i)?.[1] || "",
      sellerType: sign(/^(Professional|Powerseller)$/i)?.[1] || "",
      sellerSales: amount(sales), sellerItems: amount(items),
      expansion: tooltip(first(attributes, hasClass("expansion-symbol"))),
      condition: normalizeCondition(tooltip(condition) || conditionCode), conditionCode,
      language: marks.find((value) => LANGUAGES.has(value)) || "",
      foil: marks.some((value) => /^foil$/i.test(value)),
      extras: marks.filter((value) => SPECIAL.test(value)),
      comment: tooltip(comment) || words(comment),
      // The sign "Only tracked shipping" is an icon in the same color right before the price.
      price: parseEuro(all(offer, hasClass("color-primary")).map(words).find((value) => /\d/.test(value))),
      available: Number.parseInt(stockText, 10) || 1,
      ...(!/^[1-9]\d*$/.test(stockText) ? { stockUnknown: true } : {}),
      // Set only when the page says so; a missing sign proves nothing.
      ...(sign(/only (?:<strong>)?tracked shipping/i) || sign(/untracked shipping is not eligible/i) ? { trackedOnly: true } : {}),
      ...(sign(/^You cannot buy the offered item/i) ? { unavailable: true } : {}),
      capturedAt
    };
  }

  // The filter the page itself says it used: { countries, languages, conditions } as Cardmarket's numbers
  // and codes. Empty lists: no filter. Null: the page does not say.
  function readFilter(root) {
    const field = first(root, (node) => node.tag === "input" && node.attrs.name === "filterSettings");
    if (!field) return null;
    try {
      const read = JSON.parse(String(field.attrs.value).replace(/\\+,/g, ","));
      const list = (value) => (Array.isArray(value) ? value : value && typeof value === "object" ? Object.values(value) : value === undefined || value === null ? [] : [value]);
      return { countries: list(read.idCountries).map(Number), languages: list(read.idLanguage).map(Number), conditions: list(read.condition).map(String) };
    } catch {
      return null;
    }
  }

  function parseCardPage(html, pageUrl = "", capturedAt = new Date().toISOString()) {
    const source = String(html || ""), from = source.indexOf("<main"), to = source.lastIndexOf("</main>");
    const root = parseHtml(from < 0 ? source : source.slice(from, to > from ? to : undefined));
    const heading = first(root, (node) => node.tag === "h1");
    // The number of versions or the set stands in a span inside the heading.
    const cardName = clean((heading?.children || []).filter((node) => node.tag === "#text").map((node) => node.text).join(" "));
    const rows = all(root, (node) => /^articleRow\d+$/.test(node.attrs.id || ""));
    const offers = rows.map((row) => parseRow(row, { cardName, capturedAt }));
    const form = first(root, (node) => node.attrs.id === "FilterForm" || node.attrs.name === "filterSettings");
    const prices = offers.map((offer) => offer.price).filter(Number.isFinite);
    return {
      meta: {
        cardName, pageUrl, filter: readFilter(root), shown: offers.length,
        more: Boolean(first(root, (node) => node.attrs.id === "loadMore")) && offers.length >= 50,
        lastPrice: prices.length ? Math.max(...prices) : null,
        // Only a logged-in page says which sellers do not ship to the user.
        loggedOut: all(root, (node) => /you have to be logged in/i.test(tooltip(node))).length > 0
      },
      offers,
      isChallenge: CHALLENGE.test(rows.length ? "" : words(root)) || (!rows.length && !(form && cardName))
    };
  }

  globalThis.CartforgeCardParser = { parseCardPage };
  if (typeof module !== "undefined") module.exports = globalThis.CartforgeCardParser;
})();
