# Step 7A — shipping headroom and ranked flags

This change adds explanatory shipping headroom to each selected seller row and a ranked
pre-capture list. It does not change optimization or compare results with the Wizard.

## Headroom contract

`src/shipping-headroom.mjs` probes the same shipping rows used by the seller cost model. It
reports additional copies and article value that keep the current shipping price, then records
the next modeled price and its increase as a hypothetical exposure. The 4, 17 and 40 card
weight limits, value thresholds, and per-method limits are read through the existing shipping
calculation. Above 40 cards, the existing linear weight estimate is marked as an estimate.

When a seller dropdown was observed, headroom probes only the seller's own non-fallback rows.
This prevents a cheaper country table row that the seller did not list from creating apparent
free capacity. A fixed shipping override, changed Wizard shipment, unresolved current cost, or
missing eligible method is shown as unknown. These values are not savings.

## Ranked flags

Headroom flags show the modeled shipping price increase and how much room remains. Consolidation
flags are limited to one or two selected copies with a same-card listing already in the current
plan at another seller. Printing identity must match by product ID, or by both set and collector
number when IDs are absent; known language, condition and finish fields must agree. The candidate
plan is re-costed on both affected sellers, including shipping and trustee changes. Wizard
fixed charges, unknown trustee fees, unresolved costs, and non-positive differences do not rank.

The `Check offers` button remains disabled pending Step 8. No page loading or Cardmarket request
was added.

## Verification

`tests/shipping-headroom.mjs` covers below/at/above weight boundaries, the €25 and €100 value
steps, seller-specific method restrictions, override uncertainty, a consolidation example, and
the 2026-12 cart and Wizard fixtures. The existing optimizer and Wizard comparison are untouched.

Limitations: shipping headroom describes the selected plan's current seller rows; it cannot know
future stock or a seller's unpublished methods. Consolidation only uses alternatives visible in
the captured cart and plan, so a lack of a flag is not proof that no better offer exists.
