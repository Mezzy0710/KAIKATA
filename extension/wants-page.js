// KAIKATA marks planned seller offers and observes Cardmarket's own DOM after the user adds
// them. It never submits a cart action or makes a request. The side panel owns the walk UI.
(() => {
  const PLAN_KEY = "cartforgeConfirmedPlanV3";
  const PROGRESS_KEY = "cartforgeAddProgressV1";
  const Additions = globalThis.CartforgeAdditions;
  if (!Additions || !new URL(location.href).searchParams.has("idWantslist")) return;

  let plan = null;
  let progress = null;
  let pending = null;
  let timer = null;
  let pendingTimeout = null;
  const seller = decodeURIComponent(location.pathname.match(/\/Users\/([^/]+)\/Offers\/Singles/i)?.[1] || "").toLowerCase();
  const planned = () => (plan?.rows || []).filter((row) => row.decision === "add"
    && row.articleId && String(row.sellerDisplayName || "").toLowerCase() === seller);
  const remaining = (row) => Math.max(0, Number(row.addQuantity || row.selectedQuantity || 1)
    - (Number(progress?.quantities?.[String(row.articleId)]) || 0));

  function draw() {
    const rows = planned();
    document.querySelectorAll("[data-cartforge-add]").forEach((pill) => pill.remove());
    for (const row of rows) {
      const host = document.getElementById(`stockRow${row.articleId}`)?.querySelector(".col-sellerProductInfo");
      if (!host) continue;
      const added = Number(progress?.quantities?.[String(row.articleId)]) || 0;
      if (added) pill(host, row, `In cart ×${added}`, false);
      if (remaining(row)) pill(host, row, `ADD ×${remaining(row)}`, true);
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
    Object.assign(node.style, {
      display: "inline-block", marginRight: "6px", padding: "1px 8px", borderRadius: "999px",
      border: "0", background: selectable ? "#4F7A5A" : "#E3F2E6", color: selectable ? "#FFFFFF" : "#225B35",
      fontSize: "10.5px", fontWeight: "700", fontFamily: "inherit", cursor: selectable ? "pointer" : "default"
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

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local") return;
    if (changes[PLAN_KEY]) {
      plan = changes[PLAN_KEY].newValue?.plan || null;
      pending = null;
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
  chrome.storage.local.get([PLAN_KEY, PROGRESS_KEY], (stored) => {
    plan = stored[PLAN_KEY]?.plan || null;
    progress = stored[PROGRESS_KEY]?.sessionId === plan?.optimizationSessionId ? stored[PROGRESS_KEY] : null;
    draw();
  });
})();
