// Wants-stock candidates: build the optimizer context, run, load from the extension.
import { state, ui } from "./app-context.mjs?v=20261227c1";
import { buildOfferGroups, normalizeOfferKey, makeVariantKey } from "./offer-groups.mjs?v=20261227c1";
import { mergeCandidateOffers, normalizeSellerName } from "./candidates.mjs?v=20261227c1";
import { optimizeWithCandidates } from "./candidate-impact.mjs?v=20261227c1";
import { preferenceFilter } from "./demand-fill.mjs?v=20261227c1";
import { createPlanChoices } from "./plan-choices.mjs?v=20261227c1";
import { optimizeCart } from "./cart-optimizer.mjs?v=20261227c1";
import { isBetterScore } from "./optimizer-search.mjs?v=20261227c1";
import { host } from "./host.mjs?v=20261227c1";
import { bestSingleResult, importedResult, otherResults, unshownCopies, withResultOffers } from "./wizard-results.mjs?v=20261227c1";
import { copiesFor, costOfOthers, wantedCopies } from "./same-cards.mjs?v=20261227c1";
import { estimateCurrentTotal } from "./seller-cost.mjs?v=20261227c1";
import { applyHold, joinHeld, splitHeld } from "./plan-hold.mjs?v=20261227c1";
import { withCardOffers, withoutDominated } from "./card-offers.mjs?v=20261227c1";
import { buildSellerShippingRecords } from "./shipping-calibration.mjs?v=20261227c1";
import { buildShippingIndex } from "./parser.mjs?v=20261227c1";
import { adaptSelectedWants, candidateOfferEligible, wantMayShow, wizardOfferEligible } from "./offer-demand-adapter.mjs?v=20261227c1";

// "Skip, plan with the cart only" in the side panel: saved captures stay out of the plan.
// Returns whether it changed.
let cartOnly = false;
export function setPlanCartOnly(value) {
  const changed = cartOnly !== Boolean(value);
  cartOnly = Boolean(value);
  return changed;
}
// What an earlier plan already put into the user's cart, and the offers that are gone (plan-hold.mjs). Null: plan freely.
let hold = null;
export const planHold = () => hold;
export function setPlanHold(value) {
  if (hold !== value && state.optimizationResult) state.optimizationStale = true;
  hold = value;
}
// The wants list applied to the current cart or Wizard result, its rows with the conditions the user chose;
// a new import has none.
let applied = { parsed: null, listId: "", wants: [] };
const appliedListId = () => applied.parsed === state.parsed && state.activeDemandGroups ? applied.listId : "";

// Once a wants list is applied, only its stock may enter a plan or a saving. Checked here, at the
// moment of use: the captures in memory can still be those of the list used before.
export function stockCaptures() {
  const listId = appliedListId();
  return (listId ? state.candidateSellers.filter((capture) => String(capture.wantsListId || "") === listId) : state.candidateSellers).map(buyable);
}
// Offers of sellers who do not ship here reach no plan. The same capture always gives the same object (planBasis).
const buyableOf = new WeakMap();
function buyable(capture) {
  if (!capture?.offers?.some((offer) => offer?.unavailable === true)) return capture;
  if (!buyableOf.has(capture)) buyableOf.set(capture, { ...capture, offers: capture.offers.filter((offer) => offer?.unavailable !== true) });
  return buyableOf.get(capture);
}
// The Wizard results beside the imported one. They belong to the order, not to the seller stock: a
// plan "with the cart only" uses them too. A cart takes none: Cardmarket may give copies in a cart a
// new article ID, and the result's copy of the same card would then count as a second one.
const wizardOffers = () => (isWizard() ? otherResults(state.wizardResults, state.parsed.sellers) : []);
// A stock page shows the articles of one wants list: only one that fits a row of it can be missing there.
// The stored lists come from the panel; stock of a list that was never read proves nothing.
const wantsOf = (capture) => {
  const listId = String(capture.wantsListId || "");
  return listId && listId === appliedListId() ? applied.wants : state.wantsLists?.[listId]?.capture?.data.wants;
};
const someWant = (offer, capture, fits) => Boolean(wantsOf(capture)?.some((want) => normalizeOfferKey(want.cardName) === normalizeOfferKey(offer.cardName) && fits(want)));
export const stockCovers = (offer, capture) => someWant(offer, capture, (want) => candidateOfferEligible({ want, offer }));
// For a warning less is needed: where the list leaves a rule unknown, the page may still have shown the article.
const stockMayCover = (offer, capture) => !wantsOf(capture) || someWant(offer, capture, (want) => wantMayShow(want, offer));
const withOtherResults = (captures) => (isWizard()
  ? withResultOffers(captures, wizardOffers(), { wantsListId: appliedListId(), imported: importedResult(state.parsed), covers: stockCovers }) : captures);
