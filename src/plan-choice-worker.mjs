// The Plan screen's calculations in a thread of their own: with 60 to 100 cards one step of the search
// takes up to 0.1 s and a whole one several seconds, and the panel must stay usable meanwhile.
// The worker has its own copy of the app's `state`; only the optimizer's inputs are set in it.
import { state } from "./app-context.mjs?v=20261225z1";
import { optimizeCart } from "./cart-optimizer.mjs?v=20261225z1";
import { preferenceFilter } from "./demand-fill.mjs?v=20261225z1";
import { makeVariantKey } from "./offer-groups.mjs?v=20261225z1";
import { createPlanChoices } from "./plan-choices.mjs?v=20261225z1";
import { createChoiceEngine } from "./plan-choice-engine.mjs?v=20261225z1";

function createChoices({ offerGroups, every, context, ...input }) {
  Object.assign(state, context);
  const filters = offerGroups.map((group) => preferenceFilter(context.variantPreferences[group.cardName], makeVariantKey));
  return createPlanChoices({ ...input, offerGroups, everyOffer: () => every, optimize: optimizeCart, accepts: (offer, demandIndex) => filters[demandIndex](offer) });
}

const engine = createChoiceEngine({ createChoices, post: (message) => self.postMessage(message) });
self.addEventListener("message", ({ data }) => engine.receive(data));
