// Planning again while part of the old plan already lies in the user's cart. Pure.
//
// A hold says what the new plan must keep (`kept`: copies in the cart, per demand and listing) and which
// listings have no more to give (`limits`: an offer that was sold, or a cart row the user removed).
//   `parcels` holds what the cart page said a parcel costs (plan-parcels.mjs).
//   planBase()       which listings a confirmed plan buys
//   buildHold()      from the plan that is being left and what the cart holds of it
//   applyHold()      the offers of a run with those facts; splitHeld() turns them into demands for the optimizer:
//                    one that can only be filled by the held listing, and one for the copies still open
//   carryProgress()  the two progress records of the new plan, so that nothing is asked for twice
import { normalizeSellerName as nameKey } from './candidates.mjs?v=20261230a1';
import { sameArticles, withRealParcels } from './plan-parcels.mjs?v=20261230a1';

const whole = value => Math.max(0, Math.trunc(Number(value)) || 0);
const articleOf = offer => String(offer.articleId || offer.stockArticleId || '');
const listingKey = offer => `${offer.sellerIndex}:${offer.itemIndex}`;
// One listing: the cart row of the imported cart, or the article of a seller. sellerIndex may differ between runs.
const isListing = (entry, offer, sellerName) => (Number.isInteger(entry.itemIndex) && Number.isInteger(offer.itemIndex)
  ? entry.itemIndex === offer.itemIndex && entry.sellerIndex === offer.sellerIndex
  : nameKey(entry.sellerName) === nameKey(sellerName) && entry.articleId !== '' && entry.articleId === articleOf(offer));

// The listings a confirmed plan buys, small enough to store: buildHold() must work after a reload, too, when
// the offers it was chosen from may be gone. result: of the optimizer. inputs: the sellers and offers it had.
export function planBase(sessionId, result, { sellers = [], offerGroups = [] }) {
  const allocations = result?.allocations || [], used = new Set(allocations.map(one => one.sellerIndex));
  return {
    sessionId, allocations,
    groups: offerGroups.map((group, index) => ({ cardName: group.cardName, offers: group.offers.filter(offer => allocations.some(one => one.demandIndex === index && one.sellerIndex === offer.sellerIndex && one.itemIndex === offer.itemIndex)) })),
    // A seller of the imported cart is there again after a reload; one from the stock may not be.
    sellers: Object.fromEntries([...used].map(index => [index, { sellerName: sellers[index]?.sellerName || '', seller: sellers[index]?.items?.length ? null : sellers[index] || null }]))
  };
}