export const planCaptures = () => withCards(withOtherResults(cartOnly ? [] : stockCaptures()));

// The card pages (card-offers.mjs) of the last 24 hours. They need rules to choose by: an applied wants list or
// the Wizard's own choices. The plan "with the cart only" does without them, like without the stock.
const NO_PAGES = [];
const cardReadings = () => (cartOnly || !(state.activeDemandGroups || isWizard()) ? NO_PAGES : state.cardPages);
let joined = null; // the same captures for the same inputs: a plan asks several times
function withCards(captures) {
  const readings = cardReadings();
  if (!readings.length) return captures;
  const key = JSON.stringify([state.desiredQuantityByCard, state.variantPreferences]), basis = [state.parsed, state.activeDemandGroups, readings, cartOnly, ...stockCaptures(), ...wizardOffers()];
  if (joined?.key === key && joined.basis.length === basis.length && basis.every((value, index) => value === joined.basis[index])) return joined.captures;
  const all = withCardOffers(captures, readings, { wantsListId: appliedListId(), imported: state.parsed.sellers });
  const served = demandsByArticle(all);
  joined = { key, basis, captures: withoutDominated(all, (offer) => served.get(String(offer.idArticle)) || []) };
  return joined.captures;
}
// Article → the demands whose rules and preferences it meets: [{ demand, wanted }].
function demandsByArticle(captures) {
  const { offerGroups } = mergeStock(state.parsed.sellers, state.activeDemandGroups || buildOfferGroups(state.parsed.sellers), captures, { everyOffer: true });
  const served = new Map();
  offerGroups.forEach((group, demand) => {
    const wanted = state.desiredQuantityByCard[group.cardName] ?? 1;
    if (wanted > 0) for (const { source, articleId } of group.offers) if (source === "candidate") served.set(articleId, [...(served.get(articleId) || []), { demand, wanted }]);
  });
  return served;
}
// The offers of these readings that the order could use: [{ demandIndex, offer }].
export function usableCardOffers(readings) {
  const served = demandsByArticle(withCardOffers([], readings, { wantsListId: appliedListId() }));
  return readings.flatMap(({ offers }) => offers.flatMap((offer) => (served.get(String(offer.idArticle)) || []).map(({ demand }) => ({ demandIndex: demand, offer }))));
}

// The one merge of captures into the cart's offers, with the user's demand and preferences.
export function mergeStock(sellers, offerGroups, captures, { everyOffer = false } = {}) {
  return mergeCandidateOffers({
    cartSellers: sellers,
    offerGroups,
    candidateSellers: captures,
    cardKey: (name) => normalizeOfferKey(name),
    variantKey: makeVariantKey,
    variantPreferences: state.variantPreferences,
    desiredQuantityByCard: state.desiredQuantityByCard,
    cartReadAt: state.parsed?.extractedAt || "",
    everyOffer,
    candidateEligible: ({ group, offer }) => (group.wizardSelection && !group.selectedWant ? wizardOfferEligible(group, offer) : candidateOfferEligible({
      want: group.selectedWant,
      offer,
      allowedUnknownReasons: group.allowedUnknownWantReasons || []
    }))
  });
}

// Cart offers plus wants-page candidates captured by the extension (if any).
export function offerContext() {
  const sellers = state.parsed.sellers || [];
  const offerGroups = state.activeDemandGroups || buildOfferGroups(sellers);
  const captures = planCaptures();
  if (!captures.length) {
    return { sellers, offerGroups, stats: null };
  }
  const context = mergeStock(sellers, offerGroups, captures);
  state.candidateStats = context.stats;
  return context;
}

