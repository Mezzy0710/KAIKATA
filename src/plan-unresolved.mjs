// The one form the Plan step shows from here: a seller whose country or shipping price is missing.
import { state, elements, ui } from "./app-context.mjs?v=20261225z6";
import { escapeHtml, escapeAttribute } from "./utils.mjs";
import { formatMoney, COUNTRY_OPTIONS } from "./parser.mjs?v=20261225z6";
import { offerSubtotal } from "./format.mjs?v=20261225z6";
import { groupSelectedOffersBySeller } from "./optimizer-search.mjs?v=20261225z6";
import { runPlanOptimization, candidateCaptureForSeller } from "./candidates-flow.mjs?v=20261225z6";

export function drawUnresolved() {
  const box = elements.optimizationOutput;
  if (!box) return;
  box.innerHTML = state.optimizationResult ? unresolvedTemplate(state.optimizationResult) : "";
}

function unresolvedTemplate(result) {
  const planBySeller = groupSelectedOffersBySeller(result.selectedOffers);
  const costBySeller = new Map(result.sellerCosts.map(cost => [cost.sellerIndex, cost]));
  const unresolvedEntries = result.usedSellers.filter(({ sellerIndex }) =>
    costBySeller.get(sellerIndex)?.source === "unresolved"
  );

  if (!unresolvedEntries.length) {
    return "";
  }

  const count = unresolvedEntries.length;

  return `
    <section class="panel unresolved-sellers-panel" aria-label="Sellers needing shipping resolution">
      <div class="panel-heading">
        <h2>Action required — shipping costs unresolved</h2>
        <span class="status-pill warning">${escapeHtml(`${count} seller${count === 1 ? "" : "s"}`)}</span>
      </div>
      <p class="panel-description">Fill in the form for each seller below, then apply to recalculate.</p>
      ${unresolvedEntries.map(({ seller, sellerIndex }) => {
        const sellerCost = costBySeller.get(sellerIndex);
        const offers = planBySeller.get(sellerIndex) || [];
        const cardCount = offers.reduce((sum, o) => sum + Number(o.requiredQuantity || o.quantity || 1), 0);
        const articleValue = sellerCost?.articleValue ?? offerSubtotal(offers);
        const reason = sellerCost?.shippingDebug?.reason || "Shipping cost could not be determined";
        return `
          <div class="unresolved-seller-row" id="resolve-seller-${escapeAttribute(String(sellerIndex))}">
            <div class="unresolved-seller-info">
              <strong class="unresolved-seller-name">${escapeHtml(seller.sellerName)}</strong>
              <span class="unresolved-seller-meta">${escapeHtml(`${cardCount} card${cardCount === 1 ? "" : "s"} · ${formatMoney(articleValue)}`)}</span>
              <span class="unresolved-reason note-text">${escapeHtml(reason)}</span>
            </div>
            <form class="unresolved-fix-form" data-seller-index="${escapeAttribute(String(sellerIndex))}">
              <label class="field">
                <span>Country</span>
                <select class="unresolved-country-select" name="sellerCountry">
                  <option value="">-- Select country --</option>
                  ${COUNTRY_OPTIONS.map(country => `<option value="${escapeAttribute(country)}" ${seller.sellerCountry === country ? "selected" : ""}>${escapeHtml(country)}</option>`).join("")}
                </select>
              </label>
              <label class="field">
                <span>Shipping cost override (EUR, optional)</span>
                <input type="number" class="unresolved-cost-input" name="shippingCostOverride" step="0.01" min="0" placeholder="Leave blank to auto-calculate" value="${seller.shippingCostOverride !== null && seller.shippingCostOverride !== undefined ? escapeAttribute(String(seller.shippingCostOverride)) : ""}">
              </label>
              <button type="button" class="primary-button unresolved-apply-btn" data-action="apply-unresolved" data-seller-index="${escapeAttribute(String(sellerIndex))}">Apply &amp; Recalculate</button>
            </form>
          </div>
        `;
      }).join("")}
    </section>
  `;
}

// "Apply & Recalculate": one listener on the box, set up at boot.
export function applyUnresolved(event) {
  const press = event.target.closest("[data-action='apply-unresolved']");
  const form = press?.closest(".unresolved-fix-form");
  if (!form) return;
  const sellerIndex = Number(press.dataset.sellerIndex);
  // Candidate-only sellers are rebuilt from their capture on every run, so fixes go there.
  const seller = state.parsed.sellers[sellerIndex] || candidateCaptureForSeller(sellerIndex);
  if (!seller) return;
  const country = form.querySelector(".unresolved-country-select")?.value;
  if (country) {
    seller.sellerCountry = country;
    seller.countrySource = "manual";
  }
  const cost = parseFloat(form.querySelector(".unresolved-cost-input")?.value.trim() || "");
  seller.shippingCostOverride = Number.isFinite(cost) ? cost : null;
  state.optimizationResult = runPlanOptimization();
  ui.render();
  document.getElementById(`resolve-seller-${sellerIndex}`)?.scrollIntoView({ behavior: "smooth", block: "center" });
}
