// Tiny shared DOM and template helpers, icons.
import { escapeAttribute, escapeHtml } from "./utils.mjs";
import { elements } from "./app-context.mjs?v=20261225z1";

export const ICON_LIST = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="2"></rect><path d="M7 8h10M7 12h10M7 16h6"></path></svg>`;

export function summaryCard(label, value, tone = "muted") {
  return `
    <div class="summary-card summary-card-${escapeAttribute(tone)}">
      <span>${escapeHtml(label)}</span>
      <strong>${escapeHtml(value)}</strong>
    </div>
  `;
}

export function emptyStateBlockTemplate({ icon, title, body }) {
  return `
    <div class="empty-state-card">
      <div class="empty-state-icon" aria-hidden="true">${icon}</div>
      <h3>${escapeHtml(title)}</h3>
      <p>${escapeHtml(body)}</p>
    </div>
  `;
}

export function tooltipChip(text) {
  return `<span class="tooltip-chip" data-tooltip="${escapeAttribute(text)}" aria-label="${escapeAttribute(text)}" tabindex="0">?</span>`;
}

export function updateWorkflowStatus(label, tone = "muted", hint = "") {
  if (elements.optimizationState) {
    elements.optimizationState.textContent = label;
    elements.optimizationState.className = `status-pill ${tone}`;
  }
  if (elements.workflowHint) {
    elements.workflowHint.textContent = hint;
  }
}

export function setMessage(message) {
  elements.parseMessage.textContent = message;
}
