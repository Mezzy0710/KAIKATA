// Pure wants-list reader. Load cartforge-wants-parser.js first for its HTML tree.
// Only the desktop table is read: the mobile accordion repeats the same wants.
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
  const positiveInt = (value) => /^[1-9]\d*$/.test(String(value || "")) ? Number(value) : null;
  const listIdFrom = (url) => String(url || "").match(/\/Wants\/(\d+)(?:[/?#]|$)/)?.[1] || null;
  const fieldWarning = (warnings, label, value) => { if (value === null || value === "") warnings.push(`Missing or unparsed ${label}.`); };

  function ternary(cell, warnings, label) {
    const marker = first(cell, (node) => node.attrs?.name === "yes" || node.attrs?.name === "no");
    if (marker) return marker.attrs.name;
    const value = words(cell).toLowerCase();
    if (value === "any") return "any";
    if (value === "y" || value === "yes") return "yes";
    if (value === "n" || value === "no") return "no";
    warnings.push(`Missing or unparsed ${label}.`);
    return null;
  }

  function parseWant(row, index) {
    const warnings = [];
    const cell = (name) => first(row, (node) => node.tag === "td" && hasClass(node, name));
    const cells = (row.children || []).filter((node) => node.tag === "td");
    const nameCell = cell("name");
    const link = first(nameCell, (node) => node.tag === "a" && /\/(Cards|Products\/Singles)\//.test(node.attrs.href || ""));
    const href = link?.attrs.href || "";
    const productPath = /\/Products\/Singles\//.test(href) ? "product" : /\/Cards\//.test(href) ? "any" : null;
    const image = first(row, (node) => /product-images\.s3\.cardmarket\.com\/1\/\d+\/\d+\//.test(node.attrs?.["data-bs-title"] || ""));
    const imageMatch = image?.attrs["data-bs-title"].match(/\/1\/(\d+)\/(\d+)\//);
    const amountCell = cell("amount");
    const quantity = positiveInt(amountCell?.attrs["data-amount"] || words(amountCell));
    const idWant = first(row, (node) => node.attrs?.["data-id-want"])?.attrs["data-id-want"] ||
      first(row, (node) => node.tag === "input" && node.attrs?.name === "idWant")?.attrs.value || null;
    const expansionCell = cell("expansion");
    const expansion = productPath === "any" ? null : tooltip(first(expansionCell, (node) => Boolean(tooltip(node)))) || words(expansionCell) || null;
    const languageCell = cell("languages");
    const languages = all(languageCell, (node) => Boolean(tooltip(node))).map(tooltip).filter(Boolean);
    const languageAny = words(languageCell).toLowerCase() === "any";
    const conditionCell = cell("condition");
    const conditionNode = first(conditionCell, (node) => hasClass(node, "article-condition"));
    const minCondition = clean(words(first(conditionNode, (node) => hasClass(node, "badge")))) || null;
    const conditionName = tooltip(conditionNode) || null;
    const flags = cells.filter((node) => hasClass(node, "ternary-header"));
    const priceCell = cell("buyPrice");
    const priceText = clean(priceCell?.attrs["data-text"] ?? words(priceCell));
    const price = priceText === "0" || /^any$/i.test(priceText) ? null : parseEuro(priceText);
    const alarmCell = cell("mailAlert");
    const alarmText = words(alarmCell).toLowerCase();
    const emailAlarm = ["y", "yes"].includes(alarmText) ? true : ["n", "no"].includes(alarmText) ? false : null;
    const want = {
      idWant, cardName: words(link) || null, quantity,
      idProduct: imageMatch ? Number(imageMatch[2]) : null,
      idExpansion: imageMatch ? Number(imageMatch[1]) : null,
      productPath, pagePath: href.replace(/^https?:\/\/[^/]+\/[a-z]{2}\/[^/]+\//i, "").split(/[?#]/)[0] || null, // Cards/<name> or Products/Singles/<set>/<name>
      expansion, languages, languageAny, minCondition, conditionName,
      foil: ternary(flags[0], warnings, "foil"),
      signed: ternary(flags[1], warnings, "signed"),
      altered: ternary(flags[2], warnings, "altered"),
      buyPrice: price, emailAlarm, warnings
    };
    for (const key of ["idWant", "cardName", "quantity", "idProduct", "idExpansion", "productPath", "minCondition", "conditionName", "emailAlarm"]) fieldWarning(warnings, key, want[key]);
    if (productPath === "product") fieldWarning(warnings, "expansion", expansion);
    if (!languageAny && !languages.length) warnings.push("Missing or unparsed languages.");
    if (priceText && priceText !== "0" && !/^any$/i.test(priceText) && price === null) warnings.push("Unparsed Buy Price.");
    if (!priceText) warnings.push("Missing Buy Price restriction.");
    return { ...want, row: index + 1 };
  }

  // "Sellers with the Most Cards": professional sellers and how many copies of this list each one has,
  // without prices. Until the user presses "Load" on the page it holds a placeholder table, and
  // `loaded` stays false.
  function parseTopSellers(root) {
    const wrapper = first(root, (node) => node.attrs?.id === "SellersWithMostWantsWrapper");
    const table = first(wrapper, (node) => node.tag === "table" && node.attrs?.id !== "DummySellersTable");
    const body = first(table, (node) => node.tag === "tbody");
    const rows = all(body, (node) => node.tag === "tr");
    const sellers = [];
    for (const row of rows) {
      const nameLink = first(row, (node) => node.tag === "a" && /\/Users\/[^/?#]+$/.test(node.attrs.href || ""));
      const stockLink = first(row, (node) => node.tag === "a" && /\/Users\/[^/]+\/Offers\/Singles\?/.test(node.attrs.href || ""));
      const copies = positiveInt(words(stockLink));
      if (!nameLink || copies === null) continue;
      const labels = all(row, (node) => Boolean(tooltip(node))).map(tooltip);
      const percent = words(row).match(/\((\d+)\s*%\)/);
      sellers.push({
        sellerName: decodeURIComponent(nameLink.attrs.href.match(/\/Users\/([^/?#]+)$/)[1]),
        country: labels.map((label) => label.match(/^Item location:\s*(.+)$/i)?.[1]).find(Boolean) || "",
        sellerType: labels.find((label) => /^(powerseller|professional)$/i.test(label)) || "",
        copies, percent: percent ? Number(percent[1]) : null
      });
    }
    return { loaded: Boolean(table), sellers, unreadRows: rows.length - sellers.length };
  }

  function parseWantsList(html, pageUrl = "") {
    const root = parseHtml(html);
    const warnings = [];
    const sourceUrl = pageUrl || first(root, (node) => node.tag === "meta" && node.attrs.name === "kaikata-source-url")?.attrs.content || "";
    const id = listIdFrom(sourceUrl);
    const heading = first(root, (node) => node.tag === "h1");
    const name = words(heading) || null;
    const section = first(root, (node) => node.attrs?.id === "WantsListTable");
    const counts = words(first(section, (node) => node.tag === "h2")).match(/(\d+)\s+Wants\s*-\s*(\d+)\s+Cards/i);
    const count = counts ? Number(counts[1]) : null;
    const copies = counts ? Number(counts[2]) : null;
    const body = first(first(section, (node) => node.tag === "table"), (node) => node.tag === "tbody");
    const wants = all(body, (node) => node.tag === "tr").map(parseWant);
    const options = all(root, (node) => node.tag === "select" && ["move", "copy"].includes(node.attrs.name));
    const lists = new Map();
    if (id) lists.set(id, { id, name, wantCount: count, cardCount: copies });
    for (const select of options) {
      for (const option of all(select, (node) => node.tag === "option")) {
        const otherId = positiveInt(option.attrs.value);
        if (!otherId) continue;
        const key = String(otherId);
        const otherName = words(option);
        if (lists.has(key) && lists.get(key).name !== otherName) warnings.push(`Conflicting names for list ${key}.`);
        else lists.set(key, { id: key, name: otherName || null, wantCount: null, cardCount: null });
        if (!otherName) warnings.push(`Missing name for list ${key}.`);
      }
    }
    if (!id) warnings.push("Missing wants-list ID.");
    if (!name) warnings.push("Missing wants-list name.");
    if (count === null || copies === null) warnings.push("Missing wants-list counts.");
    if (!body) warnings.push("Missing wants table.");
    if (!options.length) warnings.push("Move/Copy list dropdowns missing; other lists cannot be discovered.");
    if (count !== null && wants.length !== count) warnings.push(`Want count mismatch: heading ${count}, rows ${wants.length}.`);
    const parsedCopies = wants.reduce((sum, want) => sum + (want.quantity || 0), 0);
    if (copies !== null && parsedCopies !== copies) warnings.push(`Card count mismatch: heading ${copies}, rows ${parsedCopies}.`);
    return { id, name, wantCount: count, cardCount: copies, lists: [...lists.values()], wants, topSellers: parseTopSellers(root), warnings };
  }

  globalThis.CartforgeWantsListParser = { parseWantsList };
})();
