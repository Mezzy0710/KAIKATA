// Adds local Watch with KAIKATA actions to product pages and the user's Wants list.
// It only reads visible page markup and stores an intent; the extension app validates and saves it.
(() => {
  const clean = (value) => String(value || "").replace(/\s+/g, " ").trim();
  const hasClass = (node, name) => (` ${node?.attrs?.class || ""} `).replace(/\s+/g, " ").includes(` ${name} `);

  function findAll(root, predicate, result = []) {
    if (!root || root.tag === "#text") return result;
    if (predicate(root)) result.push(root);
    for (const child of root.children || []) findAll(child, predicate, result);
    return result;
  }

  function textOf(node) {
    if (!node) return "";
    if (node.tag === "#text") return node.text;
    return (node.children || []).map(textOf).join(" ");
  }

  function wantRowFor(input) {
    for (let node = input?.parent; node && node.tag !== "#root"; node = node.parent) {
      if (node.tag === "tr" || hasClass(node, "accordion-item")) return node;
    }
    return null;
  }

  function insideWantsList(node) {
    for (let current = node; current; current = current.parent) {
      if (["WantsListTable", "MobileWantsList"].includes(current.attrs?.id)) return true;
    }
    return false;
  }

  function rowDetails(row) {
    const link = findAll(row, (node) => node.tag === "a" && /\/(?:Products|Cards)\//i.test(node.attrs?.href || ""))[0];
    if (!link) return null;
    const href = link.attrs.href || "";
    const exactProduct = /\/Products\//i.test(href);
    const cardName = clean(textOf(link));
    const imageIds = findAll(row, (node) => {
      const values = [node.attrs?.["data-bs-title"], node.attrs?.["data-bs-original-title"], node.attrs?.title, node.attrs?.["aria-label"]];
      return values.some((value) => /product-images\.s3\.cardmarket\.com\/1\/\d+\/\d+\//i.test(String(value || "")));
    }).flatMap((node) => [node.attrs?.["data-bs-title"], node.attrs?.["data-bs-original-title"], node.attrs?.title, node.attrs?.["aria-label"]]
      .map((value) => String(value || "").match(/product-images\.s3\.cardmarket\.com\/1\/(\d+)\/(\d+)\//i))
      .filter(Boolean));
    const directProductId = findAll(row, (node) => /^\d+$/.test(node.attrs?.["data-product-id"] || ""))[0]?.attrs["data-product-id"] || "";
    const directMetacardId = findAll(row, (node) => /^\d+$/.test(node.attrs?.["data-metacard-id"] || ""))[0]?.attrs["data-metacard-id"] || "";
    // The image path is /1/<idExpansion>/<idProduct>/. Its first number is the
    // expansion, never the metacard. An "Any expansion" row therefore only uses an
    // explicit data-metacard-id; otherwise it hands the image's idProduct to the app,
    // which resolves the metacard through the price guide.
    const printing = exactProduct
      ? { productId: directProductId || imageIds[0]?.[2] || "" }
      : (directMetacardId ? { metacardId: directMetacardId } : {});
    const lookupProductId = !exactProduct && !directMetacardId ? (imageIds[0]?.[2] || "") : "";
    return { href, cardName, printing, lookupProductId, expansion: expansionOf(row) };
  }

  function expansionOf(row) {
    const expansionNode = findAll(row, (node) => hasClass(node, "expansion-symbol"))[0];
    const expansion = clean(expansionNode?.attrs?.["data-bs-original-title"] || expansionNode?.attrs?.["data-bs-title"] || expansionNode?.attrs?.["aria-label"] || "");
    return expansion;
  }

  // Returns one logical want target even when Cardmarket renders desktop and
  // mobile copies of its row. `rows` contains every layout row to decorate.
  function findWatchTargets(root) {
    const grouped = new Map();
    const inputs = findAll(root, (node) => node.tag === "input" && Boolean(node.attrs?.["data-id-want"]));
    for (const input of inputs) {
      const row = wantRowFor(input);
      if (!row || !insideWantsList(row)) continue;
      const details = rowDetails(row);
      if (!details) continue;
      const idWant = input.attrs["data-id-want"] || "";
      const key = idWant ? `want:${idWant}` : `row:${details.href}:${details.cardName}`;
      if (!grouped.has(key)) grouped.set(key, { idWant: idWant || null, rows: [], details: [] });
      const group = grouped.get(key);
      if (!group.rows.includes(row)) group.rows.push(row);
      group.details.push(details);
    }

    const targets = [];
    const skipped = [];
    for (const group of grouped.values()) {
      const identities = new Map();
      for (const details of group.details) {
        const productId = details.printing.productId || "";
        const metacardId = details.printing.metacardId || "";
        if (productId) identities.set(`product:${productId}`, { productId });
        if (metacardId) identities.set(`metacard:${metacardId}`, { metacardId });
        if (details.lookupProductId) identities.set(`lookup:${details.lookupProductId}`, { lookupProductId: details.lookupProductId });
      }
      const cardName = group.details[0]?.cardName || "Card";
      if (identities.size !== 1) {
        skipped.push({
          idWant: group.idWant,
          cardName,
          rows: group.rows,
          reason: identities.size ? "Cardmarket showed conflicting product IDs for this want." : "Cardmarket product and expansion IDs are unavailable."
        });
        continue;
      }
      const identity = [...identities.values()][0];
      const details = group.details.find((entry) => entry.printing.productId === identity.productId
        && entry.printing.metacardId === identity.metacardId
        && (entry.lookupProductId || undefined) === identity.lookupProductId) || group.details[0];
      const expansion = group.details.map((entry) => entry.expansion).find(Boolean) || "";
      const { lookupProductId, ...printingIds } = identity;
      targets.push({
        idWant: group.idWant,
        href: details.href,
        cardName,
        printing: { ...printingIds, ...(expansion ? { expansion } : {}), name: cardName },
        ...(lookupProductId ? { lookupProductId } : {}),
        rows: group.rows
      });
    }
    return { targets, skipped };
  }

  function isSingleProductPage(pathname) {
    return /\/Products\/Singles\/[^/]+\/[^/]+\/?$/i.test(String(pathname || ""));
  }

  // Product detail pages often put idProduct only in the image URL, not a
  // data attribute or tooltip. Accept only Cardmarket's documented image path;
  // card names and URL slugs are never converted into guessed IDs.
  function productIdFromEvidence({ imageUrls = [] } = {}) {
    const ids = new Set();
    for (const value of imageUrls) {
      const match = String(value || "").match(/product-images\.s3\.cardmarket\.com\/1\/\d+\/(\d+)(?:\/|\?|$)/i);
      if (match) ids.add(match[1]);
    }
    return ids.size === 1 ? [...ids][0] : "";
  }

  function productImageBlockFor(heading) {
    const main = heading?.closest?.("main");
    // Cardmarket's single-product page keeps its hero image in this column.
    // Fail closed if that page structure is absent; searching all of <main>
    // would mix in other printings from the versions list.
    return main?.querySelector?.("#mainContent > #image") || null;
  }

  globalThis.KaikataWatchActions = Object.freeze({ findWatchTargets, isSingleProductPage, productIdFromEvidence, productImageBlockFor });
  if (!globalThis.document || !globalThis.location || globalThis.__kaikataWatchActionsInstalled) return;
  globalThis.__kaikataWatchActionsInstalled = true;

  const INTENT_KEY = "kaikataWatchIntentV1";
  const productIdFrom = (node) => {
    const images = [...(node?.querySelectorAll?.("img, [data-bs-title], [data-bs-original-title]") || [])];
    const imageUrls = images.flatMap((image) => [
      image.getAttribute?.("src"), image.getAttribute?.("data-src"), image.getAttribute?.("data-original"),
      image.getAttribute?.("srcset"), image.getAttribute?.("data-bs-title"), image.getAttribute?.("data-bs-original-title")
    ]).filter(Boolean);
    return globalThis.KaikataWatchActions.productIdFromEvidence({ imageUrls });
  };

  function buttonHost(row) {
    if (row.querySelector?.(".accordion-header")) return row.querySelector(".accordion-header");
    const link = row.querySelector?.("a[href*='/Products/'], a[href*='/Cards/']");
    return link?.closest?.("td") || row;
  }

  function buttonFor(row, source, cardName, printing, lookupProductId = "") {
    const host = buttonHost(row);
    if (host.querySelector?.(":scope > .kaikata-watch-button")) return;
    const button = document.createElement("button");
    button.type = "button"; button.className = "kaikata-watch-button"; button.textContent = "Watch with KAIKATA";
    button.setAttribute("aria-label", `Watch ${cardName} with KAIKATA`);
    button.style.cssText = "margin:6px 0;padding:6px 10px;border:1px solid #a7482f;border-radius:6px;background:#fff9ef;color:#522618;font:600 12px/1.3 system-ui;cursor:pointer;";
    button.addEventListener("click", async () => {
      button.disabled = true; button.textContent = "Opening KAIKATA…";
      try {
        await chrome.storage.local.set({ [INTENT_KEY]: {
          cardName, printing: { ...printing, name: cardName }, finish: "nonfoil", quantity: 1, source,
          ...(lookupProductId ? { lookupProductId } : {})
        } });
        await chrome.runtime.sendMessage({ type: "KAIKATA_OPEN_WATCHLIST" });
        button.textContent = "Continue in KAIKATA";
      } catch {
        button.disabled = false; button.textContent = "Watch with KAIKATA";
      }
    });
    host.append(button);
  }

  function reasonFor(row, reason) {
    const host = buttonHost(row);
    if (host.querySelector?.(":scope > .kaikata-watch-unavailable")) return;
    const note = document.createElement("span");
    note.className = "kaikata-watch-unavailable";
    note.textContent = reason || "Watch unavailable: Cardmarket did not expose a product ID. Open this card's product page and try again.";
    note.title = reason;
    note.setAttribute("aria-label", reason);
    note.style.cssText = "display:block;margin:4px 0;color:#666;font:11px/1.3 system-ui;";
    host.append(note);
  }

  function liveWantRows(idWant) {
    const rows = [];
    for (const input of document.querySelectorAll("input[data-id-want]")) {
      if (input.getAttribute("data-id-want") !== idWant) continue;
      const row = input.closest("tr, .accordion-item");
      const container = input.closest("#WantsListTable, #MobileWantsList");
      if (row && container && !rows.includes(row)) rows.push(row);
    }
    return rows;
  }

  function scanWants() {
    // Parse only the wants containers, not the whole document.
    const containers = [...document.querySelectorAll("#WantsListTable, #MobileWantsList")];
    if (!containers.length) return;
    const root = CartforgeWantsParser.parseHtml(containers.map((node) => node.outerHTML).join(""));
    const { targets, skipped } = findWatchTargets(root);
    for (const target of targets) {
      for (const row of liveWantRows(target.idWant)) buttonFor(row, "wants", target.cardName, target.printing, target.lookupProductId);
    }
    for (const entry of skipped) {
      for (const row of liveWantRows(entry.idWant)) reasonFor(row, entry.reason);
    }
  }

  function scanProduct() {
    if (!isSingleProductPage(location.pathname)) return;
    const heading = document.querySelector("main h1, h1");
    const imageBlock = globalThis.KaikataWatchActions.productImageBlockFor(heading);
    const productId = productIdFrom(imageBlock);
    const cardName = heading?.textContent.trim().replace(/\s+/g, " ") || "Cardmarket product";
    if (!productId) {
      reasonFor(heading?.parentElement || document.querySelector("main") || document.body, "Watch unavailable: Cardmarket product ID was not found on this page. Reload the product page, or add this card manually in KAIKATA using a verified product ID.");
      return;
    }
    const expansion = [...document.querySelectorAll(".breadcrumb-item")].map((item) => item.textContent.trim()).filter(Boolean).at(-2) || "";
    const host = heading?.parentElement || document.querySelector("main") || document.body;
    buttonFor(host, "product", cardName, { productId, ...(expansion ? { expansion } : {}) });
  }

  function scan() {
    if (/\/Wants\//i.test(location.pathname)) {
      scanWants();
      return;
    }
    if (/\/Products\//i.test(location.pathname)) scanProduct();
  }

  scan();
  // Trailing debounce: rescan 200 ms after the last DOM mutation.
  let scanTimer = null;
  new MutationObserver(() => {
    clearTimeout(scanTimer);
    scanTimer = setTimeout(() => {
      scanTimer = null;
      scan();
    }, 200);
  }).observe(document.documentElement, { childList: true, subtree: true });
})();