// plan: the confirmed plan. progress: planProgress() of what is in the cart now. base: planBase() of that plan. previous: the hold that plan was made with.
// without: index of the plan row to leave out, why: its reason in the panel ("sold" or "changed").
// parcels: real prices of parcels in the cart. free: sellers whose cards may move elsewhere, although they are in the cart.
// all: keep everything that is in the cart; otherwise a plan made from a cart keeps only what was added.
export function buildHold({ plan, progress, base: { allocations = [], groups = [], sellers = {} } = {}, previous = null, without = null, why = 'sold', all = true, parcels = [], free = [], at = new Date().toISOString() }) {
  const wizard = plan.source === 'wizard-capture';
  const rows = plan.rows.map((row, index) => ({ row, ...progress.rows[index] }));
  const ofListing = offer => rows.filter(({ row }) => row.sellerIndex === offer.sellerIndex
    && (row.decision === 'add' ? row.articleId !== '' && String(row.articleId) === articleOf(offer) : row.itemIndex === offer.itemIndex));
  const sum = (list, read) => list.reduce((total, one) => total + read(one), 0);

  const left = new Map(), kept = [], movable = new Set(free.map(nameKey));
  for (const { demandIndex, sellerIndex, itemIndex, quantity } of allocations) {
    const offer = groups[demandIndex]?.offers.find(one => one.sellerIndex === sellerIndex && one.itemIndex === itemIndex);
    if (!offer || movable.has(nameKey(entryOf(offer, sellers).sellerName))) continue;
    const key = listingKey(offer);
    if (!left.has(key)) left.set(key, sum(ofListing(offer), one => (one.add || wizard || all ? Math.min(one.cart, one.keep) : 0)));
    const copies = Math.min(quantity, left.get(key));
    if (!copies) continue;
    left.set(key, left.get(key) - copies);
    kept.push({ demand: groups[demandIndex].cardName, quantity: copies, ...entryOf(offer, sellers), offer, seller: sellers[sellerIndex]?.seller || null });
  }

  const limits = [];
  const limit = (offer, quantity, reason) => limits.push({ ...entryOf(offer, sellers), quantity, reason });
  // Copies the user took out of the cart are not there to be kept again.
  if (!wizard) for (const one of rows) if (!one.add && !one.row.leftOver && one.removed) limit(one.row, one.cart, '');
  if (without !== null && rows[without]) {
    const { row } = rows[without];
    const offer = groups.flatMap(group => group.offers).find(one => one.sellerIndex === row.sellerIndex
      && (row.decision === 'add' ? articleOf(one) === String(row.articleId) : one.itemIndex === row.itemIndex)) || row;
    limit(offer, sum(ofListing(offer), one => one.cart), why);
  }
  const same = (a, b) => isListing(a, b, b.sellerName);
  const older = (previous?.limits || []).filter(entry => !limits.some(one => same(entry, one)));
  const known = [...parcels, ...(previous?.parcels || []).filter(old => !parcels.some(one => nameKey(one.sellerName) === nameKey(old.sellerName) && sameArticles(one.articles, old.articles)))];
  if (!kept.length && !limits.length && !older.length && !known.length) return null;
  return {
    at, kept, limits: [...older, ...limits], ...(known.length ? { parcels: known } : {}),
    inCart: rows.filter(one => !one.add && !one.row.leftOver && one.cart).map(one => ({ sellerIndex: one.row.sellerIndex, itemIndex: one.row.itemIndex, quantity: one.cart })),
    // `row`: if the next plan drops the card again, that plan has to name it as one to remove.
    added: rows.filter(one => (one.add || one.row.leftOver) && one.cart).map(one => ({ sellerName: one.sellerName, articleId: String(one.row.articleId || ''), quantity: one.cart, row: one.row }))
  };
}

// The wanted copies per demand without `copies` of what this plan row buys; null when the plan does not hold them.
// groups: the demands of the cart now, for a demand that never had a count of its own.
export function lessWanted({ base: { allocations = [], groups = [] }, row, copies, wanted, groups: demands = [] }) {
  const next = { ...wanted };
  let left = copies;
  for (const { demandIndex, sellerIndex, itemIndex, quantity } of allocations) {
    const offer = groups[demandIndex]?.offers.find(one => one.sellerIndex === sellerIndex && one.itemIndex === itemIndex);
    if (!left || !offer || sellerIndex !== row.sellerIndex || !(row.decision === 'add' ? articleOf(offer) === String(row.articleId) : itemIndex === row.itemIndex)) continue;
    const name = groups[demandIndex].cardName, now = whole(next[name] ?? demands.find(one => one.cardName === name)?.requiredQuantity ?? 1), less = Math.min(left, quantity, now);
    next[name] = now - less;
    left -= less;
  }
  return left ? null : next;
}

function entryOf(offer, sellers) {
  return {
    sellerIndex: offer.sellerIndex, sellerName: offer.sellerName || sellers[offer.sellerIndex]?.sellerName || offer.sellerDisplayName || '',
    itemIndex: Number.isInteger(offer.itemIndex) ? offer.itemIndex : null, articleId: articleOf(offer)
  };
}

