// Dedicated Savings vs Wizard result view.
import { escapeHtml } from './utils.mjs';
import { formatMoney } from './parser.mjs?v=20260924c';

const money = value => value === null || value === undefined || !Number.isFinite(Number(value)) ? 'Unknown' : formatMoney(value);

export function wizardComparisonTemplate(comparison) {
  if (!comparison) return '';
  const date = comparison.capturedAt
    ? new Date(comparison.capturedAt).toLocaleString()
    : 'Date unavailable';
  const savingsText = comparison.complete
    ? comparison.savings > 0.005
      ? `Lower by ${formatMoney(comparison.savings)}`
      : comparison.savings < -0.005
        ? `Higher by ${formatMoney(Math.abs(comparison.savings))}`
        : 'Same known total'
    : 'Not calculated';
  const originalTrustee = comparison.original.trusteeUnknown
    ? 'Unknown'
    : money(comparison.original.trusteeValue);
  const selectedTrustee = comparison.selected.trusteeUnknown
    ? 'Unknown'
    : money(comparison.selected.trusteeValue);
  const selectedShipping = `${money(comparison.selected.shippingValue)}${comparison.selected.shippingUnknown ? ' known; some shipping unknown' : ''}`;
  return `
    <section class="wizard-comparison-panel" aria-labelledby="wizardComparisonHeading" aria-live="polite">
      <div class="wizard-comparison-heading">
        <div>
          <span class="eyebrow">SAVINGS VS WIZARD</span>
          <h3 id="wizardComparisonHeading">Compare equivalent baskets</h3>
          <p>Original Wizard result captured ${escapeHtml(date)}.</p>
        </div>
        <span class="status-pill ${comparison.complete ? 'good' : 'warning'}">${comparison.complete ? 'Complete comparison' : 'Savings suppressed'}</span>
      </div>
      <div class="wizard-comparison-grid">
        <div class="wizard-comparison-total">
          <span>Original Wizard known amount</span>
          <strong>${money(comparison.original.totalKnown)}</strong>
          <small>Articles ${money(comparison.original.articleValue)} · shipping ${money(comparison.original.shippingValue)} · trustee ${originalTrustee}</small>
        </div>
        <div class="wizard-comparison-total">
          <span>Selected plan known amount</span>
          <strong>${money(comparison.selected.totalKnown)}</strong>
          <small>Articles ${money(comparison.selected.articleValue)} · shipping ${selectedShipping} · trustee ${selectedTrustee}</small>
        </div>
        <div class="wizard-comparison-difference">
          <span>${comparison.complete ? 'Difference' : 'Savings'}</span>
          <strong>${escapeHtml(savingsText)}</strong>
        </div>
      </div>
      ${comparison.reasons.length ? `
        <div class="wizard-comparison-reasons">
          <strong>Why savings are unavailable</strong>
          <ul>${comparison.reasons.map(reason => `<li>${escapeHtml(reason)}</li>`).join('')}</ul>
        </div>
      ` : '<p class="wizard-comparison-confirmation">Required copies and per-seller costs reconcile within €0.05.</p>'}
    </section>
  `;
}
