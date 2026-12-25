// How far the Cardmarket cart is from the confirmed plan. Pure.
//
//   plan      the confirmed plan (src/confirmed-plan.mjs)
//   record    what the cart page last held: cartforgeCheckProgressV1, written by the cart page's
//             content script (buildCheckProgress in extension/cartforge-matching.js), which
//             matches the rows. Here only quantities are compared.
//
// One entry per plan row, `state`:
//   "remove"   in the cart, the plan drops it          "removed"  the plan drops it, it is gone
//   "reduce"   more copies in the cart than planned    "kept"     exactly the planned copies
//   "to-add"   planned add, not (all) in the cart      "missing"  planned, but gone or too few
//   "review"   the plan asks to look at it first
// `unknown` lists cart rows the plan does not know. They are never removals. `otherPrinting` on one: the
// plan still needs this card, but in another printing ({ row, printing } of the plan row and of the cart).
//
// The whole: "unread" (nothing known for this plan), "unreadable" (the page changed), "open", "done".
// Totals count copies, not rows.
const EMPTY_TOTALS = { planned: 0, toRemove: 0, removed: 0, toAdd: 0, added: 0, missing: 0, review: 0, unknown: 0 };
const copies = (value) => Math.max(0, Math.trunc(Number(value)) || 0);

export function planProgress(plan, record) {
  const blank = (state, message = "") => ({ state, message, inCart: false, rows: [], unknown: [], totals: { ...EMPTY_TOTALS } });
  if (!plan?.optimizationSessionId || !Array.isArray(plan.rows)) return blank("unread");
  if (record?.schemaVersion !== 1 || record.sessionId !== plan.optimizationSessionId || !Array.isArray(record.rows)) return blank("unread");
  if (record.status !== "ok") return blank("unreadable", String(record.message || "The cart page could not be read."));

  const sellers = new Map((plan.sellers || []).map((seller) => [seller.sellerIndex, seller]));
  const inCart = new Map();
  const unknown = [];
  for (const row of record.rows) {
    if (Number.isInteger(row.row) && plan.rows[row.row]) inCart.set(row.row, (inCart.get(row.row) || 0) + copies(row.quantity));
    else unknown.push({ sellerName: String(row.sellerName || ""), cardName: String(row.cardName || ""), condition: String(row.condition || ""), unitPrice: row.unitPrice ?? null, cart: copies(row.quantity),
      ...(plan.rows[row.otherPrintingOf] ? { otherPrinting: { row: row.otherPrintingOf, printing: String(row.printing || "") } } : {}) });
  }

  const totals = { ...EMPTY_TOTALS };
  const rows = plan.rows.map((row, index) => {
    const seller = sellers.get(row.sellerIndex);
    const cart = inCart.get(index) || 0;
    const add = row.decision === "add";
    const review = row.decision === "manual_review" && seller?.decision !== "drop";
    const keep = add ? copies(row.addQuantity || row.selectedQuantity) : row.decision === "selected" || review ? copies(row.selectedQuantity) : 0;
    const original = add ? 0 : copies(row.quantity);
    const remove = review ? 0 : Math.max(0, cart - keep);
    const short = Math.max(0, keep - cart);
    const planned = review || add ? 0 : Math.max(0, original - keep);
    const removed = Math.max(0, planned - remove);
    const state = review && cart ? "review"
      : remove ? (keep ? "reduce" : "remove")
      : short ? (add ? "to-add" : "missing")
      : keep ? "kept" : "removed";
    totals.planned += planned;
    totals.toRemove += remove;
    totals.removed += removed;
    if (state === "review") totals.review += cart;
    if (add) { totals.toAdd += short; totals.added += Math.min(cart, keep); } else if (state === "missing") totals.missing += short;
    return {
      index, sellerIndex: row.sellerIndex, sellerName: String(row.sellerDisplayName || seller?.sellerDisplayName || ""),
      cardName: String(row.cardName || ""), condition: String(row.condition || ""), unitPrice: row.unitPrice ?? null,
      add, state, original, keep, cart, remove, removed, missing: state === "missing" || state === "to-add" ? short : 0
    };
  });
  totals.unknown = unknown.reduce((sum, row) => sum + row.cart, 0);

  const buys = rows.some((row) => row.keep > 0);
  const done = buys && !unknown.length && rows.every((row) => row.state === "kept" || row.state === "removed");
  return {
    state: done ? "done" : "open", message: "",
    // A Wizard plan starts outside the cart: has any of its own articles arrived?
    inCart: rows.some((row) => !row.add && !plan.rows[row.index].leftOver && row.cart > 0),
    rows, unknown, totals
  };
}

// What is in the cart by both records, as one record for planProgress():
//   check  cartforgeCheckProgressV1, written by the cart page. `loadedAt` is when that page was opened: a
//          cart tab that stayed open does not show what was added in another tab since.
//   added  cartforgeAddProgressV1, written by the seller pages after proof (copies in the cart per article)
// Copies proven after the cart page was opened count beside it; otherwise the cart page alone decides.
// Without a reading of the cart, a plan made from a cart starts with that cart, a Wizard plan with nothing.
export function cartRecord(plan, added, check) {
  if (!plan?.optimizationSessionId || !Array.isArray(plan.rows)) return null;
  const session = plan.optimizationSessionId, known = check?.schemaVersion === 1 && check.sessionId === session && Array.isArray(check.rows) ? check : null;
  if (known && known.status !== "ok") return known;
  const rows = known ? [...known.rows]
    : plan.source === "wizard-capture" ? [] : plan.rows.flatMap((row, index) => (row.decision === "add" ? [] : [{ row: index, quantity: copies(row.quantity) }]));
  const opened = Date.parse(known?.loadedAt || known?.updatedAt || ""), proven = Date.parse(added?.updatedAt || "");
  if (added?.sessionId === session && !(known && proven <= opened)) {
    for (const [articleId, quantity] of Object.entries(added.quantities || {})) {
      const index = plannedRow(plan, articleId);
      const more = index < 0 ? 0 : copies(quantity) - rows.reduce((sum, row) => sum + (row.row === index ? copies(row.quantity) : 0), 0);
      if (more > 0) rows.push({ row: index, quantity: more });
    }
  }
  return { schemaVersion: 1, sessionId: session, status: "ok", message: "", rows };
}

// The add progress the cart page's reading stands for, or null when the stored one says the same. Written
// back, so the marks on seller pages follow the cart, too.
export function correctedAdditions(plan, added, check) {
  if (check?.status !== "ok" || check.sessionId !== plan?.optimizationSessionId || added?.sessionId !== check.sessionId) return null;
  const opened = Date.parse(check.loadedAt || check.updatedAt || "");
  if (!(Date.parse(added.updatedAt || "") <= opened)) return null;
  const quantities = Object.fromEntries(Object.keys(added.quantities || {}).map((articleId) => {
    const index = plannedRow(plan, articleId);
    return [articleId, check.rows.reduce((sum, row) => sum + (index >= 0 && row.row === index ? copies(row.quantity) : 0), 0)];
  }));
  return Object.entries(quantities).every(([articleId, quantity]) => quantity === copies(added.quantities[articleId])) ? null
    : { ...added, quantities, updatedAt: new Date(opened).toISOString() };
}

// The plan row a seller page's proof is about: the copies to add, else the planned row of that article.
function plannedRow(plan, articleId) {
  const own = (decision) => plan.rows.findIndex((row) => row.decision === decision && String(row.articleId || "") === articleId);
  return own("add") >= 0 ? own("add") : own("selected");
}
