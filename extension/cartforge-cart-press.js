// What KAIKATA may press on Cardmarket, decided from what is stored and what the page shows. Pure: the
// presses themselves are in cart-press-content.js. The rules: docs/ux/three-step-panel/spec.md, section 7.
//
// Two records in chrome.storage.local:
//   kaikataCartPressV1        the user's consent and the lock in one: { runId, sessionId, kind, rows, startedAt,
//                             heartbeatAt }. Written by the panel after the user confirmed, for one run.
//   kaikataCartPressRecordV1  { sessionId, pressedAt, open: { "add:<articleId>": time } }: the last press, and
//                             the presses the page never proved. Written before every press.
(() => {
  const PRESS_KEY = "kaikataCartPressV1";
  const RECORD_KEY = "kaikataCartPressRecordV1";
  const ALIVE_MS = 30_000;
  const GAP_MS = 2_000;
  const EPSILON = 0.005;
  const CONDITIONS = ["PO", "PL", "LP", "GD", "EX", "NM", "MT"];
  const CONDITION_NAMES = { mint: "MT", "near mint": "NM", excellent: "EX", good: "GD", "light played": "LP", played: "PL", poor: "PO" };
  const no = (code, error) => ({ ok: false, code, error });
  const copies = (value) => Math.max(0, Math.trunc(Number(value)) || 0);
  const time = (value) => (typeof value === "number" ? value : Date.parse(value || ""));
  const rank = (condition) => CONDITIONS.indexOf(CONDITION_NAMES[String(condition || "").trim().toLowerCase()] || String(condition || "").trim().toUpperCase());
  const plannedCopies = (row) => copies(row?.decision === "add" ? row.addQuantity || row.selectedQuantity : row?.decision === "selected" ? row.selectedQuantity : 0);

  // A reading of the cart page that can be trusted: a login or security page also shows no articles,
  // so an empty cart needs the page's own header to say so.
  const cartWasRead = (check, sessionId) => check?.status === "ok" && check.sessionId === sessionId && check.carried !== true
    && Array.isArray(check.rows) && (check.rows.length > 0 || check.cartCount === 0);

  const openPress = (record, sessionId, key) => (record?.sessionId === sessionId ? record.open?.[key] : undefined);

  // Is this press the user's, for this plan, and not a second one? stored: the values of the keys below.
  function allowed({ entry, consent, record, check, runId, kind, row, now }) {
    const plan = entry?.plan, planRow = plan?.rows?.[row];
    if (!planRow) return no("no-plan", "The confirmed plan is not stored any more. Use a plan again.");
    if (!(time(entry.expiresAt) > now)) return no("no-plan", "The confirmed plan is older than a day. Use a plan again.");
    if (!consent || !runId || consent.runId !== runId || consent.sessionId !== plan.optimizationSessionId || consent.kind !== kind
      || !Array.isArray(consent.rows) || !consent.rows.includes(row)) return no("no-consent", "This change was not confirmed by you.");
    if (!(now - time(consent.heartbeatAt) < ALIVE_MS)) return no("no-consent", "The run was interrupted. Press the button again.");
    if (!cartWasRead(check, plan.optimizationSessionId)) return no("cart-unread", "Your cart was not read for this plan yet.");
    if (now - time(record?.pressedAt) < GAP_MS) return no("too-soon", "The last press was only a moment ago.");
    return { ok: true, plan, planRow };
  }

  // A press without proof is never repeated, unless a cart page opened after it was read.
  function repeated({ record, check, sessionId, key }) {
    const pressed = time(openPress(record, sessionId, key));
    return Number.isFinite(pressed) && !(cartWasRead(check, sessionId) && time(check.loadedAt) > pressed);
  }

  // Copies of a planned row that are in the cart, by either record; the higher one counts.
  function inCart({ plan, row, check, added }) {
    const articleId = String(plan.rows[row].articleId || "");
    const first = ["add", "selected"].map((decision) => plan.rows.findIndex((one) => one.decision === decision && String(one.articleId || "") === articleId)).find((index) => index >= 0);
    const seen = check.rows.reduce((sum, one) => sum + (one.row === row ? copies(one.quantity) : 0), 0);
    return Math.max(seen, first === row && added?.sessionId === plan.optimizationSessionId ? copies(added.quantities?.[articleId]) : 0);
  }

  // A copy of this card from this seller that the cart page could not assign to any plan row: at another price,
  // in another condition or printing. It may be the very copy the plan buys, so one more is never added beside it.
  const cardKey = (name) => String(name || "").toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/\(v\.\s*\d+\)\s*$/, "").replace(/[^a-z0-9]+/g, " ").trim();
  const sellerKey = (name) => String(name || "").trim().toLowerCase();
  const stray = (check, planRow) => check.rows.some((one) => one.row === null && copies(one.quantity) > 0
    && sellerKey(one.sellerName) === sellerKey(planRow.sellerDisplayName) && Boolean(cardKey(planRow.cardName)) && cardKey(one.cardName) === cardKey(planRow.cardName));

  // Adding on a seller's page. offer: the row on the page as cartforge-wants-parser.js reads it, or null.
  function decideAdd({ added, seller, offer, quantity, ...stored }) {
    const may = allowed({ ...stored, kind: "add" });
    if (!may.ok) return may;
    const { plan, planRow } = may, articleId = String(planRow.articleId || ""), key = `add:${articleId}`, name = String(planRow.cardName || "This card");
    const wanted = plannedCopies(planRow), left = wanted - inCart({ plan, row: stored.row, check: stored.check, added });
    if (!articleId || !wanted) return no("not-planned", `${name} is not a card your plan buys.`);
    if (String(planRow.sellerDisplayName || "").toLowerCase() !== String(seller || "").toLowerCase()) return no("wrong-page", "Cardmarket opened another seller's page.");
    if (repeated({ ...stored, sessionId: plan.optimizationSessionId, key })) return no("unproven", `KAIKATA pressed for ${name} before and saw no result. Read your cart first.`);
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > left) return no("not-planned", `Your plan does not need ${quantity} more of ${name}.`);
    if (stray(stored.check, planRow)) return no("unmatched", `Your cart already holds ${name} from this seller, but not as planned (another price, condition or printing). Look at your cart first: KAIKATA does not add one more.`);
    if (!offer) return no("missing", `${name} is not on this page.`);
    if (String(offer.idArticle) !== articleId) return no("missing", `${name} is not on this page.`);
    if (!Number.isFinite(offer.price) || !Number.isInteger(offer.available) || offer.stockUnknown === true) return no("unreadable", `The price or quantity of ${name} could not be read.`);
    if (offer.price > Number(planRow.currentUnitPrice ?? planRow.unitPrice) + EPSILON || !Number.isFinite(Number(planRow.currentUnitPrice ?? planRow.unitPrice))) return no("dearer", `${name} is dearer than planned.`);
    const planned = rank(planRow.conditionCode || planRow.condition), shown = rank(offer.conditionCode || offer.condition);
    if (planned >= 0 && shown < planned) return no("worse", `${name} is offered in another condition.`);
    if (offer.available < quantity) return no("fewer", `Only ${offer.available} of ${quantity} copies of ${name} are left.`);
    return { ok: true, plan, articleId, quantity, key };
  }

  // Removing on the cart page. page: { complete, removals } of CartforgeMatching.planRemovals().
  function decideRemove({ page, ...stored }) {
    const may = allowed({ ...stored, kind: "remove" });
    if (!may.ok) return may;
    const { plan, planRow } = may, name = String(planRow.cardName || "This card");
    if (!page.complete) return no("incomplete", "Not every card of your plan is in the cart, so nothing is removed.");
    const removal = page.removals.find((one) => one.row === stored.row && one.articleId);
    if (!removal) return no("not-planned", `Your plan does not remove ${name}.`);
    const key = `remove:${removal.articleId}`;
    if (repeated({ ...stored, sessionId: plan.optimizationSessionId, key })) return no("unproven", `KAIKATA pressed for ${name} before and saw no result. Read your cart first.`);
    return { ok: true, plan, articleId: removal.articleId, quantity: removal.quantity, cartQty: removal.cartQty, key };
  }

  // The record before a press, and after the page proved it.
  const pressed = (record, sessionId, key, now) => ({ sessionId, pressedAt: now, open: { ...(record?.sessionId === sessionId ? record.open : {}), [key]: now } });
  function proven(record, key) {
    const open = { ...record?.open };
    delete open[key];
    return { ...record, open };
  }

  globalThis.CartforgeCartPress = { PRESS_KEY, RECORD_KEY, ALIVE_MS, GAP_MS, cartWasRead, decideAdd, decideRemove, pressed, proven, stray };
})();