// The search is a heuristic and can miss its best plan among more offers. So with several Wizard results
// the plan is also made from each result alone, without the seller stock, and without each of the results,
// and the cheapest one is shown: reading one more page should never cost money. In a large order only as
// many of those plans as fit into about three seconds (by its size, so the same order gives the same plan).
// The same with card pages: the plan is also made without them.
const EXTRA_PLANS_SIZE = 1200;
function optimizeWithResults(sellers, offerGroups, wanted = state.desiredQuantityByCard) {
  const costs = new Map(); // the same parcels come up again and again
  const missing = (result) => result.insufficientGroups.reduce((sum, group) => sum + group.missingQuantity, 0);
  const keys = (result) => ({ unresolvedCount: result.unresolvedCount, resolvedTotal: result.resolvedTotal, sellerCount: result.usedSellers.length });
  const better = (plan, than) => missing(plan) < missing(than) || (missing(plan) === missing(than) && isBetterScore(keys(plan), keys(than)));
  let best = optimizeCart(sellers, offerGroups, { costs, wanted });
  const cards = cardReadings();
  if (cards.length) {
    const others = articlesOf([...stockCaptures(), ...wizardOffers().flatMap((result) => result.data.sellers)]);
    const plan = optimizeCart(sellers, offerGroups, { costs, wanted, allows: (offer) => offer.source !== "candidate" || others.has(String(offer.articleId)) });
    if (better(plan, best)) best = plan;
  }
  const results = wizardOffers();
  if (!results.length) return best;
  const parts = [state.parsed.sellers, ...results.map((result) => result.data.sellers), ...(cartOnly ? [] : [stockCaptures()])].filter((entries) => entries.length).map(articlesOf);
  const size = offerGroups.reduce((sum, group) => sum + group.offers.length * (wanted[group.cardName] ?? 1), 0);
  const without = parts.length > 2 ? parts.map((_, left) => parts.filter((_part, index) => index !== left)).reverse() : []; // the stock comes first
  for (const kept of [...parts.map((part) => [part]), ...without.slice(0, Math.max(1, Math.floor(EXTRA_PLANS_SIZE / size)))]) {
    const plan = optimizeCart(sellers, offerGroups, { costs, wanted, allows: (offer) => kept.some((part) => part.has(String(offer.articleId))) });
    if (better(plan, best)) best = plan;
  }
  return best;
}

const articlesOf = (entries) => new Set(entries.flatMap((seller) => (seller.articles || seller.items || seller.offers || []).map((article) => String(article.idArticle ?? article.articleId))));

// The saving of a Wizard plan compares with the best single result that can still be ordered today: not
// with one whose cards were sold since, and not with a dearer one than necessary.
function compareWithResults(result) {
  const { total, soldOut } = bestSingleResult(importedResult(state.parsed), wizardOffers(), cartOnly ? [] : stockCaptures(), stockCovers, buildShippingIndex(state.shippingData), costOfWantedIn());
  if (soldOut) result.costNotes.push("Cards of the imported Wizard result were sold since.");
  if (soldOut && total === null) result.savings = null;
  else if (result.savings !== null && total !== null && (soldOut || total < result.comparisonTotal)) {
    result.savings += total - result.comparisonTotal;
    result.comparisonTotal = total;
  }
}

