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

  // A single-product page names its own idProduct in the hidden "idProduct" fields of its
  // offer filter and "load more" forms. The image slideshow beside the title also shows the
  // previous and next products of the expansion, so images are never used. Every field must
  // agree; anything else leaves the Watch action unavailable. Names and slugs are never IDs.
  function productIdFromFields(values = []) {
    const ids = new Set();
    for (const value of values) {
      const id = String(value ?? "").trim();
      if (!/^[1-9]\d*$/.test(id)) return "";
      ids.add(id);
    }
    return ids.size === 1 ? [...ids][0] : "";
  }

  // The wordmark, small version (the same letters as in the side panel's header).
  const WORDMARK = "M0 100L0 0L17 0L17 100ZM28 28.02L62.18 0L89 0L28 50ZM28 50L89 100L62.18 100L28 71.98ZM119 100L151.5 15.34L160.61 39.06L137.21 100ZM175.6 0L214 100L195.79 100L157.4 0ZM258 100L258 0L275 0L275 100ZM321 100L321 0L338 0L338 100ZM349 28.02L383.18 0L410 0L349 50ZM349 50L410 100L383.18 100L349 71.98ZM440 100L472.5 15.34L481.61 39.06L458.21 100ZM496.6 0L535 100L516.79 100L478.4 0ZM563 0L641 0L641 17L563 17ZM593.5 100L593.5 28L610.5 28L610.5 100ZM669 100L701.5 15.34L710.61 39.06L687.21 100ZM725.6 0L764 100L745.79 100L707.4 0Z";

  // On the wants list all buttons stand in one vertical line: at the right end of the Card cell, or, without
  // room for that, on their own line under the name. Set in code, because the cell itself is Cardmarket's.
  function placeInCell(cell, button, wide) {
    Object.assign(cell.style, { position: wide ? "relative" : "", minWidth: wide ? "370px" : "" });
    // Cardmarket's own padding class says !important.
    if (wide) cell.style.setProperty("padding-right", "194px", "important"); else cell.style.removeProperty("padding-right");
    Object.assign(button.style, { width: "174px" }, wide
      ? { position: "absolute", right: "8px", top: "50%", transform: "translateY(-50%)", margin: "0", display: "flex" }
      : { position: "", right: "", top: "", transform: "", margin: "6px 0", display: "flex" });
  }

  globalThis.KaikataWatchActions = Object.freeze({ findWatchTargets, isSingleProductPage, productIdFromFields, placeInCell });
  if (!globalThis.document || !globalThis.location || globalThis.__kaikataWatchActionsInstalled) return;
  // A card name in another language would be watched under a name that never matches.
  if (globalThis.CartforgeLanguage.refusal(location.href, document.documentElement.lang)) return;
  globalThis.__kaikataWatchActionsInstalled = true;

  const INTENT_KEY = "kaikataWatchIntentV1";
  // Below this the table has no room to spare (it is replaced by Cardmarket's phone list below 992 px).
  const wideWindow = globalThis.matchMedia?.("(min-width: 1200px)");
  wideWindow?.addEventListener?.("change", () => {
    for (const button of document.querySelectorAll("td > .kaikata-watch-button")) placeInCell(button.parentElement, button, wideWindow.matches);
  });
  const productIdFromPage = (scope) => globalThis.KaikataWatchActions.productIdFromFields(
    [...(scope?.querySelectorAll?.("input[name='idProduct']") || [])].map((input) => input.value ?? input.getAttribute?.("value"))
  );

  function buttonHost(row) {
    if (row.querySelector?.(".accordion-header")) return row.querySelector(".accordion-header");
    const link = row.querySelector?.("a[href*='/Products/'], a[href*='/Cards/']");
    return link?.closest?.("td") || row;
  }

  // "Watch with KAIKATA", with KAIKATA drawn as the wordmark. The word stays in the text for screen readers.
  function labelButton(button, before) {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    for (const [name, value] of [["viewBox", "0 0 764 100"], ["width", "76"], ["height", "10"], ["fill", "currentColor"], ["aria-hidden", "true"]]) svg.setAttribute(name, value);
    const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    path.setAttribute("d", WORDMARK);
    svg.append(path);
    const word = document.createElement("span");
    word.textContent = " KAIKATA";
    word.style.cssText = "position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%%);white-space:nowrap;";
    const text = document.createElement("span");
    text.textContent = before;
    button.replaceChildren(text, svg, word);
  }

  function buttonFor(row, source, cardName, printing, lookupProductId = "") {
    const host = buttonHost(row);
    if (host.querySelector?.(":scope > .kaikata-watch-button")) return;
    const button = document.createElement("button");
    button.type = "button"; button.className = "kaikata-watch-button"; labelButton(button, "Watch with");
    button.setAttribute("aria-label", `Watch ${cardName} with KAIKATA`);
    button.style.cssText = "display:inline-flex;align-items:center;justify-content:center;flex-wrap:wrap;column-gap:6px;margin:6px 0;padding:6px 10px;border:1px solid #c23f22;border-radius:6px;background:#c23f22;color:#fff;font:600 12px/1.3 system-ui;cursor:pointer;";
    button.addEventListener("click", async () => {
      button.disabled = true; button.textContent = "Opening KAIKATA…";
      try {
        await chrome.storage.local.set({ [INTENT_KEY]: {
          cardName, printing: { ...printing, name: cardName }, finish: "nonfoil", quantity: 1, source,
          ...(lookupProductId ? { lookupProductId } : {})
        } });
        const opened = await chrome.runtime.sendMessage({ type: "KAIKATA_OPEN_WATCHLIST" });
        if (opened?.ok) labelButton(button, "Continue in");
        else button.textContent = "Saved. Click the KAIKATA icon";
      } catch {
        button.disabled = false; labelButton(button, "Watch with");
      }
    });
    if (host.tagName === "TD") placeInCell(host, button, wideWindow?.matches === true);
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
    const productId = productIdFromPage(document.querySelector("main") || document);
    // The name of the set stands in a span inside the heading.
    const ownText = [...(heading?.childNodes || [])].filter((node) => node.nodeType === 3).map((node) => node.textContent).join(" ");
    const cardName = clean(ownText) || clean(heading?.textContent) || "Cardmarket product";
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
