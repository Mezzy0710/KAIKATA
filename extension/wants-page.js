// KAIKATA marks planned seller offers on every page of a seller's singles and observes Cardmarket's own
// DOM after a press, by the user or by cart-press-content.js. It presses nothing itself and makes no request.
// The panel's Apply screen asks it for one article at a time (KAIKATA_FIND_OFFER).
(() => {
  const PLAN_KEY = "cartforgeConfirmedPlanV3";
  const PROGRESS_KEY = "cartforgeAddProgressV1";
  const Additions = globalThis.CartforgeAdditions;
  if (!Additions) return;

  let plan = null;
  let progress = null;
  let pending = null;
  let timer = null;
  let pendingTimeout = null;
  const seller = decodeURIComponent(location.pathname.match(/\/Users\/([^/]+)\/Offers\/Singles/i)?.[1] || "").toLowerCase();
  // Articles the panel asked for on this page → copies of them already in the cart, and offers that got dearer.
  const asked = new Map();
  const tooDear = new Set();
  // Copies to add, and kept cards the panel asked for because they are not in the cart (yet).
  const planned = () => (plan?.rows || []).filter((row, index, rows) => row.articleId
    && (row.decision === "add" || (row.decision === "selected" && asked.has(String(row.articleId))
      && !rows.some((other) => other.decision === "add" && String(other.articleId) === String(row.articleId))))
    && String(row.sellerDisplayName || "").toLowerCase() === seller);
  const inCart = (row) => Number(progress?.quantities?.[String(row.articleId)] ?? asked.get(String(row.articleId))) || 0;
  const remaining = (row) => Math.max(0, Number(row.addQuantity || row.selectedQuantity || 1) - inCart(row));

  function draw() {
    const rows = planned();
    document.querySelectorAll("[data-cartforge-add]").forEach((pill) => pill.remove());
    for (const row of rows) {
      // The marks stand at the right end of the card's column, next to the price.
      const host = document.getElementById(`stockRow${row.articleId}`)?.querySelector(".col-sellerProductInfo");
      if (!host) continue;
      const added = inCart(row);
      if (added) pill(host, row, `In cart ×${added}`, false);
      if (remaining(row) && !tooDear.has(String(row.articleId))) pill(host, row, `Add ×${remaining(row)}`, true);
    }
  }

  function pill(host, row, label, selectable) {
    const node = document.createElement(selectable ? "button" : "span");
    node.setAttribute("data-cartforge-add", String(row.articleId));
    node.textContent = label;
    if (selectable) {
      node.type = "button";
      node.title = "Select this article for Cardmarket's Add to cart button";
      node.addEventListener("click", () => {
        const article = document.getElementById(`stockRow${row.articleId}`);
        const select = article?.querySelector(`select[name="amount[${row.articleId}]"]`);
        if (select) {
          const wanted = remaining(row);
          const available = [...select.options].map((option) => Number(option.value)).filter((value) => value <= wanted);
          if (available.length) select.value = String(Math.max(...available));
          select.dispatchEvent(new Event("change", { bubbles: true }));
        }
        const checkbox = article?.querySelector('input[type="checkbox"]');
        if (checkbox && !checkbox.checked) checkbox.click();
      });
    }
    // Text in Cardmarket's own color, so it reads on their light and dark pages; the frame marks the button.
    // It floats beside the column's content and changes nothing of Cardmarket's.
    Object.assign(node.style, {
      float: "right", marginLeft: "8px", marginRight: "4px", padding: "1px 10px", borderRadius: "6px",
      border: selectable ? "1px solid #D84A2B" : "1px solid transparent", background: "transparent", color: "inherit",
      fontSize: "12px", lineHeight: "20px", fontWeight: "600", fontFamily: "inherit", whiteSpace: "nowrap",
      cursor: selectable ? "pointer" : "default"
    });
    host.prepend(node);
  }

  function selectedRows(form) {
    const rows = planned();
    if (form.id === "BuyAllForm") return rows.filter((row) => {
      const article = document.getElementById(`stockRow${row.articleId}`);
      return article?.querySelector('input[type="checkbox"]')?.checked;
    }).map((row) => ({ articleId: String(row.articleId), quantity: selectedQuantity(row) }));
    const article = form.closest('[id^="stockRow"]');
    const row = rows.find((entry) => article?.id === `stockRow${entry.articleId}`);
    return row ? [{ articleId: String(row.articleId), quantity: selectedQuantity(row) }] : [];
  }

  function selectedQuantity(row) {
    if (!remaining(row)) return 0;
    const article = document.getElementById(`stockRow${row.articleId}`);
    const value = Number(article?.querySelector(`select[name="amount[${row.articleId}]"]`)?.value || 1);
    return Math.max(1, Math.min(remaining(row), value));
  }

  function start(form) {
    if (!plan || !form) return;
    const requested = selectedRows(form).filter((row) => row.quantity > 0);
    if (!requested.length) return;
    clearTimeout(pendingTimeout);
    pending = { before: Additions.snapshot(document), requested, credited: {} };
    pendingTimeout = setTimeout(() => { pending = null; }, 15000);
  }

  async function check() {
    if (!pending || !plan) return;
    const after = Additions.snapshot(document);
    const changes = Additions.confirmed(pending.before, after, pending.requested)
      .map((change) => ({ ...change, quantity: change.quantity - (pending.credited[change.articleId] || 0) }))
      .filter((change) => change.quantity > 0);
    if (!changes.length) return;
    for (const change of changes) pending.credited[change.articleId] = (pending.credited[change.articleId] || 0) + change.quantity;
    if (pending.requested.every((row) => pending.credited[row.articleId] >= row.quantity)) {
      pending = null;
      clearTimeout(pendingTimeout);
    }
    // Progress counts the copies in the cart, so it starts with those the panel knows of.
    for (const { articleId } of changes) {
      if (progress?.quantities?.[articleId] === undefined && asked.get(articleId)) {
        progress = { sessionId: plan.optimizationSessionId, quantities: { ...progress?.quantities, [articleId]: asked.get(articleId) } };
      }
    }
    progress = Additions.mergeProgress(progress, plan.optimizationSessionId, changes, planned());
    await chrome.storage.local.set({ [PROGRESS_KEY]: progress });
    draw();
  }

  document.addEventListener("submit", (event) => start(event.target.closest('form[data-ajax-action="ShoppingCart_Add_AddArticlesFromUserOffers"]')), true);
  document.addEventListener("click", (event) => {
    const button = event.target.closest('button[type="submit"]');
    if (button) start(button.closest('form[data-ajax-action="ShoppingCart_Add_AddArticlesFromUserOffers"]'));
  }, true);
  new MutationObserver(() => {
    if (!pending) return;
    clearTimeout(timer);
    timer = setTimeout(check, 120);
  }).observe(document.body, { childList: true, characterData: true, subtree: true });

  // "Show" in the panel: is this article here, at what price, and how many? Reads and marks, presses nothing.
  function findOffer({ articleId, sellerName, inCart: held, maxPrice }) {
    const refused = globalThis.CartforgeLanguage.refusal(location.href, document.documentElement.lang);
    if (refused) return refused;
    const Parser = globalThis.CartforgeWantsParser; // loaded with the stock scripts
    if (!Parser || String(sellerName || "").toLowerCase() !== seller) {
      return { ok: false, code: "wrong-page", error: "Cardmarket opened another page. Check that tab, then press again." };
    }
    const page = Parser.parseWantsPage(document.documentElement.outerHTML, location.href);
    if (page.isChallenge) {
      return { ok: false, code: "challenge", error: "Cardmarket shows a login or security check. Finish it in that tab, then press again." };
    }
    const found = page.offers.find((offer) => String(offer.idArticle) === String(articleId)) || null;
    if (found && (!Number.isFinite(found.price) || !Number.isInteger(found.available) || found.stockUnknown === true)) {
      return { ok: false, code: "unreadable", error: "The offer is on the page, but its price or quantity could not be read." };
    }
    const id = String(articleId);
    if (held > 0 || !asked.has(id)) asked.set(id, Number(held) || 0);
    if (found && found.price > maxPrice) tooDear.add(id); else tooDear.delete(id);
    draw();
    if (found) document.getElementById(`stockRow${id}`)?.scrollIntoView({ block: "center" });
    return {
      ok: true, pages: page.meta.pages || 1, cartCopies: Additions.snapshot(document).cartCount,
      offer: found && { price: found.price, available: found.available, condition: found.conditionCode || found.condition || "" }
    };
  }

  chrome.runtime?.onMessage?.addListener((message, _sender, sendResponse) => {
    if (message?.type !== "KAIKATA_FIND_OFFER") return false;
    // The plan may still be loading from storage when the panel asks right after the page opened.
    ready.then(() => {
      try { sendResponse(findOffer(message)); }
      catch { sendResponse({ ok: false, code: "page-changed", error: "The seller's page could not be read. Cardmarket may have changed it." }); }
    });
    return true;
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local") return;
    if (changes[PLAN_KEY]) {
      plan = changes[PLAN_KEY].newValue?.plan || null;
      pending = null;
      asked.clear();
      tooDear.clear();
      chrome.storage.local.get(PROGRESS_KEY, (stored) => {
        progress = stored[PROGRESS_KEY]?.sessionId === plan?.optimizationSessionId ? stored[PROGRESS_KEY] : null;
        draw();
      });
    }
    if (changes[PROGRESS_KEY]) {
      progress = changes[PROGRESS_KEY].newValue?.sessionId === plan?.optimizationSessionId ? changes[PROGRESS_KEY].newValue : null;
      draw();
    }
  });
  const ready = new Promise((resolve) => {
    chrome.storage.local.get([PLAN_KEY, PROGRESS_KEY], (stored) => {
      plan = stored[PLAN_KEY]?.plan || null;
      progress = stored[PROGRESS_KEY]?.sessionId === plan?.optimizationSessionId ? stored[PROGRESS_KEY] : null;
      draw();
      resolve();
    });
  });
})();
