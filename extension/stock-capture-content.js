// The side panel sends this message only after the user clicks a capture button.
(() => {
  const Parser = globalThis.CartforgeWantsParser;
  const Capture = globalThis.CartforgeStockCapture;
  if (!Parser || !Capture) return;
  let busy = false;
  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message?.type !== "KAIKATA_CAPTURE_WANTS_STOCK") return false;
    if (busy) {
      sendResponse({ ok: false, error: "Stock capture is already running." });
      return false;
    }
    busy = true;
    Capture.capture({
      parser: Parser,
      mode: message.mode,
      pageUrl: location.href,
      html: document.documentElement.outerHTML,
      fetchPage: (url) => fetch(url, { credentials: "include", redirect: "follow" }),
      sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
      storage: chrome.storage.local
    }).then(sendResponse, (error) => sendResponse({ ok: false, error: error?.message || "Stock capture failed." }))
      .finally(() => { busy = false; });
    return true;
  });
})();
