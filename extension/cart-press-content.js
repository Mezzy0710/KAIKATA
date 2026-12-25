// Presses Cardmarket's own buttons for the panel's Apply screen: "Put in shopping cart" of one article on a
// seller's page, or the bin of one article on the cart page. One press per message, only after the user
// confirmed the run in the panel. The message only names a plan row: the plan, the consent and what is in the
// cart are read from storage here, and cartforge-cart-press.js decides. No requests of its own, never on a
// checkout page (manifest), never BuyAllForm.
(() => {
  const MESSAGE = "KAIKATA_PRESS_CART";
  const KEYS = { entry: "cartforgeConfirmedPlanV3", added: "cartforgeAddProgressV1", check: "cartforgeCheckProgressV1" };
  const PROOF_MS = 15_000;
  const POLL_MS = 250;
  const SETTLE_MS = 300;
  const Press = globalThis.CartforgeCartPress;
  if (!Press) return;
  let working = false;

  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const no = (code, error) => ({ ok: false, code, error });
  const CHANGED = no("page-changed", "The button could not be found. Cardmarket may have changed the page.");

  async function readStored() {
    const stored = await chrome.storage.local.get([...Object.values(KEYS), Press.PRESS_KEY, Press.RECORD_KEY]);
    return { entry: stored[KEYS.entry], added: stored[KEYS.added], check: stored[KEYS.check], consent: stored[Press.PRESS_KEY], record: stored[Press.RECORD_KEY], now: Date.now() };
  }

  // Sets the page's own select to the copies wanted. Without one the page only offers a single copy.
  function choose(select, quantity) {
    if (!select) return quantity === 1;
    if (![...select.querySelectorAll("option")].some((option) => Number(option.value ?? option.getAttribute("value")) === quantity)) return false;
    if (select.disabled) return Number(select.value) === quantity;
    select.value = String(quantity);
    select.dispatchEvent(new Event("change", { bubbles: true }));
    return true;
  }

  // The seller's page: what to decide on, where the button is, and what proves the press.
  function sellerPage() {
    const Parser = globalThis.CartforgeWantsParser, Additions = globalThis.CartforgeAdditions;
    if (!Parser || !Additions) return null;
    return {
      decide(stored, message) {
        const page = Parser.parseWantsPage(document.documentElement.outerHTML, location.href);
        if (page.isChallenge) return no("challenge", "Cardmarket shows a login or security check. Finish it in that tab, then press again.");
        const articleId = String(stored.entry?.plan?.rows?.[message.row]?.articleId || "");
        const seller = decodeURIComponent(location.pathname.match(/\/Users\/([^/]+)\/Offers\/Singles/i)?.[1] || "");
        return Press.decideAdd({ ...stored, runId: message.runId, row: message.row, quantity: message.quantity, seller, offer: page.offers.find((offer) => String(offer.idArticle) === articleId) || null });
      },
      button({ articleId, quantity }) {
        const row = document.getElementById(`stockRow${articleId}`);
        const form = row?.querySelector('form[data-ajax-action="ShoppingCart_Add_AddArticlesFromUserOffers"]');
        const button = form?.querySelector(`button[data-id-amount="${articleId}"]`);
        return button && !button.disabled && choose(row.querySelector(`select[name="amount[${articleId}]"]`), quantity) ? button : null;
      },
      proof({ articleId, quantity }) {
        const before = Additions.snapshot(document);
        return () => Additions.confirmed(before, Additions.snapshot(document), [{ articleId, quantity }])[0]?.quantity === quantity;
      }
    };
  }

  // The cart page. content-script.js reads and matches its rows, as for the Keep and Remove marks.
  function cartPage() {
    const Cart = globalThis.KaikataCartPage;
    if (!Cart) return null;
    const copiesOf = (plan, articleId) => {
      const page = Cart.read(plan);
      return page.ok ? page.articles[articleId] || 0 : null;
    };
    return {
      decide(stored, message) {
        const plan = stored.entry?.plan, page = plan ? Cart.read(plan) : { ok: true, complete: false, removals: [] };
        if (!page.ok) return no("page-changed", page.error);
        return Press.decideRemove({ ...stored, runId: message.runId, row: message.row, page });
      },
      button({ articleId, quantity, cartQty }) {
        const forms = document.querySelectorAll('form[data-ajax-action="ShoppingCart_RemoveArticle"]');
        const own = [...forms].filter((form) => form.querySelector('input[name="idArticle"]')?.value === articleId);
        // The page holds every form twice, for wide and for narrow windows: the one on screen counts.
        const form = own.find((one) => one.checkVisibility?.()) || own[0], select = form?.querySelector(`select[name="amount-${articleId}"]`);
        const most = select && Math.max(...[...select.querySelectorAll("option")].map((option) => Number(option.value)));
        const button = form?.querySelector('button[type="submit"]');
        return button && !button.disabled && (select ? most === cartQty : cartQty === 1) && choose(select, quantity) ? button : null;
      },
      proof: ({ plan, articleId, quantity, cartQty }) => () => copiesOf(plan, articleId) === cartQty - quantity
    };
  }

  const pageFor = (action) => (action === "add" ? sellerPage() : action === "remove" ? cartPage() : null);

  // Resolves to { ok, pressed, proven } or the reason why nothing was pressed.
  async function press(message) {
    const refused = globalThis.CartforgeLanguage.refusal(location.href, document.documentElement.lang);
    if (refused) return refused;
    // The manifest keeps this script off checkout pages; should one load it all the same, nothing is pressed.
    if (/checkout|payment/i.test(location.pathname)) return no("wrong-page", "KAIKATA presses nothing on checkout pages.");
    const page = pageFor(message.action);
    if (!page) return no("wrong-page", "Cardmarket opened another page. Check that tab, then press again.");
    let decision = page.decide(await readStored(), message);
    if (!decision.ok) return decision;
    if (!page.button(decision)) return CHANGED;
    await sleep(SETTLE_MS); // Cardmarket's script takes the chosen quantity over
    // Right before the press everything is read again: the user may have stopped, or the page changed.
    const stored = await readStored();
    decision = page.decide(stored, message);
    if (!decision.ok) return decision;
    await chrome.storage.local.set({ [Press.RECORD_KEY]: Press.pressed(stored.record, decision.plan.optimizationSessionId, decision.key, stored.now) });
    const button = page.button(decision);
    if (!button) return CHANGED;
    const isProven = page.proof(decision);
    button.click();
    for (const end = Date.now() + PROOF_MS; Date.now() < end;) {
      await sleep(POLL_MS);
      if (!isProven()) continue;
      const { record } = await readStored();
      await chrome.storage.local.set({ [Press.RECORD_KEY]: Press.proven(record, decision.key) });
      return { ok: true, pressed: true, proven: true };
    }
    return { ok: true, pressed: true, proven: false };
  }

  chrome.runtime?.onMessage?.addListener((message, _sender, sendResponse) => {
    if (message?.type !== MESSAGE) return false;
    if (working) { sendResponse(no("busy", "KAIKATA is still working on the last card.")); return false; }
    working = true;
    press(message)
      .catch(() => ({ ok: true, pressed: true, proven: false })) // it may have been pressed: the cart decides
      .then((answer) => { working = false; sendResponse(answer); });
    return true;
  });
})();
