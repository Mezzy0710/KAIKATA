// Adds local Watch with KAIKATA actions to product pages and the user's Wants list.
// It only reads visible page markup and stores an intent; the extension app validates and saves it.
(() => {
  if (globalThis.__kaikataWatchActionsInstalled) return;
  globalThis.__kaikataWatchActionsInstalled = true;
  const INTENT_KEY = "kaikataWatchIntentV1";
  const productIdFrom = (node) => {
    const direct = node?.getAttribute?.("data-product-id") || node?.querySelector?.("[data-product-id]")?.getAttribute("data-product-id");
    if (direct && /^\d+$/.test(direct)) return direct;
    const image = node?.querySelector?.("[data-bs-title*='product-images.s3.cardmarket.com'], [data-bs-original-title*='product-images.s3.cardmarket.com']");
    const encoded = image?.getAttribute("data-bs-title") || image?.getAttribute("data-bs-original-title") || "";
    const html = document.createElement("textarea"); html.innerHTML = encoded;
    const match = html.value.match(/product-images\.s3\.cardmarket\.com\/1\/\d+\/(\d+)\//) || encoded.match(/product-images\.s3\.cardmarket\.com\/1\/\d+\/(\d+)\//);
    return match?.[1] || "";
  };
  const nameFrom = (node) => {
    const title = node?.querySelector?.("[data-bs-original-title], [data-bs-title]");
    const tooltip = title?.getAttribute("data-bs-original-title") || title?.getAttribute("data-bs-title") || "";
    return (tooltip || node?.querySelector?.("a[href*='/Products/']")?.textContent || node?.textContent || "").replace(/\s+/g, " ").trim().slice(0, 160);
  };
  function buttonFor(node, source, cardName, productId, expansion = "") {
    if (node.querySelector?.(":scope > .kaikata-watch-button")) return;
    const button = document.createElement("button");
    button.type = "button"; button.className = "kaikata-watch-button"; button.textContent = "Watch with KAIKATA";
    button.setAttribute("aria-label", `Watch ${cardName} with KAIKATA`);
    button.style.cssText = "margin:6px 0;padding:6px 10px;border:1px solid #a7482f;border-radius:6px;background:#fff9ef;color:#522618;font:600 12px/1.3 system-ui;cursor:pointer;";
    button.addEventListener("click", async () => {
      button.disabled = true; button.textContent = "Opening KAIKATA…";
      try {
        await chrome.storage.local.set({ [INTENT_KEY]: { cardName, printing: { productId, ...(expansion ? { expansion } : {}), name: cardName }, finish: "nonfoil", quantity: 1, source } });
        await chrome.runtime.sendMessage({ type: "KAIKATA_OPEN_WATCHLIST" });
        button.textContent = "Continue in KAIKATA";
      } catch {
        button.disabled = false; button.textContent = "Watch with KAIKATA";
      }
    });
    node.append(button);
  }
  function scan() {
    const path = location.pathname;
    if (/\/Wants\//i.test(path)) {
      for (const row of document.querySelectorAll(".accordion-item")) {
        const link = row.querySelector("a[href*='/Products/']");
        const productId = productIdFrom(row);
        if (!link || !productId) continue;
        const cardName = link.textContent.trim().replace(/\s+/g, " ");
        const expansion = row.querySelector(".expansion-symbol")?.getAttribute("data-bs-original-title") || "";
        buttonFor(row.querySelector(".item-body-wrapper") || row, "wants", cardName, productId, expansion);
      }
      return;
    }
    if (!/\/Products\//i.test(path)) return;
    const productId = productIdFrom(document);
    if (!productId) return;
    const cardName = document.querySelector("main h1, h1")?.textContent.trim().replace(/\s+/g, " ") || "Cardmarket product";
    const expansion = [...document.querySelectorAll(".breadcrumb-item")].map((item) => item.textContent.trim()).filter(Boolean).at(-2) || "";
    const host = document.querySelector("main h1, h1")?.parentElement || document.querySelector("main") || document.body;
    buttonFor(host, "product", cardName, productId, expansion);
  }
  scan();
  new MutationObserver(() => scan()).observe(document.documentElement, { childList: true, subtree: true });
})();