// The copies of the cart or imported result the user still wants, null when that is all of them. Once per run.
function wantedNow() {
  if (!lastRun) return null;
  if (lastRun.wantedNow === undefined) lastRun.wantedNow = wantedCopies(state.parsed.sellers, state.activeDemandGroups || buildOfferGroups(state.parsed.sellers), state.desiredQuantityByCard);
  return lastRun.wantedNow;
}
// A saving is never a card that was given up: the copies nobody wants leave the comparison, and so do their parcels.
function compareWanted(result) {
  const wanted = wantedNow();
  if (!wanted) return;
  const { sellers } = state.parsed, { kept } = wanted;
  result.unwantedCopies = wanted.left;
  result.comparisonShipments = new Set([...kept.keys()].map((key) => key.split(":")[0])).size;
  if (!Number.isFinite(result.comparisonTotal)) return;
  const prices = new Map(result.priceChanges.map((change) => [`${change.sellerIndex}:${change.itemIndex}`, change.unitPrice]));
  const cartCardCountBySeller = new Map(sellers.map((seller, index) => [index, seller.items.reduce((sum, item) => sum + Number(item.quantity || 1), 0)]));
  const { recordsBySellerIndex } = buildSellerShippingRecords({ shippingRecords: buildShippingIndex(state.shippingData), sellers, cartCardCountBySeller });
  const others = costOfOthers(sellers, kept, { priceOf: (seller, item) => prices.get(`${seller}:${item}`), recordsOf: (index) => recordsBySellerIndex.get(index) });
  result.comparisonTotal = Number.isFinite(others) ? roundCents(result.comparisonTotal - others) : null;
  if (result.savings !== null) result.savings = result.comparisonTotal === null ? null : roundCents(result.comparisonTotal - result.selectedTotal);
}
// The same for one Wizard result at today's prices (bestSingleResult).
function costOfWantedIn() {
  const wanted = wantedNow();
  if (!wanted) return null;
  const wished = [...wanted.kept].map(([key, quantity]) => {
    const [seller, item] = key.split(":"), { cardName, productId } = state.parsed.sellers[seller].items[item];
    return { cardName, productId, quantity };
  });
  return (sellers, available, recordsOf, isImported) => {
    const kept = isImported && [...wanted.kept].every(([key, quantity]) => available.get(key) >= quantity) ? wanted.kept : isImported ? null : copiesFor(sellers, wished, available);
    if (!kept) return null;
    const total = estimateCurrentTotal(sellers), others = costOfOthers(sellers, kept, { recordsOf });
    return total !== null && Number.isFinite(others) ? roundCents(total - others) : NaN;
  };
}

// What only the app knows about a plan: the saving against the best Wizard result, copies the newest
// reading does not show, wants rows that need review. For the plan of a run and for one the user chose
// instead (plan-choices.mjs), once each.
// With a hold the optimizer had more demands than the review (splitHeld): the finished plan is a copy
// whose allocations name those of the review again. The same plan always gives the same object.
const finishedPlans = new WeakMap();
export function finishPlan(plan) {
  if (finishedPlans.has(plan)) return finishedPlans.get(plan);
  const result = lastRun?.split ? { ...plan, warnings: [...plan.warnings], costNotes: [...plan.costNotes], allocations: joinHeld(plan.allocations, lastRun.split.origin) } : plan;
  finishedPlans.set(plan, result).set(result, result);
  compareWanted(result);
  if (isWizard()) {
    compareWithResults(result);
    result.unshownCopies = unshownCopies(withoutHeld(result.selectedOffers), [importedResult(state.parsed), ...wizardOffers()], cartOnly ? [] : stockCaptures(), stockMayCover);
  }
  separateNewCards(result, plan);
  if (state.demandAmbiguities.length) {
    result.warnings.push(`${state.demandAmbiguities.length} want row(s) need review; unresolved restrictions were not relaxed.`);
  }
  return result;
}

