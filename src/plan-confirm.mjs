// Confirmed plan building and sending, plan text.
import { state } from "./app-context.mjs?v=20261225z2";
import { anyPrintingListings, buildConfirmedPlan } from "./confirmed-plan.mjs?v=20261225z2";
import { host } from "./host.mjs?v=20261225z2";
import { carryProgress, planBase } from "./plan-hold.mjs?v=20261225z2";
import { lastInputs, planHold } from "./candidates-flow.mjs?v=20261225z2";
import { groupSelectedOffersBySeller } from "./optimizer-search.mjs?v=20261225z2";
import { offerSubtotal, roundMoney, formatEstimatedMoney } from "./format.mjs?v=20261225z2";
import { formatMoney } from "./parser.mjs?v=20261225z2";
import { SHIPPING_DATA_INCLUDES_CARDMARKET_FEE } from "./shipping.mjs?v=20261225z2";
import { unresolvedOfferRows } from "./offer-groups.mjs?v=20261225z2";

export async function buildCurrentConfirmedPlan() {
  const unresolved = unresolvedOfferRows(state.parsed.sellers || []);
  if (unresolved.length) {
    return {
      ok: false,
      error: `Resolve missing quantity and price fields before confirming: ${unresolved.map(row => `${row.context} (${row.field})`).join("; ")}.`
    };
  }
  if (!state.optimizationResult) {
    return {
      ok: false,
      error: "Build an optimized buying plan before creating a confirmed plan."
    };
  }
  if (state.optimizationResult.insufficientGroups?.length) {
    return {
      ok: false,
      error: "This plan is incomplete. Fill or remove every unresolved demand before sending it to Cardmarket."
    };
  }

  return {
    ok: true,
    plan: await buildConfirmedPlan(state.parsed, state.optimizationResult, {
      anyPrinting: anyPrintingListings(state.optimizationResult, state.activeDemandGroups, state.variantPreferences)
    })
  };
}

export async function sendCurrentConfirmedPlanToExtension() {
  const result = await buildCurrentConfirmedPlan();
  if (!result.ok) {
    return result;
  }
  // Cards an earlier plan already put into the cart are not asked for again.
  const bought = planBase(result.plan.optimizationSessionId, state.optimizationResult, lastInputs());
  const sent = await host.storeConfirmedPlan(result.plan, carryProgress(result.plan, planHold()));
  return sent.ok ? { ...sent, base: bought } : sent;
}

export async function handleConfirmPlan() {
  const btn = document.querySelector("#confirmPlanButton");
  const status = document.querySelector("#confirmPlanStatus");
  if (!btn) return;

  btn.disabled = true;
  btn.textContent = "Confirming…";
  if (status) status.textContent = "";

  const result = await sendCurrentConfirmedPlanToExtension();

  if (result.ok) {
    btn.textContent = "Plan confirmed ✓";
    if (host.surface === "panel") {
      // The cart is already open beside the panel: its content script shows the marks live.
      if (status) status.textContent = "Saved. The row marks appear on your Cardmarket cart tab.";
    } else if (state.cardmarketCartUrl) {
      window.open(state.cardmarketCartUrl, "_blank", "noopener,noreferrer");
      if (status) status.textContent = "Opening your Cardmarket cart…";
    } else {
      if (status) status.textContent = "Saved to extension. Open your Cardmarket cart.";
    }
    setTimeout(() => {
      btn.disabled = false;
      btn.textContent = "Send to Cardmarket";
      if (status) status.textContent = "";
    }, 4000);
  } else {
    btn.disabled = false;
    btn.textContent = "Send to Cardmarket";
    if (status) status.textContent = result.error || "Extension not available.";
    setTimeout(() => {
      if (status) status.textContent = "";
    }, 4000);
  }
}

export function buildBuyingPlanText(result) {
  const groupedOffers = groupSelectedOffersBySeller(result.selectedOffers || []);
  const lines = [];

  (result.usedSellers || []).forEach(({ seller, sellerIndex }, index) => {
    const offers = groupedOffers.get(sellerIndex) || [];
    const sellerCost = (result.sellerCosts || []).find((cost) => cost.sellerIndex === sellerIndex) || {};
    const cardTotal = sellerCost.articleValue ?? offerSubtotal(offers);
    const shippingTotal = sellerCost.shippingValue;
    const trusteeTotal = sellerCost.trusteeUnknown ? null : sellerCost.trusteeFeeValue;
    const feeTotal = sellerCost.cardmarketFeeValue ?? 0;
    const fixedTotal = sellerCost.totalCost ?? (Number(shippingTotal || 0) + Number(trusteeTotal || 0) + feeTotal);
    const displayTotal = Number.isFinite(fixedTotal) ? roundMoney(cardTotal + fixedTotal) : Number.POSITIVE_INFINITY;

    lines.push(`Seller ${index + 1}: ${seller?.sellerName || `Seller ${sellerIndex + 1}`}`);
    offers.forEach((offer) => {
      const qty = offer.requiredQuantity || offer.quantity || 1;
      lines.push(`- ${qty}x ${offer.cardName} (${offer.condition}) @ ${formatMoney(offer.unitPrice)}`);
    });
    lines.push(`Cards: ${formatMoney(cardTotal)}`);
    const shippingLabel = sellerCost.shippingUnknown
      ? `Unknown${Number.isFinite(sellerCost.shippingReferenceValue) ? ` (Wizard reference ${formatMoney(sellerCost.shippingReferenceValue)})` : ""}`
      : Number.isFinite(shippingTotal) ? `${formatMoney(shippingTotal)}${sellerCost.shippingEstimated ? " (estimate)" : ""}` : "Unknown";
    lines.push(`Shipping: ${shippingLabel}`);
    lines.push(`Trustee: ${sellerCost.trusteeUnknown ? "Unknown (excluded from known-cost subtotal)" : `${formatMoney(trusteeTotal)}${seller?.trusteeEstimated || (result.estimated && sellerCost.trusteeSource === "estimated_rule") ? " (estimate)" : ""}`}`);
    if (!SHIPPING_DATA_INCLUDES_CARDMARKET_FEE) {
      lines.push(`Fees: ${formatMoney(feeTotal)}`);
    }
    lines.push(`Total: ${formatEstimatedMoney(displayTotal)}`);
    lines.push("");
  });

  return lines.join("\n").trim();
}
