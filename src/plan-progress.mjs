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
// `unknown` lists cart rows the plan does not know. They are never removals.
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
    else unknown.push({ sellerName: String(row.sellerName || ""), cardName: String(row.cardName || ""), condition: String(row.condition || ""), unitPrice: row.unitPrice ?? null, cart: copies(row.quantity) });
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
    inCart: rows.some((row) => !row.add && row.cart > 0),
    rows, unknown, totals
  };
}
