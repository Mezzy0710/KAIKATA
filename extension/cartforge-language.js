// KAIKATA reads Cardmarket in English only (docs/german-cardmarket-plan.md, step 1). On a page in another
// language some values would be read wrong without a sign: a signed copy as a normal one, for example. So
// every reader asks here first and reads nothing. Loaded as the first script of every content script group.
(() => {
  const NAMES = { de: "German", fr: "French", es: "Spanish", it: "Italian" };

  // null for an English page, else the answer to give. The address decides, the page's own lang is a second check.
  function refusal(url, htmlLang) {
    const path = String(url || "").match(/^https:\/\/[^/]+\/([a-z]{2})(?=[/?#]|$)/i)?.[1].toLowerCase() || "";
    const declared = String(htmlLang || "").trim().toLowerCase().split("-")[0];
    const language = [path, declared].find((code) => code && code !== "en");
    if (!language) return null;
    const what = NAMES[language] ? `in ${NAMES[language]}` : "not in English";
    return { ok: false, code: "language", error: `This page is ${what}. KAIKATA can only read Cardmarket in English.` };
  }

  globalThis.CartforgeLanguage = Object.freeze({ refusal });
})();
