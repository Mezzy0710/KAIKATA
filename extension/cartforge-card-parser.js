// Pure reader for the page of one card (/<lang>/Magic/Cards/<name>, all versions) or of one version
// (/<lang>/Magic/Products/…/<name>). Load cartforge-wants-parser.js first for its HTML tree.
// Such a page shows the 50 cheapest offers of all sellers. Its own text says which filter was used:
// only that proves that an address was understood (readFilter).
(() => {
  const htmlParser = globalThis.CartforgeWantsParser;
  if (!htmlParser) throw new Error("CartforgeWantsParser must be loaded first");
  const { parseHtml, parseEuro, normalizeCondition, shippingSigns } = htmlParser;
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
      ...shippingSigns(row),
      capturedAt
    };
  }

  // The hidden field belongs to the "load more" button. A page that shows all its offers has neither, and says it
  // with the ticked boxes of its filter form (saved page of 26 Dec 2026). A filter KAIKATA did not ask for (seller type,
  // delivery time, edition, …) hides offers too: then the form proves nothing.
  const CODES = ["MT", "NM", "EX", "GD", "LP", "PL", "PO"];
  const NO_LIMIT = { sellerReputation: "5", maxShippingTime: "7", "extra[isSigned]": "0", "extra[isAltered]": "0" };
  function readFilterForm(root) {
    const form = first(root, (node) => node.tag === "form" && node.attrs.id === "FilterForm");
    const chosen = (select) => { const options = all(select, (node) => node.tag === "option"); return (options.find((option) => "selected" in option.attrs) || options[0])?.attrs.value; };
    const selects = new Map(all(form, (node) => node.tag === "select").map((select) => [select.attrs.name, chosen(select)]));
    const condition = Number(selects.get("minCondition"));
    if (!(condition >= 1 && condition <= 7)) return null;
    const ticked = all(form, (node) => node.tag === "input" && node.attrs.type === "checkbox" && "checked" in node.attrs);
    const of = (name) => ticked.filter((box) => box.attrs.name?.startsWith(`${name}[`)).map((box) => Number(box.attrs.value));
    const countries = of("sellerCountry"), languages = of("language");
    const amount = first(form, (node) => node.tag === "input" && node.attrs.name === "amount");
    if (ticked.length > countries.length + languages.length || Number(amount?.attrs.value || 0) > 0
      || Object.entries(NO_LIMIT).some(([name, value]) => selects.has(name) && selects.get(name) !== value)) return null;
    const foil = selects.get("extra[isFoil]");
    return { countries, languages, conditions: condition === 7 ? [] : CODES.slice(0, condition), ...(foil === "Y" || foil === "N" ? { foil } : {}) };
  }

  // The filter the page itself says it used: { countries, languages, conditions } as Cardmarket's numbers
  // and codes. Empty lists: no filter. Null: the page does not say.
  function readFilter(root) {
    const field = first(root, (node) => node.tag === "input" && node.attrs.name === "filterSettings");
    if (!field) return readFilterForm(root);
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
    // On the page of one printing the rows name neither the product nor the set: the filter form and the heading do.
    const filterForm = first(root, (node) => node.attrs.id === "FilterForm");
    const pageProduct = first(filterForm, (node) => node.tag === "input" && node.attrs.name === "idProduct")?.attrs.value || "";
    const pageSet = /^\d+$/.test(pageProduct) ? words(first(heading, (node) => node.tag === "span")).replace(/\s+-\s+Singles$/i, "") : "";
    const offers = rows.map((row) => parseRow(row, { cardName, capturedAt })).map((offer) => offer.productId || !/^\d+$/.test(pageProduct) ? offer
      : { ...offer, productId: pageProduct, expansion: offer.expansion || pageSet });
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