// Cards the cart or Wizard result never held (newCard, offer-demand-adapter.mjs) cost money that is no loss: the
// saving counts the others alone, and addedCost is the rest of the total. The others alone cost at most what the
// best plan without the new cards costs, and at most what they cost in this very plan. A plan the user chose
// instead is as much dearer for them as it is in all, unless their part of it is cheaper.
function separateNewCards(result, plan) {
  const isNew = lastRun ? newDemands(lastRun) : [];
  if (!isNew.length) return;
  result.addedCost = null;
  if (result.partialPlan || result.totalIncomplete) return;
  const alone = lastRun.withoutNew ??= costWithoutNew(lastRun);
  const cost = Math.min(plan.selectedTotal, partWithoutNew(lastRun, plan), Math.max(alone.best, plan.selectedTotal - alone.added));
  if (!Number.isFinite(cost)) { result.savings = null; return; }
  result.addedCost = roundCents(plan.selectedTotal - cost);
  if (result.savings !== null) result.savings = roundCents(result.savings + result.addedCost);
}
const roundCents = (value) => Math.round(value * 100) / 100 + 0; // never -0
const runGroups = (run) => run.split?.groups || run.inputs.offerGroups;
const runWanted = (run) => run.split?.wanted || state.desiredQuantityByCard;
const newDemands = (run) => runGroups(run).filter((group) => group.newCard && runWanted(run)[group.cardName] > 0).map((group) => group.cardName);
const wantedWithoutNew = (run) => ({ ...runWanted(run), ...Object.fromEntries(newDemands(run).map((name) => [name, 0])) });
const totalOf = (result) => (result.partialPlan || result.totalIncomplete ? Infinity : result.selectedTotal);
function costWithoutNew(run) {
  const best = Math.min(run.result.selectedTotal, totalOf(optimizeWithResults(run.inputs.sellers, runGroups(run), wantedWithoutNew(run))), partWithoutNew(run, run.result));
  return { best, added: run.result.selectedTotal - best };
}
// The plan's own offers for the other cards, as an order of their own.
function partWithoutNew(run, plan) {
  const { every } = choiceInput(run), left = new Set(newDemands(run));
  const picks = plan.allocations.filter(({ demandIndex }) => !left.has(every[demandIndex].cardName));
  return totalOf(optimizeCart(run.inputs.sellers, every, { picks, wanted: wantedWithoutNew(run) }));
}

// What became of every loaded offer in the last run, for "Checked but not used" in the panel.
let outcomes = [];
export const stockOutcomes = () => outcomes;
// Seller name → country, for every seller whose offers were loaded for that run.
export const stockCountries = () => new Map((lastRun?.captures || []).map((capture) => [normalizeSellerName(capture.sellerName), capture.sellerCountry || ""]));

// Optimizes the cart alone and, with wants stock, cart + stock; shows the stock plan
// only when it beats the cart (src/candidate-impact.mjs). Returns the plan to show.
export function runPlanOptimization() {
  const sellers = state.parsed.sellers || [];
  const cart = { sellers, offerGroups: state.activeDemandGroups || buildOfferGroups(sellers) };
  const captures = planCaptures();
  const merged = captures.length ? offerContext() : null;
  const held = hold && applyHold({ ...(merged || cart), wanted: state.desiredQuantityByCard, hold });
  const split = held && splitHeld({ ...held, wanted: state.desiredQuantityByCard });
  const { result, impact, inputs } = optimizeWithCandidates({
    // With a hold the stock is no extra any more: part of it may be in the cart already.
    cart: held || cart,
    merged: held ? null : merged,
    optimize: split ? (all) => optimizeWithResults(all, split.groups, split.wanted) : optimizeWithResults,
    captures: held ? [] : captures,
    excluded: { ...state.candidateExcluded, otherWantsList: (state.candidateExcluded?.otherWantsList || 0) + state.candidateSellers.length - stockCaptures().length },
    fallback: state.candidateFallback,
    // The side panel always shows a total, also when a Wizard seller's shipping price could not be read.
    estimateTrustee: host.surface === "panel"
  });
  state.candidateImpact = impact;
  outcomes = (merged?.outcomes || []).map((one) => {
    const limit = hold?.limits.find((entry) => entry.reason && !entry.quantity && entry.articleId === String(one.offer.idArticle) && normalizeSellerName(entry.sellerName) === normalizeSellerName(one.sellerName));
    return limit ? { ...one, reason: limit.reason } : one;
  });
  lastRun = { result, inputs, cart, captures, hold, split, basis: planBasis() };
  if (impact.timings?.candidateMs !== null) {
    console.info("[KAIKATA] cart-only vs cart + wants stock", impact.state, impact.timings);
  }
  return finishPlan(result);
}

// Copies in the user's cart are missing from the seller's page: that is no reason to doubt them.
function withoutHeld(offers) {
  if (!hold) return offers;
  return offers.flatMap((offer) => {
    const inCart = hold.kept.filter((entry) => entry.articleId && entry.articleId === String(offer.articleId) && normalizeSellerName(entry.sellerName) === normalizeSellerName(offer.sellerName))
      .reduce((sum, entry) => sum + entry.quantity, 0);
    return inCart < offer.requiredQuantity ? [{ ...offer, requiredQuantity: offer.requiredQuantity - inCart }] : [];
  });
}

