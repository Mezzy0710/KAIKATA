// When Cardmarket refuses a page KAIKATA reads: what the refusal was, and when the next request may go out.
// KAIKATA never tries to get past a security check. It stops at the first refusal, says so, and asks nothing again
// before the user opened a Cardmarket page that loaded normally. Refused again after that, it waits an hour.
// Pure but for the injected storage and fetch; used by the content scripts that read pages.
(() => {
  const KEY = "kaikataRefusedV1";
  const REST_MS = 60 * 60 * 1000;
  const DAY_MS = 24 * REST_MS;
  const REFUSED = [401, 403, 503];

  // "check": a page that asks for a security check. "blocked": refused for good. "unknown": no reason given; "": not refused.
  // The header is Cloudflare's own sign for a check: developers.cloudflare.com/cloudflare-challenges/challenge-types/challenge-pages/detect-response
  async function refusalOf(response) {
    if (String(response.headers?.get?.("cf-mitigated") || "").toLowerCase() === "challenge") return "check";
    if (!REFUSED.includes(response.status)) return "";
    let text = "";
    try { text = await response.clone().text(); } catch { /* The status alone has to do. */ }
    if (/you have been blocked|error 10\d\d|access denied/i.test(text)) return "blocked";
    return /just a moment|verify you are human|checking your browser|cf-chl-|cf_chl_/i.test(text) ? "check" : "unknown";
  }

  const clock = (time) => new Date(time).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
  const WHY = {
    check: (status) => `Cardmarket asked for a security check (HTTP ${status}).`,
    blocked: (status) => `Cardmarket blocked the request (HTTP ${status}).`,
    unknown: (status) => `Cardmarket refused the page (HTTP ${status}) and gave no reason.`
  };
  const opened = (record) => Number(record.openedAt) > Number(record.at);
  const restUntil = (record) => Number(record.at) + REST_MS;

  // What the user reads after a refusal, and when a press comes too early.
  function wordsFor(record) {
    const why = (WHY[record.kind] || WHY.unknown)(record.status);
    return record.times > 1 ? `${why} It did so again although its pages open for you, so KAIKATA waits until ${clock(restUntil(record))}. You can still open a seller’s page yourself and press “Capture this page only”.`
      : `${why} Open the page and finish a check if one appears. Then come back to a Cardmarket tab and press again.`;
  }

  // May a request go out? A record from the future (changed clock) counts as old.
  function mayRead(record, now) {
    if (!record || !Number.isFinite(Number(record.at)) || Number(record.at) > now) return true;
    return record.times > 1 ? now >= restUntil(record) : opened(record) || now >= restUntil(record);
  }

  const load = async (storage) => (await storage.get(KEY))?.[KEY] || null;
  const publicPart = (record) => ({ url: record.url, kind: record.kind, status: record.status });

  // One reader per run. blocked(): the answer for a press that comes too early, else null. read(): fetch, with a
  // refusal written down. finish(result): the same result, with the reason of the refusal in words.
  function createReader({ storage, fetchPage, now = () => Date.now() }) {
    let refused = null;
    return {
      async blocked() {
        const record = await load(storage);
        return mayRead(record, now()) ? null : { ok: false, code: "refused", error: wordsFor(record), refused: publicPart(record) };
      },
      async read(url) {
        const response = await fetchPage(url), kind = await refusalOf(response);
        const before = await load(storage);
        if (kind) {
          // Only a refusal after a page that did open says that opening one does not help.
          refused = { at: now(), url: String(url), status: response.status, kind, times: before && opened(before) && now() - before.at < DAY_MS ? (Number(before.times) || 1) + 1 : 1 };
          await storage.set({ [KEY]: refused });
        } else if (before && response.status === 200) await storage.remove(KEY);
        return response;
      },
      finish(result) {
        return refused && result ? { ...result, ...(result.error ? { error: wordsFor(refused) } : {}), stoppedReason: wordsFor(refused), refused: publicPart(refused) } : result;
      }
    };
  }

  // A page of Cardmarket itself opened in a tab: its header links to the cart, a check or error page has no such link.
  async function pageOpened({ storage, document, now = Date.now() }) {
    const record = await load(storage);
    if (!record || opened(record) || !document.querySelector('a[href*="/ShoppingCart"]')) return false;
    await storage.set({ [KEY]: { ...record, openedAt: now } });
    return true;
  }

  globalThis.CartforgeAccess = { KEY, REST_MS, refusalOf, wordsFor, mayRead, createReader, pageOpened };
  if (typeof module !== "undefined") module.exports = globalThis.CartforgeAccess;
})();
