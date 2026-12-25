(() => {
  const STORAGE_KEY = "cartforgeConfirmedPlanV3";
  // How this cart compares with the confirmed plan, for the panel's Apply step.
  const CHECK_PROGRESS_KEY = "cartforgeCheckProgressV1";
  // Cards added in another tab since then are not on this page yet (cartRecord in src/plan-progress.mjs).
  const PAGE_LOADED_AT = new Date(globalThis.performance?.timeOrigin || Date.now()).toISOString();
  const MARK_SELECTOR = "[data-cartforge-mark]";
  const Matching = globalThis.CartforgeMatching;
  // Finds a seller's wants link (cartforge-wants-flow.js); the cart is read without it, too.
  const Flow = globalThis.CartforgeWantsFlow;
  // Anchor check for the cart markup (cartforge-page-health.js): changed page → no partial data.
  const Health = globalThis.CartforgePageHealth;
  // Set to true in the browser console to log per-seller extraction diagnostics.
  const CARTFORGE_DEBUG = false;

  // Not in English: nothing of this page is read, marked or stored. The side panel is told why.
  const refused = globalThis.CartforgeLanguage.refusal(location.href, document.documentElement.lang);
  if (refused) {
    chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
      if (message?.type === "KAIKATA_READ_CART" || message?.type === "KAIKATA_CHECK_CART") sendResponse(refused);
      return false;
    });
    return;
  }

  // Marks the rows of a confirmed plan. Without a plan nothing is added to the page.
  try {
    chrome.storage.local.get([STORAGE_KEY], (result) => {
      const plan = result && result[STORAGE_KEY]?.plan;
      if (plan && Array.isArray(plan.sellers) && plan.sellers.length > 0) renderPlanOverlay(plan);
    });
  } catch {
    // Storage unavailable: the page stays as it is.
  }

  // A plan confirmed in the KAIKATA side panel arrives while this page is open: show the marks
  // right away instead of waiting for a reload. A different plan replacing a live overlay
  // reloads the page (the old overlay's observers belong to the old plan). A plan that was
  // cleared takes its marks with it.
  let overlayPlanId = null;
  let overlayObserver = null;
  let publishedCheck = "";
  try {
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== "local" || !changes[STORAGE_KEY]) return;
      const plan = changes[STORAGE_KEY].newValue?.plan;
      if (!plan && overlayPlanId !== null) {
        clearPlanOverlay();
        return;
      }
      if (!plan || !Array.isArray(plan.sellers) || plan.sellers.length === 0) return;
      if (overlayPlanId === (plan.optimizationSessionId || "")) return;
      // A plan made while part of an older one was in the cart brings along what KAIKATA knows (plan-hold.mjs).
      // A page opened before that would answer with less, so it is loaded again.
      const known = changes[CHECK_PROGRESS_KEY]?.newValue;
      const outdated = known?.carried === true && Date.parse(known.loadedAt) > Date.parse(PAGE_LOADED_AT);
      if (overlayPlanId !== null || outdated) {
        location.reload();
        return;
      }
      renderPlanOverlay(plan);
    });
  } catch {
    // Storage events unavailable: a reload picks the plan up.
  }

  // The KAIKATA side panel asks the active cart tab for its cart (backlog S3.2). Reading is
  // local to this page; the panel never fetches Cardmarket itself.
  try {
    chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
      // Check step: compare this page with the confirmed plan, nothing is imported.
      if (message?.type === "KAIKATA_CHECK_CART") {
        const plan = message.plan;
        if (!Matching || !Array.isArray(plan?.rows)) {
          sendResponse({ ok: false, code: "no-plan", error: "The cart could not be compared with the plan. Reload the cart page and try again." });
          return false;
        }
        const progress = readCheckProgress(plan);
        publishCheckProgress(progress);
        sendResponse({ ok: true, progress: { ...progress, loadedAt: PAGE_LOADED_AT, updatedAt: new Date().toISOString() } });
        return false;
      }
      if (!message || message.type !== "KAIKATA_READ_CART") return false;
      const payload = extractCartPayload(document);
      if (payload.health && payload.health.ok === false) {
        sendResponse({ ok: false, code: "page-changed", error: payload.warnings[0], health: payload.health });
      } else if (!payload.sellers.length || countItems(payload) === 0) {
        sendResponse({ ok: false, code: "empty", error: "No cart items detected on this page." });
      } else {
        sendResponse({ ok: true, payload });
      }
      return false;
    });
  } catch {
    // Messaging unavailable: the marks still work.
  }

  // ── Shared UI helpers ─────────────────────────────────────────────────────

  function css(el, styles) {
    Object.assign(el.style, styles);
  }

  // ── Plan overlay ──────────────────────────────────────────────────────────

  function renderPlanOverlay(plan) {
    overlayPlanId = plan?.optimizationSessionId || "";
    const start = () => {
      refreshOverlay(plan);
      observeCartMutations(plan);
    };
    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", start);
    } else {
      start();
    }
  }

  function observeCartMutations(plan) {
    let debounceTimer = null;
    const observer = new MutationObserver(() => {
      clearTimeout(debounceTimer);
      debounceTimer = setTimeout(() => refreshOverlay(plan), 150);
    });
    observer.observe(document.body, { childList: true, subtree: true });
    overlayObserver = { disconnect() { clearTimeout(debounceTimer); observer.disconnect(); } };
  }

  // Removes the marks and badges of the plan. Nothing on the page itself changes.
  function clearPlanOverlay() {
    overlayObserver?.disconnect();
    overlayObserver = null;
    overlayPlanId = null;
    publishedCheck = "";
    removeAllRowMarks();
    document.querySelectorAll("[data-cartforge-badge]").forEach((el) => el.remove());
    document.querySelectorAll("[data-cartforge-accordion]").forEach((el) => el.remove());
    document.querySelectorAll("[data-cartforge-section]").forEach((el) => el.removeAttribute("data-cartforge-section"));
  }

  function readSellers() {
    return findSellerSections(document).map((section, sellerIndex) => ({
      name: extractSellerNameFromSection(section, visibleText(section)),
      parcel: Matching.parcelCosts(visibleText(section)),
      items: findItemRows(section).map((row, rowIndex) => extractItem(row, sellerIndex, rowIndex))
    }));
  }

  const cartHealth = () => (Health ? Health.checkCartHealth(Health.countCartAnchors(document)) : null);

  // The cart as it is on the page now, matched with the plan. cartCount: what the page's header says, null when
  // there is none. It tells an empty cart from a login page.
  function readCheckProgress(plan) {
    const health = cartHealth(), header = document.querySelector("#cart");
    const cartCount = header ? Number(header.querySelector(".main-nav-badge")?.textContent.trim()) || 0 : null;
    return { ...Matching.buildCheckProgress(plan, { health, sellers: health?.ok === false ? [] : readSellers() }), cartCount };
  }

  // For cart-press-content.js, which removes what the plan drops.
  globalThis.KaikataCartPage = {
    read(plan) {
      const health = cartHealth();
      if (health?.ok === false) return { ok: false, error: health.message };
      if (health?.empty && !document.querySelector("#cart")) return { ok: false, error: "The cart page could not be read." };
      return { ok: true, ...Matching.planRemovals(plan, readSellers()) };
    }
  };

  // Written only when it changed: every page mutation runs a marking pass.
  function publishCheckProgress(progress) {
    const signature = JSON.stringify(progress);
    if (signature === publishedCheck) return;
    publishedCheck = signature;
    try {
      chrome.storage.local.set({ [CHECK_PROGRESS_KEY]: { ...progress, loadedAt: PAGE_LOADED_AT, updatedAt: new Date().toISOString() } });
    } catch {
      publishedCheck = ""; // Storage unavailable: the next pass tries again.
    }
  }

  // One marking pass. Idempotent: it only touches the DOM when a mark changes, so the
  // MutationObserver settles after Cardmarket re-renders.
  function refreshOverlay(plan) {
    if (overlayPlanId === null) return; // cleared meanwhile
    findAndBadgeSellerSections(plan);
    if (!Matching) {
      return; // cartforge-matching.js failed to load: keep the seller badges only.
    }
    const planSellers = new Map(plan.sellers.map((seller) => [seller.sellerIndex, seller]));
    document.querySelectorAll("[data-cartforge-section]").forEach((section) => {
      const planSeller = planSellers.get(Number(section.getAttribute("data-cartforge-section")));
      if (planSeller) markSectionRows(section, planSeller, (plan.rows || []).filter((row) => row.sellerIndex === planSeller.sellerIndex));
    });
    publishCheckProgress(readCheckProgress(plan));
  }

  function findAndBadgeSellerSections(plan) {
    // Build lookup structures from the plan
    const planByName = new Map(
      plan.sellers.map((s) => [normalizeName(s.sellerDisplayName), s])
    );
    const rowsBySeller = new Map(plan.sellers.map((s) => [s.sellerIndex, []]));
    for (const row of plan.rows || []) {
      const bucket = rowsBySeller.get(row.sellerIndex);
      if (bucket) {
        bucket.push(row);
      }
    }

    const sections = findSellerSections(document);
    for (const section of sections) {
      // Cardmarket may re-render a section's contents in place: re-badge when the badge is gone.
      if (section.hasAttribute("data-cartforge-section") && section.querySelector("[data-cartforge-badge]")) {
        continue;
      }

      const text = visibleText(section);
      const sectionName = extractSellerNameFromSection(section, text);
      const planSeller = matchPlanSeller(sectionName, planByName);
      if (!planSeller) {
        continue;
      }

      section.setAttribute("data-cartforge-section", String(planSeller.sellerIndex));

      const rows = rowsBySeller.get(planSeller.sellerIndex) || [];
      const visibleRows = rows.filter(
        (r) => r.decision === "selected" || r.decision === "add" || r.decision === "manual_review"
      );

      const badgeEl = createSellerBadge(planSeller, visibleRows);
      section.insertBefore(badgeEl, section.firstChild);
    }
  }

  // ── Row marks ─────────────────────────────────────────────────────────────

  const MARK_STYLES = {
    keep: { background: "#4F7A5A", color: "#FFFFFF", border: "1px solid #4F7A5A" },
    remove: { background: "#9F2D24", color: "#FFFFFF", border: "1px solid #9F2D24" },
    reduce: { background: "#C8872E", color: "#1C1A17", border: "1px solid #C8872E" },
    review: { background: "#FFFFFF", color: "#8A5A14", border: "1.5px solid #C8872E" },
    unmatched: { background: "#E4DDD2", color: "#4A4038", border: "1px solid #CFC5B6" }
  };
  const CARD_NAME_SELECTOR = "a[href*='/Products/Singles/'], a[href*='/Magic/Products/'], [data-card-name], .card-name, .product-name";

  function markSectionRows(section, planSeller, planRows) {
    const rowEls = findItemRows(section);
    const items = rowEls.map((row, rowIndex) => extractItem(row, planSeller.sellerIndex, rowIndex));
    const matches = Matching.matchRowsToPlan(items, planRows, { sellerDecision: planSeller.decision });
    const current = new Set();
    rowEls.forEach((row, index) => {
      current.add(applyRowMark(row, matches[index]));
    });
    // A mark whose row is no longer a chosen item row (re-render, nested row switch)
    // is removed, so a row never carries two marks.
    section.querySelectorAll('[data-cartforge-mark="row"]').forEach((mark) => {
      if (!current.has(mark)) {
        restoreRowStyle(mark.closest("[data-cartforge-row]"));
        mark.remove();
      }
    });
  }

  function markHost(row) {
    return row.matches("tr") ? row.querySelector("td, th") || row : row;
  }

  function applyRowMark(row, match) {
    const host = markHost(row);
    let mark = [...host.children].find((child) => child.getAttribute("data-cartforge-mark") === "row");
    const label = Matching.markLabel(match);
    const qty = String(match.cartQty || 1);
    const title = match.status !== "unmatched" ? ""
      : match.otherPrinting ? `Another printing. Your KAIKATA plan buys ${Matching.printingOf(match.otherPrinting) || "a different one"} here.`
        : "Not found in your KAIKATA plan. Leave it as is and check manually.";
    if (!mark) {
      mark = document.createElement("span");
      mark.setAttribute("data-cartforge-mark", "row");
      mark.className = "cartforge-row-mark";
      css(mark, {
        display: "inline-block",
        marginRight: "6px",
        padding: "1px 7px",
        borderRadius: "999px",
        fontFamily: "'Geist',-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif",
        fontSize: "10.5px",
        fontWeight: "700",
        letterSpacing: ".04em",
        lineHeight: "1.6",
        verticalAlign: "middle",
        whiteSpace: "nowrap"
      });
      host.prepend(mark);
    }
    if (mark.getAttribute("data-cartforge-status") !== match.status || mark.textContent !== label || mark.getAttribute("data-cartforge-qty") !== qty || mark.title !== title) {
      mark.textContent = label;
      mark.setAttribute("data-cartforge-status", match.status);
      mark.setAttribute("data-cartforge-qty", qty);
      mark.title = title;
      css(mark, MARK_STYLES[match.status] || MARK_STYLES.unmatched);
    }
    row.setAttribute("data-cartforge-row", match.status);
    if (match.status === "remove") {
      dimRow(row, mark);
    } else {
      restoreRowStyle(row);
      row.setAttribute("data-cartforge-row", match.status);
    }
    return mark;
  }

  // Dims the row's content but not the REMOVE pill itself (opacity on the row would
  // fade the pill too): every element beside the pill's ancestor chain is dimmed.
  function dimRow(row, mark) {
    const dim = (element) => {
      if (!element.hasAttribute("data-cartforge-orig-opacity")) {
        element.setAttribute("data-cartforge-orig-opacity", element.style.opacity || "");
        element.style.opacity = "0.55";
      }
    };
    const walk = (container) => {
      [...container.children].forEach((child) => {
        if (child === mark) return;
        if (child.contains(mark)) walk(child);
        else dim(child);
      });
    };
    walk(row);
    const nameEl = row.querySelector(CARD_NAME_SELECTOR);
    if (nameEl && !nameEl.hasAttribute("data-cartforge-orig-decoration")) {
      nameEl.setAttribute("data-cartforge-orig-decoration", nameEl.style.textDecoration || "");
      nameEl.style.textDecoration = "line-through";
    }
  }

  function restoreRowStyle(row) {
    if (!row) return;
    row.querySelectorAll("[data-cartforge-orig-opacity]").forEach((el) => {
      el.style.opacity = el.getAttribute("data-cartforge-orig-opacity");
      el.removeAttribute("data-cartforge-orig-opacity");
    });
    row.querySelectorAll("[data-cartforge-orig-decoration]").forEach((el) => {
      el.style.textDecoration = el.getAttribute("data-cartforge-orig-decoration");
      el.removeAttribute("data-cartforge-orig-decoration");
    });
    row.removeAttribute("data-cartforge-row");
  }

  function removeAllRowMarks() {
    document.querySelectorAll("[data-cartforge-row]").forEach(restoreRowStyle);
    document.querySelectorAll('[data-cartforge-mark="row"]').forEach((mark) => mark.remove());
  }

  function matchPlanSeller(sectionName, planByName) {
    if (!sectionName) {
      return null;
    }
    const normalized = normalizeName(sectionName);
    if (planByName.has(normalized)) {
      return planByName.get(normalized);
    }
    // Partial match fallback
    for (const [planName, seller] of planByName) {
      if (planName.includes(normalized) || normalized.includes(planName)) {
        return seller;
      }
    }
    return null;
  }

  function createSellerBadge(planSeller, rows) {
    const { decision } = planSeller;
    const isKeep = decision === "keep";
    const isReview = decision === "manual_review";

    const wrapper = document.createElement("div");
    wrapper.setAttribute("data-cartforge-badge", String(planSeller.sellerIndex));
    css(wrapper, {
      margin: "8px 0",
      fontFamily: "'Geist',-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif"
    });

    const badge = document.createElement("div");
    badge.setAttribute("data-cartforge-mark", "badge");
    css(badge, {
      display: "inline-flex",
      alignItems: "center",
      gap: "6px",
      padding: "6px 14px",
      borderRadius: "999px",
      fontSize: "13px",
      fontWeight: "700",
      letterSpacing: ".02em",
      userSelect: "none",
      ...(isKeep
        ? { background: "#4F7A5A", color: "#FFFFFF", border: "none", cursor: "pointer", boxShadow: "0 2px 6px rgba(79,122,90,0.35)" }
        : isReview
          ? { background: "rgba(200,135,46,0.12)", color: "#C8872E", border: "1.5px solid rgba(200,135,46,0.35)", cursor: "default" }
          : { background: "rgba(159,45,36,0.10)", color: "#9F2D24", border: "1.5px solid rgba(159,45,36,0.25)", cursor: "default" })
    });

    const icon = document.createElement("span");
    icon.textContent = isKeep ? "✓" : isReview ? "⚠" : "✗";

    const label = document.createElement("span");
    label.textContent = isKeep ? "Keep" : isReview ? "Review" : "Skip";

    badge.append(icon, label);

    if (isKeep) {
      const chevron = document.createElement("span");
      chevron.textContent = "▾";
      css(chevron, { fontSize: "11px", display: "inline-block", transition: "transform .2s" });
      badge.append(chevron);

      const accordion = createCardAccordion(rows, planSeller.sellerIndex);
      wrapper.append(badge, accordion);

      let open = false;
      badge.addEventListener("click", () => {
        open = !open;
        accordion.style.display = open ? "block" : "none";
        chevron.style.transform = open ? "rotate(180deg)" : "";
      });
    } else {
      wrapper.append(badge);
    }

    return wrapper;
  }

  function createCardAccordion(rows, sellerIndex) {
    const container = document.createElement("div");
    container.setAttribute("data-cartforge-accordion", String(sellerIndex));
    container.style.display = "none";
    css(container, {
      marginTop: "6px",
      borderRadius: "8px",
      border: "1px solid #DED3C2",
      background: "#F7F1E6",
      overflow: "hidden",
      fontFamily: "'Geist',-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif",
      fontSize: "12px",
      color: "#6E6257"
    });

    if (rows.length === 0) {
      const empty = document.createElement("div");
      empty.textContent = "No cards to show.";
      css(empty, { padding: "8px 12px", color: "#A89D8F" });
      container.append(empty);
      return container;
    }

    rows.forEach((row, i) => {
      const rowEl = document.createElement("div");
      css(rowEl, {
        padding: "7px 12px",
        display: "flex",
        justifyContent: "space-between",
        alignItems: "flex-start",
        gap: "8px",
        ...(i < rows.length - 1 ? { borderBottom: "1px solid #DED3C2" } : {})
      });

      // Left: card name + meta
      const left = document.createElement("div");
      css(left, { flex: "1", minWidth: "0" });

      const nameEl = document.createElement("div");
      nameEl.textContent = row.cardName || "(unknown)";
      css(nameEl, {
        fontWeight: "600",
        color: "#1C1A17",
        whiteSpace: "nowrap",
        overflow: "hidden",
        textOverflow: "ellipsis"
      });

      const cartQty = Number(row.quantity || 1);
      const keptQty = row.decision === "selected" ? Number(row.selectedQuantity || cartQty) : cartQty;
      const keepFewer = row.decision === "selected" && keptQty < cartQty;
      const condLang = [row.condition, row.language].filter(Boolean).join(" · ");
      const metaEl = document.createElement("div");
      css(metaEl, { color: "#A89D8F", marginTop: "2px" });
      if (keepFewer) {
        const keepEl = document.createElement("span");
        keepEl.textContent = `Keep ${keptQty} of ${cartQty}`;
        css(keepEl, { fontWeight: "700", color: "#C8872E" });
        metaEl.append(keepEl);
        if (condLang) {
          metaEl.append(document.createTextNode(` · ${condLang}`));
        }
      } else {
        metaEl.textContent = [`${keptQty}x`, condLang].filter(Boolean).join(" · ");
      }

      left.append(nameEl, metaEl);

      // Right: price + optional review label
      const right = document.createElement("div");
      css(right, { textAlign: "right", flexShrink: "0" });

      const priceEl = document.createElement("div");
      priceEl.textContent = row.unitPrice != null ? `€${Number(row.unitPrice).toFixed(2)}` : "";
      css(priceEl, { fontWeight: "600", color: "#D84A2B" });
      right.append(priceEl);

      if (row.decision === "manual_review") {
        const reviewLabel = document.createElement("div");
        reviewLabel.textContent = "⚠ Review";
        css(reviewLabel, { color: "#C8872E", fontSize: "10px", marginTop: "2px" });
        right.append(reviewLabel);
      }

      rowEl.append(left, right);
      container.append(rowEl);
    });

    return container;
  }

  function extractSellerNameFromSection(section, text) {
    return (
      readFirst(section, [
        "[data-seller-name]",
        ".seller-name",
        "a[href*='/Users/']",
        "h2",
        "h3"
      ]) ||
      inferLabel(text, /seller\s*:?\s*([^\n]+)/i) ||
      ""
    );
  }

  function normalizeName(name) {
    return String(name || "")
      .toLowerCase()
      .trim()
      .replace(/\s+/g, " ");
  }

  // ── Cart extraction helpers ───────────────────────────────────────────────

  function extractCartPayload(root) {
    const health = Health ? Health.checkCartHealth(Health.countCartAnchors(root)) : null;
    if (health && !health.ok) {
      // Report the change instead of guessing from heuristics (S7.1).
      return {
        source: "cartforge-cardmarket-extension",
        version: 1,
        url: location.href,
        extractedAt: new Date().toISOString(),
        wantsListIds: [],
        sellers: [],
        warnings: [health.message],
        health: { ok: false, reason: health.reason, counts: health.counts }
      };
    }
    const sellerSections = findSellerSections(root);
    const sellers = sellerSections
      .map(extractSeller)
      .filter((seller) => seller.items.length || seller.sellerName !== "Unknown seller");
    const warnings = [];

    if (!sellers.length) {
      warnings.push("No seller sections were recognized. Cardmarket may have changed the cart markup.");
    }

    return {
      source: "cartforge-cardmarket-extension",
      version: 1,
      url: location.href,
      extractedAt: new Date().toISOString(),
      // Wants list(s) behind the sellers' "Articles on My Wants List" links. KAIKATA
      // asks the extension only for wants stock captured from these lists.
      wantsListIds: [...new Set(sellers.map((seller) => seller.wantsListId).filter(Boolean))],
      sellers,
      warnings
    };
  }

  function findSellerSections(root) {
    // Prefer the known Cardmarket shipment-block pattern (section[id^="seller"]).
    // This is the most reliable anchor: it is exactly one element per seller and
    // always contains the flag tooltip with the seller's country.
    const shipmentBlocks = [
      ...root.querySelectorAll('section[id^="seller"], section.shipment-block')
    ].filter((el) => /(?:€|EUR|\d+[,.]\d{2})/.test(visibleText(el)));
    if (shipmentBlocks.length) {
      return shipmentBlocks;
    }

    // Generic fallback: use heuristics for sites with different markup.
    const semanticCandidates = [
      ...root.querySelectorAll(
        "[data-seller-id], [data-seller], .seller, .seller-row, .shopping-cart-seller, .cart-seller, article, section"
      )
    ].filter((element) => {
      const text = visibleText(element);
      return (
        /\b(summary|shipping|shipment|seller|articles?|total|trustee)\b/i.test(text) &&
        /(?:€|EUR|\d+[,.]\d{2})/.test(text)
      );
    });

    if (semanticCandidates.length) {
      return compactSections(semanticCandidates);
    }

    const headings = [...root.querySelectorAll("h2,h3,h4")].filter((heading) =>
      /\bseller\b/i.test(visibleText(heading))
    );
    return headings
      .map((heading) => heading.closest("section,article,div") || heading.parentElement)
      .filter(Boolean);
  }

  function compactSections(sections) {
    return sections.filter((section, index) => {
      return !sections.some(
        (other, otherIndex) =>
          otherIndex !== index &&
          other.contains(section) &&
          visibleText(other).length < visibleText(section).length * 2.5
      );
    });
  }

  function extractSeller(section, sellerIndex) {
    const text = visibleText(section);
    const rows = findItemRows(section)
      .map((row, rowIndex) => extractItem(row, sellerIndex, rowIndex))
      .filter((item) => item.cardName || item.price !== null);
    const sellerName =
      readFirst(section, [
        "[data-seller-name]",
        ".seller-name",
        ".seller a[href*='/Users/']",
        "a[href*='/Users/']",
        "h2",
        "h3"
      ]) ||
      inferLabel(text, /seller\s*:?\s*([^\n]+)/i) ||
      `Seller ${sellerIndex + 1}`;

    const sellerCountry = readCountry(section, text);
    const wantsLink = Flow
      ? Flow.findWantsLink([...section.querySelectorAll("a[href]")].map((a) => ({ text: visibleText(a), href: a.href })), location.href)
      : { wantsUrl: "", wantsListId: "" };

    if (CARTFORGE_DEBUG) {
      // eslint-disable-next-line no-console
      console.log("[Kaikata] extractSeller", {
        sellerName,
        sectionId: section.id || "(no id)",
        locationElFound: !!(
          section.querySelector('[title^="Item location:"]') ||
          section.querySelector('[data-bs-original-title^="Item location:"]')
        ),
        allTitleAttrs: [
          ...section.querySelectorAll("[title], [data-bs-original-title]"),
        ].map(
          (el) =>
            el.getAttribute("title") || el.getAttribute("data-bs-original-title")
        ).filter(Boolean),
        sellerCountry,
      });
    }

    return {
      sellerName,
      sellerCountry,
      wantsUrl: wantsLink.wantsUrl,
      wantsListId: wantsLink.wantsListId,
      shippingMethod: readShippingMethod(section, text),
      trackingStatus: /\b(untracked|no tracking)\b/i.test(text)
        ? "untracked"
        : /\b(tracked|tracking|registered|insured)\b/i.test(text)
          ? "tracked"
          : "unknown",
      articleValue: readMoneyNear(text, /article value|articles value|contents/i),
      shippingValue: readMoneyNear(text, /shipping|shipment|postage/i),
      trusteeValue: readMoneyNear(text, /trustee/i),
      total: readMoneyNear(text, /total|grand total|seller total/i),
      items: rows,
      rawText: text
    };
  }

  function findItemRows(section) {
    const rowCandidates = [
      ...section.querySelectorAll("tr, [role='row'], .article-row, .cart-item, .item-row, .product-row")
    ].filter((row) => {
      if (row.closest("[data-cartforge-badge]")) return false;
      const text = visibleText(row);
      // A leading "1x" quantity marker means this is a real item row, even if a
      // seller's own comment happens to contain a word (e.g. "Fast Shipping!")
      // that would otherwise look like the seller-level summary/shipping/total field.
      const looksLikeItemRow = /^\s*\d+\s*[x×]\s*\S/i.test(text);
      return (
        /(?:€|EUR|\d+[,.]\d{2})/.test(text) &&
        (looksLikeItemRow || !/\b(summary|shipping|shipment|trustee|total)\b/i.test(text))
      );
    });

    if (rowCandidates.length) {
      return dropNestedDuplicateRows(rowCandidates);
    }

    return [...section.querySelectorAll("li, div")].filter((row) => {
      if (row.closest("[data-cartforge-badge]") || row.matches(MARK_SELECTOR)) return false;
      const text = visibleText(row);
      return (
        /\b(?:near mint|mint|excellent|good|light played|played|poor|nm|ex|gd|lp|pl)\b/i.test(text) &&
        /(?:€|EUR|\d+[,.]\d{2})/.test(text)
      );
    });
  }

  // Cardmarket nests one row element inside another. The outer/inner copy can yield a
  // flattened innerText ("1xFecundityFecundity#145EX00150,39 €1") in which a seller
  // comment glues onto the price. For each nested pair keep the row with clean
  // multi-line text; if both are equally clean, keep the inner (more specific) one.
  function dropNestedDuplicateRows(rows) {
    const isClean = (row) => visibleText(row).includes("\n");
    const prefer = (candidate, other) => {
      const candidateClean = isClean(candidate);
      if (candidateClean !== isClean(other)) return candidateClean;
      return other.contains(candidate);
    };
    return rows.filter((row) => !rows.some((other) => (
      other !== row &&
      (other.contains(row) || row.contains(other)) &&
      prefer(other, row)
    )));
  }

  function extractItem(row, sellerIndex, rowIndex) {
    const text = visibleText(row);
    const cardName =
      readFirst(row, [
        "[data-card-name]",
        "[data-product-name]",
        ".card-name",
        ".product-name",
        "a[href*='/Products/Singles/']",
        "a[href*='/Magic/Products/']"
      ]) || inferCardName(text);

    // Cart rows carry the article and product ids as data attributes (rows without them stay as before).
    const productId = row.getAttribute?.("data-product-id") || row.querySelector?.("[data-product-id]")?.getAttribute("data-product-id") || "";
    const articleId = row.getAttribute?.("data-article-id") || "";

    return {
      id: `cardmarket-${sellerIndex + 1}-${rowIndex + 1}`,
      ...(productId ? { productId } : {}),
      ...(articleId ? { articleId } : {}),
      cardName,
      setName:
        readFirst(row, ["[data-expansion-name]", "[data-set-name]", ".expansion", ".set", ".edition"]) ||
        inferLabel(text, /(?:set|edition|expansion)\s*:?\s*([^\n|]+)/i),
      rarity:
        readFirst(row, ["[data-rarity]", ".rarity"]) ||
        inferLabel(text, /\b(common|uncommon|rare|mythic(?: rare)?)\b/i),
      condition: readFirst(row, ["[data-condition]", ".condition"]) || inferCondition(text),
      ...readRowDetails(row),
      quantity: inferQuantity(text),
      price: readLastMoney(text),
      rawLine: text
    };
  }

  // Language and extras (foil, signed, altered) come from the row's own data and icons.
  function readRowDetails(row) {
    const cell = row.querySelector(".col-extras");
    const labels = cell && [...cell.querySelectorAll("[aria-label], [title], [data-bs-original-title]")]
      .map((node) => node.getAttribute("data-bs-original-title") || node.getAttribute("title") || node.getAttribute("aria-label"));
    return globalThis.CartforgePageHealth?.readRowDetails({ languageId: row.getAttribute("data-language"), extras: labels }) || {};
  }

  function readFirst(root, selectors) {
    for (const selector of selectors) {
      const element = root.querySelector(selector);
      const value =
        element?.dataset?.sellerName ||
        element?.dataset?.cardName ||
        element?.dataset?.productName ||
        element?.dataset?.condition ||
        visibleText(element);
      if (value) {
        return value;
      }
    }
    return "";
  }

  function readCountry(section, text) {
    // Bootstrap 5 tooltip init consumes the `title` attribute, storing its value
    // in `data-bs-original-title` and clearing `title` to "". Check both so
    // extraction works regardless of when Bootstrap runs relative to the extension.
    const locationEl =
      section.querySelector('[title^="Item location:"]') ||
      section.querySelector('[data-bs-original-title^="Item location:"]');
    const rawTitle =
      locationEl?.getAttribute("title") ||
      locationEl?.getAttribute("data-bs-original-title");
    const locationTitle = rawTitle?.replace(/^Item location:\s*/i, "")?.trim() || null;
    return (
      locationTitle ||
      inferLabel(text, /(?:country|location|ships from|sent from)\s*:?\s*([A-Z][A-Za-z ]+)/i) ||
      ""
    );
  }

  function readShippingMethod(section, text) {
    return (
      readFirst(section, ["[data-shipping-method]", ".shipping-method", ".shipment-method"]) ||
      inferLabel(text, /(?:shipping method|shipment method|shipping option)\s*:?\s*([^\n]+)/i) ||
      ""
    );
  }

  function inferCardName(text) {
    return (
      text
        .split("\n")
        .map((line) => line.trim())
        .find(
          (line) =>
            line.length > 2 &&
            !/(?:€|EUR|\d+x|near mint|mint|excellent|good|played|common|uncommon|rare|mythic)/i.test(line)
        ) || ""
    );
  }

  function inferCondition(text) {
    const match = text.match(/\b(near mint|mint|excellent|good|light played|played|poor|nm|ex|gd|lp|pl|po)\b/i);
    return match ? match[1] : "";
  }

  function inferQuantity(text) {
    const match = text.match(/\b(\d{1,3})\s*x\b/i) || text.match(/\bqty\.?\s*:?\s*(\d{1,3})\b/i);
    return Math.max(1, Number.parseInt(match?.[1] || "1", 10) || 1);
  }

  function inferLabel(text, pattern) {
    const match = text.match(pattern);
    return match ? match[1].trim() : "";
  }

  function readMoneyNear(text, labelPattern) {
    const line = text
      .split("\n")
      .find((candidate) => labelPattern.test(candidate) && readLastMoney(candidate) !== null);
    return line ? readLastMoney(line) : null;
  }

  function readLastMoney(text) {
    const matches = [
      ...String(text || "").matchAll(
        /(?:EUR\s*)?\d{1,3}(?:[.\s]\d{3})*[,.]\d{2}\s*(?:€|EUR)?|(?:€|EUR)\s*\d+(?:[,.]\d{2})?/gi
      )
    ];
    return matches.length ? matches[matches.length - 1][0] : null;
  }

  // KAIKATA marks inside the element are removed from its text, so extraction reads
  // the same text with or without the overlay.
  function visibleText(element) {
    const raw = String(element?.innerText || element?.textContent || "");
    const marks = element?.querySelectorAll ? [...element.querySelectorAll(MARK_SELECTOR)] : [];
    const text = marks.length && Matching
      ? Matching.stripMarkText(raw, marks.map((mark) => mark.innerText || mark.textContent || ""))
      : raw;
    return text
      .replace(/ /g, " ")
      .replace(/[ \t]+/g, " ")
      .replace(/\n\s+/g, "\n")
      .trim();
  }

  function countItems(payload) {
    return payload.sellers.reduce((sum, seller) => sum + seller.items.length, 0);
  }
})();
