// Money sums. Pure: no DOM, no state.
export function offerSubtotal(offers) {
  return offers.reduce((sum, offer) => sum + Number(offer.requiredQuantity || offer.quantity || 1) * Number(offer.unitPrice || 0), 0);
}

export function roundMoney(value) {
  return Math.round(Number(value || 0) * 100) / 100;
}
