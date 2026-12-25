// Reads only the DOM already in this tab. No navigation, fetch, or cart mutations.
(() => {
  const TYPE = 'KAIKATA_READ_PAGE';
  function capture(kind) {
    const refused = CartforgeLanguage.refusal(location.href, document.documentElement.lang);
    if (refused) return refused;
    const url = new URL(location.href);
    const expected = /\/Wants\/\d+(?:\/|$)/i.test(url.pathname) ? 'wants-list'
      : /\/Wants\/ShoppingWizard(?:\/|$)/i.test(url.pathname) ? 'wizard' : null;
    if (kind !== expected || !expected) return { ok: false, code: 'wrong-page', error: 'Open a wants-list detail page or Wizard results, then try again.' };
    const html = document.documentElement.outerHTML;
    const data = kind === 'wants-list'
      ? CartforgeWantsListParser.parseWantsList(html, url.href)
      : CartforgeWizardParser.parseWizardResults(html);
    const healthy = kind === 'wants-list'
      ? Boolean(data.id && document.querySelector('#WantsListTable table tbody'))
      : Boolean(data.sellers.length && data.summary);
    return {
      ok: healthy, code: healthy ? 'captured' : 'page-changed',
      error: healthy ? '' : 'Cardmarket page changed or results are unavailable. Open the complete page and refresh the capture.',
      capture: { schemaVersion: 1, kind, sourceUrl: url.href, capturedAt: new Date().toISOString(), data }
    };
  }
  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message?.type !== TYPE) return;
    try { sendResponse(capture(message.kind)); }
    catch { sendResponse({ ok: false, code: 'parse-error', error: 'Could not parse this page. Reload it and try again.' }); }
  });
})();
