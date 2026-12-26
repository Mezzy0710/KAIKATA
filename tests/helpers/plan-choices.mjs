// The user's choices on the Plan screen without a panel: the September and December carts, the state
// of panel-plan-choices.mjs and its engine, whose messages wait until a test lets them run.
import { currentPlanChoices, currentRunPlan, finishPlan, planChoicesInput, runPlanOptimization } from "../../src/candidates-flow.mjs?v=20261227d1";
import { host } from "../../src/host.mjs?v=20261227d1";
import { parseExtractedCartPayload } from "../../src/importer.mjs?v=20261227d1";
import { createPlanChoicesPanel } from "../../src/panel-plan-choices.mjs?v=20261227d1";
import { createChoiceEngine } from "../../src/plan-choice-engine.mjs?v=20261227d1";
import { buildOfferGroups, capture, findItem, read, round, SOURCES, start, state, stockRow } from "./december.mjs";

console.info = () => {};
host.surface = "panel";

// The panel around the choices: what panel-step-views.mjs does, without a screen. Messages of the
// engine wait in `queue`, so a test decides how far a calculation gets.
export function panel({ fixed = false, saved = null, ready = true, exact = null } = {}) {
  const queue = [], self = { toasts: [], undo: null, fixed, ready, open: true, asked: 0, allow: true, sent: [] };
  state.optimizationResult = runPlanOptimization();
  state.optimizationStale = false;
  const choices = createPlanChoicesPanel({
    read: () => ({ choices: state.optimizationStale ? null : currentPlanChoices(), base: currentRunPlan(), result: state.optimizationResult, fixed: self.fixed, ready: self.ready, open: self.open }),
    adopt: (result) => (state.optimizationResult = finishPlan(result)),
    release: async () => { self.asked += 1; if (self.allow) self.fixed = false; return self.allow; },
    createRunner: (onMessage) => {
      const engine = createChoiceEngine({ createChoices: (input) => input.choices, post: onMessage, schedule: (step) => queue.push(step), slice: 0 });
      return { local: true, send: (message) => { self.sent.push(message.type); engine.receive(message); } };
    },
    changed: () => choices.sync(), toast: (text, undo) => { self.toasts.push(text); self.undo = undo; }, exact, input: planChoicesInput
  });
  if (saved) choices.restore(JSON.parse(JSON.stringify(saved)));
  choices.sync();
  return Object.assign(self, {
    choices, queue,
    // done: ends the search after a press but leaves out the figures of every other offer, which take most of the time.
    done(change) { self.open = false; return change.then(() => { choices.sync(); return self.drain(); }); },
    settle(steps) { self.open = true; choices.sync(); return self.drain(steps); },
    drain(steps = Infinity) { while (queue.length && steps-- > 0) queue.shift()(); return choices.view(); },
    rerun() { state.optimizationResult = runPlanOptimization(); state.optimizationStale = false; choices.sync(); }
  });
}
export const total = () => round(state.optimizationResult.selectedTotal);
export const rowsOf = (view) => view.rows.map(({ parcels, text, selected }) => `${parcels} ${text}${selected ? " *" : ""}`);
export const articlesOf = (result) => result.selectedOffers.map((offer) => `${offer.sellerName}|${offer.articleId || offer.itemIndex}|${offer.requiredQuantity}`).sort();
export const copies = (result) => result.selectedOffers.reduce((sum, offer) => sum + offer.requiredQuantity, 0);
export const ready = (view) => view.offers.filter(({ figure }) => figure?.state === "ready");

export const september = async () => {
  start(parseExtractedCartPayload(await read("fixtures/real-cart-2026-09.txt"), state.shippingData).parsed);
  state.desiredQuantityByCard = Object.fromEntries(buildOfferGroups(state.parsed.sellers).map((group) => [group.cardName, 1]));
};
export const [, decemberCart] = SOURCES[0];
// Two sellers that hold the dearer cards of the December cart as well.
export function stocked(prepare = decemberCart) {
  prepare();
  const items = ["Cavern of Souls", "Crystalline Entity", "Hardened Scales"].map(findItem);
  state.candidateSellers = ["Seller08", "FreshSeller"].map((name, at) => capture(name, items.map((entry, index) => stockRow(entry, { idArticle: String(7000 + at * 10 + index), price: round(entry.item.price + 0.4 + at * 0.3 + index * 0.1), available: 3 }))));
}