// The sellers and offers of a run, with the held copies in them and the limits applied.
// Returns { sellers, offerGroups, held: [{ group, key, quantity }] }; group is an index into offerGroups.
export function applyHold({ sellers, offerGroups, wanted = {}, hold }) {
  const allSellers = [...sellers], nameOf = offer => allSellers[offer.sellerIndex]?.sellerName;
  const groups = offerGroups.map(group => ({ ...group, offers: group.offers.map(offer => {
    const limit = hold.limits.find(entry => isListing(entry, offer, nameOf(offer)));
    return limit ? { ...offer, quantity: Math.min(offer.quantity, limit.quantity) } : offer;
  }) }));
  const room = groups.map(group => whole(wanted[group.cardName] ?? 1)), held = [], copies = new Map();
  for (const entry of hold.kept) {
    const has = group => group.offers.some(offer => isListing(entry, offer, nameOf(offer)));
    let index = groups.findIndex(group => group.cardName === entry.demand);
    if (index < 0) index = groups.findIndex(has);
    if (index < 0) index = groups.findIndex(group => group.offers.some(offer => offer.cardName === entry.offer.cardName));
    const quantity = Math.min(entry.quantity, room[index] ?? 0);
    if (!quantity) continue;
    let offer = groups[index].offers.find(one => isListing(entry, one, nameOf(one)));
    if (!offer) {
      // The stock it came from is not loaded any more, or its cheaper neighbors pushed it out.
      let sellerIndex = Number.isInteger(entry.itemIndex) ? entry.sellerIndex : allSellers.findIndex(seller => nameKey(seller.sellerName) === nameKey(entry.sellerName));
      if (sellerIndex < 0) sellerIndex = allSellers.push(entry.seller || { sellerName: entry.sellerName, items: [], sellerCountry: 'Unknown' }) - 1;
      offer = { ...entry.offer, sellerIndex };
      groups[index].offers.push(offer);
    }
    room[index] -= quantity;
    const key = listingKey(offer);
    copies.set(key, (copies.get(key) || 0) + quantity);
    held.push({ group: index, key, quantity });
  }
  // What is in the cart can be bought, whatever the seller's page says is left.
  for (const group of groups) group.offers = group.offers.map(offer => {
    const need = copies.get(listingKey(offer)) || 0;
    if (need <= offer.quantity) return offer;
    const own = Number.isInteger(offer.itemIndex) && offer.cartQuantity === undefined ? { cartQuantity: whole(allSellers[offer.sellerIndex]?.items?.[offer.itemIndex]?.quantity) } : {};
    return { ...offer, ...own, quantity: need };
  });
  return { sellers: withRealParcels(allSellers, hold.parcels), offerGroups: groups, held };
}

// Demands for the optimizer. origin[index]: the group of offerGroups each one belongs to.
export function splitHeld({ offerGroups, wanted = {}, held }) {
  const taken = new Map(), open = offerGroups.map(group => whole(wanted[group.cardName] ?? 1));
  for (const { group, key, quantity } of held) { open[group] -= quantity; taken.set(key, (taken.get(key) || 0) + quantity); }
  const groups = offerGroups.map(group => ({ ...group, offers: group.offers.filter(offer => offer.quantity > (taken.get(listingKey(offer)) || 0)) }));
  const amounts = Object.fromEntries(offerGroups.map((group, index) => [group.cardName, open[index]]));
  const origin = offerGroups.map((_, index) => index);
  for (const { group, key, quantity } of held) {
    const source = offerGroups[group], cardName = `${source.cardName} [in your cart ${origin.length}]`;
    groups.push({ ...source, cardName, displayCardName: source.displayCardName || source.cardName, offers: source.offers.filter(offer => listingKey(offer) === key) });
    amounts[cardName] = quantity;
    origin.push(group);
  }
  return { groups, wanted: amounts, origin };
}

// Allocations of a plan for those demands, as ones of the review again.
export function joinHeld(allocations, origin) {
  const byListing = new Map();
  for (const { demandIndex, quantity, ...listing } of allocations) {
    const key = `${origin[demandIndex]}|${listingKey(listing)}`;
    byListing.set(key, { demandIndex: origin[demandIndex], ...listing, quantity: quantity + (byListing.get(key)?.quantity || 0) });
  }
  return [...byListing.values()];
}

// What the new plan starts with. The times are those of the hold, so any later reading of the cart counts.
export function carryProgress(plan, hold) {
  if (!hold) return null;
  const sessionId = plan.optimizationSessionId, quantities = {};
  const stamp = { updatedAt: hold.at };
  const rows = plan.rows.flatMap((row, index) => {
    const add = row.decision === 'add';
    const found = add || row.leftOver ? hold.added.find(one => one.articleId !== '' && one.articleId === String(row.articleId) && nameKey(one.sellerName) === nameKey(row.sellerDisplayName))
      : hold.inCart.find(one => one.sellerIndex === row.sellerIndex && one.itemIndex === row.itemIndex);
    const quantity = add ? Math.min(whole(found?.quantity), whole(row.addQuantity || row.selectedQuantity)) : whole(found?.quantity);
    if (!quantity) return [];
    if (add) quantities[String(row.articleId)] = quantity;
    return [{ row: index, quantity }];
  });
  return { added: { sessionId, quantities, ...stamp }, check: { schemaVersion: 1, sessionId, status: 'ok', message: '', rows, carried: true, loadedAt: hold.at, ...stamp } };
}