// Every offer a plan of the last run can hold, also one the optimizer did not compare but the user chose: for planBase().
export function lastInputs() {
  if (!lastRun) return { sellers: [], offerGroups: [] };
  const every = everyOffer(lastRun).offerGroups, id = (offer) => `${offer.sellerIndex}:${offer.itemIndex}`;
  return { sellers: lastRun.inputs.sellers, offerGroups: lastRun.inputs.offerGroups.map((group, index) => {
    const known = new Set(group.offers.map(id));
    return { ...group, offers: [...group.offers, ...every[index].offers.filter((offer) => !known.has(id(offer)))] };
  }) };
}

// The choices beside the plan of the last run (plan-choices.mjs), also with stock that did not beat
// the cart. Null once the cart, the wants, the preferences, the stock or the hold are no longer those of the run.
let lastRun = null;
const planBasis = () => [state.parsed, state.activeDemandGroups, state.shippingData, JSON.stringify([state.desiredQuantityByCard, state.variantPreferences, cartOnly]), hold, cardReadings(), ...stockCaptures(), ...wizardOffers()];
function currentRun() {
  const basis = planBasis();
  return lastRun && basis.length === lastRun.basis.length && basis.every((value, index) => value === lastRun.basis[index]) ? lastRun : null;
}
const everyOffer = (run) => (run.every ??= heldOffers(run, run.captures.length ? mergeStock(run.cart.sellers, run.cart.offerGroups, run.captures, { everyOffer: true }) : run.inputs));
const heldOffers = (run, offers) => (run.hold && run.captures.length ? applyHold({ ...offers, wanted: state.desiredQuantityByCard, hold: run.hold }) : { ...offers, held: null });
// What the choices calculate with. With a hold these are the demands of splitHeld(): copies in the user's
// cart are demands of their own behind those of the review, and nothing beside the plan moves them.
function choiceInput(run) {
  const { split, inputs } = run, every = everyOffer(run), desired = state.desiredQuantityByCard;
  return {
    sellers: inputs.sellers, offerGroups: split?.groups || inputs.offerGroups, plan: run.result,
    every: split ? (every.held ? splitHeld({ ...every, wanted: desired }).groups : split.groups) : every.offerGroups,
    heldFrom: split ? inputs.offerGroups.length : Infinity,
    settled: split ? inputs.offerGroups.map((group) => group.cardName).filter((name) => split.wanted[name] === 0 && desired[name] !== 0) : [],
    wanted: split?.wanted || desired
  };
}
// The same object until the next run.
export function currentPlanChoices() {
  const run = currentRun();
  if (!run) return null;
  if (run.choices) return run.choices;
  const { every, wanted, ...input } = choiceInput(run);
  const filters = input.offerGroups.map((group) => preferenceFilter(state.variantPreferences[group.cardName], makeVariantKey));
  return run.choices = createPlanChoices({
    ...input, everyOffer: () => every,
    optimize: (sellers, groups, options) => optimizeCart(sellers, groups, { ...options, wanted }),
    accepts: (offer, demandIndex) => filters[demandIndex](offer)
  });
}
// The plan of that run, and all that plan-choice-worker.mjs needs to build the same choices.
export const currentRunPlan = () => currentRun()?.result || null;
// The sellers of that run with the shipping rows it calculated with, and the table itself (dear-cards.mjs).
export function planCosts() {
  const run = currentRun();
  if (!run) return null;
  if (run.costs) return run.costs;
  const { sellers } = run.inputs, records = buildShippingIndex(state.shippingData);
  const cartCardCountBySeller = new Map(sellers.map((seller, index) => [index, seller.items.reduce((sum, item) => sum + Number(item.quantity || 1), 0)]));
  return run.costs = { sellers, records, sellerRecords: buildSellerShippingRecords({ shippingRecords: records, sellers, cartCardCountBySeller }).recordsBySellerIndex };
}
export function planChoicesInput() {
  const run = currentRun();
  if (!run) return null;
  const { wanted, ...input } = choiceInput(run);
  return { ...input, context: { shippingData: state.shippingData, desiredQuantityByCard: wanted, variantPreferences: state.variantPreferences } };
}

