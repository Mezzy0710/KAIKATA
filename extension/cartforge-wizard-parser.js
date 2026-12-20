// Pure Shopping Wizard results reader. Load cartforge-wants-parser.js first.
// Seller scope is exclusively .detailed-result-card; the buyer's profile elsewhere
// on a Cardmarket page can never become a seller.
(() => {
  const htmlParser = globalThis.CartforgeWantsParser;
  if (!htmlParser) throw new Error("CartforgeWantsParser must be loaded first");
  const { parseHtml, parseEuro } = htmlParser;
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
  const hasClass = (node, name) => (` ${node?.attrs?.class || ""} `).replace(/\s+/g, " ").includes(` ${name} `);
  const tooltip = (node) => clean(node?.attrs?.["data-bs-original-title"] || node?.attrs?.["aria-label"] || node?.attrs?.title);
  const cents = (value) => Math.round(value * 100);
  const number = (value) => /^\d+$/.test(String(value || "")) ? Number(value) : null;

  function definitionList(dl) {
    const values = {};
    let label = "";
    for (const child of dl?.children || []) {
      if (child.tag === "dt") label = words(child);
      if (child.tag === "dd" && label) values[label] = words(child);
    }
    return values;
  }

  function parseArticle(row, amounts) {
    const warnings = [];
    const cells = (row.children || []).filter((node) => node.tag === "td");
    const input = first(cells[0], (node) => node.attrs?.["data-id-article"] || /^checkboxArticle\[/.test(node.attrs?.name || ""));
    const idArticle = input?.attrs["data-id-article"] || input?.attrs.name?.match(/^checkboxArticle\[(\d+)\]$/)?.[1] || null;
    const quantity = number(idArticle && amounts.get(idArticle));
    const rowQuantity = number(words(cells[2]));
    const cardName = words(cells[3]) || null;
    const image = first(cells[1], (node) => /product-images\.s3\.cardmarket\.com\/1\/\d+\/\d+\//.test(node.attrs?.["data-bs-title"] || ""));
    const productIds = image?.attrs["data-bs-title"].match(/\/1\/(\d+)\/(\d+)\//);
    const expansion = tooltip(first(cells[4], (node) => Boolean(tooltip(node)))) || null;
    const language = tooltip(first(cells[5], (node) => Boolean(tooltip(node)))) || null;
    const conditionNode = first(cells[6], (node) => hasClass(node, "article-condition"));
    const condition = words(first(conditionNode, (node) => hasClass(node, "badge"))) || null;
    const conditionName = tooltip(conditionNode) || null;
    const extras = all(cells[7], (node) => Boolean(tooltip(node))).map(tooltip).filter(Boolean);
    const unitPrice = parseEuro(words(cells[8]));
    const article = {
      idArticle, idProduct: productIds ? Number(productIds[2]) : null,
      idExpansion: productIds ? Number(productIds[1]) : null,
      cardName, quantity, unitPrice, expansion, language, condition, conditionName,
      extras, foil: extras.some((value) => /\bfoil\b/i.test(value)), warnings
    };
    for (const key of ["idArticle", "idProduct", "cardName", "quantity", "unitPrice", "expansion", "language", "condition"]) {
      if (article[key] === null || article[key] === "") warnings.push(`Missing or unparsed ${key}.`);
    }
    if (quantity !== null && rowQuantity !== null && quantity !== rowQuantity) warnings.push(`Quantity mismatch for ${cardName || idArticle}: input ${quantity}, table ${rowQuantity}.`);
    if (rowQuantity === null) warnings.push(`Missing table quantity for ${cardName || idArticle || "article"}.`);
    return article;
  }

  function parseSeller(card, index) {
    const warnings = [];
    const sellerNode = first(card, (node) => hasClass(node, "seller-name"));
    const link = first(sellerNode, (node) => node.tag === "a" && /\/Users\/[^/?#]+/.test(node.attrs.href || ""));
    const sellerName = words(link) || null;
    const sellerPath = link?.attrs.href || null;
    const locationNode = first(card, (node) => /^Item location:\s*/i.test(node.attrs?.["aria-label"] || ""));
    const country = locationNode ? tooltip(locationNode).replace(/^Item location:\s*/i, "") || null : null;
    const summary = definitionList(first(card, (node) => node.tag === "dl"));
    const wantedArticles = number(summary["Wanted Articles"]);
    const articleValue = parseEuro(summary["Articles Value"]);
    const shipping = parseEuro(summary["Shipping Cost"]);
    const total = parseEuro(summary.Total);
    const amounts = new Map();
    for (const input of all(card, (node) => node.tag === "input" && /^amount\[\d+\]$/.test(node.attrs.name || ""))) {
      const id = input.attrs.name.match(/^amount\[(\d+)\]$/)[1];
      if (amounts.has(id)) warnings.push(`Duplicate amount input for article ${id}.`);
      amounts.set(id, input.attrs.value);
    }
    const table = first(card, (node) => node.tag === "table");
    const body = first(table, (node) => node.tag === "tbody");
    const rows = all(body || table, (node) => node.tag === "tr" && Boolean(first(node, (child) => child.tag === "td")));
    const articles = rows.map((row) => parseArticle(row, amounts));
    const seenIds = new Set(articles.map((article) => article.idArticle));
    for (const id of amounts.keys()) if (!seenIds.has(id)) warnings.push(`Amount input ${id} has no article row.`);
    for (const field of ["sellerName", "sellerPath", "country", "wantedArticles", "articleValue", "shipping", "total"]) {
      const value = { sellerName, sellerPath, country, wantedArticles, articleValue, shipping, total }[field];
      if (value === null || value === "") warnings.push(`Missing or unparsed ${field}.`);
    }
    if (!table) warnings.push("Missing seller article table.");
    if (wantedArticles !== null && wantedArticles !== articles.length) warnings.push(`Wanted Articles mismatch: summary ${wantedArticles}, rows ${articles.length}.`);
    if (articleValue !== null && shipping !== null && total !== null && Math.abs(cents(articleValue) + cents(shipping) - cents(total)) > 1) warnings.push("Seller total does not reconcile with article value and shipping.");
    const rowCents = articles.reduce((sum, article) => sum + (article.quantity === null || article.unitPrice === null ? 0 : article.quantity * cents(article.unitPrice)), 0);
    if (articleValue !== null && articles.every((article) => article.quantity !== null && article.unitPrice !== null) && Math.abs(rowCents - cents(articleValue)) > 1) warnings.push(`Article rows do not reconcile with seller article value.`);
    return { sellerName, sellerPath, country, wantedArticles, articleValue, shipping, total, articles, warnings, card: index + 1 };
  }

  function parseWizardResults(html) {
    const root = parseHtml(html);
    const warnings = [];
    const cards = all(root, (node) => hasClass(node, "detailed-result-card"));
    const sellers = cards.map(parseSeller);
    if (!cards.length) warnings.push("No detailed seller result cards found.");
    const summaryHeading = first(root, (node) => node.tag === "h2" && /results summary/i.test(words(node)));
    const summaryText = words(summaryHeading?.parent);
    const match = summaryText.match(/Wanted Articles\s+(\d+)\s+Articles Value\s+([\d.,]+)\s*€\s+Articles\s+(\d+)\s+Shipping Cost\s+([\d.,]+)\s*€\s+Shipments\s+(\d+)\s+Total\s+([\d.,]+)\s*€/i);
    const summary = match ? { wantedArticles: Number(match[1]), articleValue: parseEuro(match[2]), articles: Number(match[3]), shipping: parseEuro(match[4]), shipments: Number(match[5]), total: parseEuro(match[6]) } : null;
    if (!summary) warnings.push("Missing or unparsed Wizard results summary.");
    const totals = {
      articleValue: Math.round(sellers.reduce((sum, seller) => sum + (seller.articleValue === null ? 0 : cents(seller.articleValue)), 0)) / 100,
      shipping: Math.round(sellers.reduce((sum, seller) => sum + (seller.shipping === null ? 0 : cents(seller.shipping)), 0)) / 100,
      total: Math.round(sellers.reduce((sum, seller) => sum + (seller.total === null ? 0 : cents(seller.total)), 0)) / 100,
      articles: sellers.reduce((sum, seller) => sum + seller.articles.reduce((n, article) => n + (article.quantity || 0), 0), 0),
      shipments: sellers.length
    };
    if (summary) {
      for (const field of ["articleValue", "shipping", "total"]) if (Math.abs(cents(summary[field]) - cents(totals[field])) > 1) warnings.push(`Summary ${field} does not reconcile with seller cards.`);
      // The summary's Wanted Articles counts copies; each seller card's field counts
      // table rows. Compare the summary against the parsed quantities, not row count.
      if (summary.wantedArticles !== totals.articles) warnings.push(`Summary Wanted Articles (${summary.wantedArticles}) does not match ${totals.articles} parsed copies.`);
      for (const field of ["articles", "shipments"]) if (summary[field] !== totals[field]) warnings.push(`Summary ${field} do not reconcile with seller cards.`);
    }
    if (Math.abs(cents(totals.articleValue) + cents(totals.shipping) - cents(totals.total)) > 1) warnings.push("Wizard total does not reconcile with article value and shipping.");
    return { sellers, summary, totals, warnings };
  }

  globalThis.CartforgeWizardParser = { parseWizardResults };
})();
