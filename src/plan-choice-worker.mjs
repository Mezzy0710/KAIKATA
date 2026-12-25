// The Plan screen's calculations in a thread of their own: with 60 to 100 cards one step of the search
// takes up to 0.1 s and a whole one several seconds, and the panel must stay usable meanwhile.
// The worker has its own copy of the app's `state`; only the optimizer's inputs are set in it.
import { state } from "./app-context.mjs?v=20261225s";
import { optimizeCart } from "./cart-optimizer.mjs?v=20261225s";
import { preferenceFilter } from "./demand-fill.mjs?v=20261225s";
import { makeVariantKey } from "./offer-groups.mjs?v=20261225s";
import { createPlanChoices } from "./plan-choices.mjs?v=20261225s";
import { createChoiceEngine } from "./plan-choice-engine.mjs?v=20261225s";

function createChoices({ sellers, offerGroups, every, plan, context }) {
  Object.assign(state, context);
  const filters = offerGroups.map((group) => preferenceFilter(context.variantPreferences[group.cardName], makeVariantKey));
  return createPlanChoices({ sellers, offerGroups, everyOffer: () => every, plan, optimize: optimizeCart, accepts: (offer, demandIndex) => filters[demandIndex](offer) });
}

const engine = createChoiceEngine({ createChoices, post: (message) => self.postMessage(message) });
self.addEventListener("message", ({ data }) => engine.receive(data));