export function applyWantsCapture(capture, overrides = {}, { addMissing = false } = {}) {
  const listId = String((capture?.data || capture)?.id || "");
  const listChanged = appliedListId() !== listId;
  const base = buildOfferGroups(state.parsed.sellers || []);
  const adapted = adaptSelectedWants({ capture, offerGroups: base, overrides, missingAsDemand: isWizard(), addMissing });
  state.activeDemandGroups = adapted.groups;
  state.desiredQuantityByCard = adapted.desiredQuantityByCard;
  state.demandAmbiguities = adapted.ambiguities;
  state.demandWarnings = adapted.warnings;
  state.optimizationResult = null;
  state.optimizationStale = true;
  state.candidateImpact = null;
  applied = { parsed: state.parsed, listId, wants: adapted.wants };
  ui.render();
  // Which stock counts depends on the applied list; the cart's own lists no longer matter.
  if (listChanged) void loadCandidatesFromExtension();
  return adapted;
}

const isWizard = () => state.parsed?.source === "wizard-capture";

// Asks the extension for wants-page captures: after every cart import, and again when
// captures change (extension page), or a wants list
// is applied. Only stock of the applied list counts. Before one is applied: of the cart's own
// lists, and for a Wizard result, which names none, of the list selected in the panel.
export async function loadCandidatesFromExtension({ onReturn = false } = {}) {
  if (!state.parsed.sellers?.length) return;
  const parsedAtRequest = state.parsed;
  const listId = appliedListId();
  // The extension only sends captures < 24 h old from the cart's wants list(s).
  const response = await host.getCandidates({ wantsListIds: listId ? [listId] : state.parsed.wantsListIds || [] });
  if (state.parsed !== parsedAtRequest || appliedListId() !== listId) return;
  const sent = response.ok ? response.sellers || [] : [];
  // The host also sends stock of the selected list, or of every list when it knows none.
  const received = listId ? sent.filter((capture) => String(capture.wantsListId || "") === listId)
    : isWizard() && response.fallback ? [] : sent;
  // Extension 1.1.x flags stale captures instead of filtering them.
  const staleFlagged = received.filter((capture) => capture.stale).length;
  const sellers = received.filter((capture) => !capture.stale);
  const excluded = {
    stale: (Number(response.excluded?.stale) || 0) + staleFlagged,
    otherWantsList: (Number(response.excluded?.otherWantsList) || 0) + sent.length - received.length
  };
  const signature = `${sellers.map((capture) => `${capture.sellerName}|${capture.capturedAt}|${capture.offers?.length}`).join(";")}#${excluded.stale}/${excluded.otherWantsList}`;
  if (onReturn && (!response.ok || signature === state.candidateSignature)) return;
  state.candidateSignature = signature;
  state.candidateExcluded = excluded;
  state.candidateFallback = Boolean(response.ok && !listId && !isWizard() && (response.fallback ?? !(state.parsed.wantsListIds || []).length));
  if (onReturn && state.optimizationResult && !cartOnly) {
    state.optimizationStale = true;
  }
  if (!sellers.length) {
    state.candidateSellers = [];
    state.candidateStats = null;
    state.candidateStatus = response.ok ? "none" : "unavailable";
    ui.render();
    return;
  }
  state.candidateStatus = "loaded";
  state.candidateSellers = sellers;
  const { stats } = offerContext();
  console.info("[KAIKATA] wants-page candidates", stats);
  if (!cartOnly) state.optimizationStale = true;
  ui.render();
}

export function candidateCaptureForSeller(sellerIndex) {
  const seller = state.optimizationResult?.usedSellers.find((entry) => entry.sellerIndex === sellerIndex)?.seller;
  return seller ? state.candidateSellers.find((capture) => normalizeSellerName(capture.sellerName) === normalizeSellerName(seller.sellerName)) : null;
}
