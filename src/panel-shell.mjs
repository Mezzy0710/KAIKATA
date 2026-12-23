// Panel shell rendering only. Flow data and navigation are supplied by the controller.
import { STEP_IDS, STEP_COPY, stepSummary, primaryAction, isPlanCurrent } from './panel-steps.mjs?v=20261223b';
import { dataAge } from './panel-home.mjs?v=20261223b';
const q = selector => document.querySelector(selector);
function el(tag, className = '', text) {
  const node = document.createElement(tag); node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}
export function panelCartSummary(view) {
  const copies = (view.parsed?.sellers || []).reduce((sum, seller) =>
    sum + (seller.items || []).reduce((count, item) => count + (Number(item.quantity) || 0), 0), 0);
  return stepSummary('cart', view).replace(/( · \d+ cards?)/, `$1 · ${copies} ${copies === 1 ? 'copy' : 'copies'}`);
}
export function isEditableReopen(view) {
  return view.panelFlow?.editable === true && !isPlanCurrent(view);
}
export function drawStepBar(steps, view, cartReadAt, dispatchFlow, changeAndReplan) {
  const bar = q('#panelStepBar');
  const open = steps.find(step => step.open), current = steps.find(step => step.status === 'current');
  const copy = STEP_COPY[open.id];
  q('#panelStepHome').textContent = `⌂ Cart Optimizer · Step ${STEP_IDS.indexOf(open.id) + 1} of 6`;
  q('#panelStepTitle').textContent = copy.title;
  q('#panelStepSub').textContent = copy.sub;
  q('#panelStepInfo').dataset.tip = copy.tip;
  q('#panelCartContext').hidden = !view.parsed?.sellers?.length;
  q('#panelCartContext').textContent = `${panelCartSummary(view)} · ${cartReadAt ? `Read ${dataAge(cartReadAt)}` : 'Read time unknown'}`;
  q('#panelViewing').hidden = open.id === current.id || isEditableReopen(view);
  let change = q('#panelChangePlan');
  if (!change) {
    change = el('button', 'btn btn-outline', 'Change and re-plan');
    change.id = 'panelChangePlan'; change.type = 'button';
    change.addEventListener('click', () => changeAndReplan());
    q('#panelViewing').append(change);
  }
  change.hidden = !isPlanCurrent(view);
  q('#panelReturn').textContent = `Back to ${STEP_COPY[current.id].title}`;
  if (!bar.children.length) {
    for (const id of STEP_IDS) {
      const li = el('li'), button = el('button', 'seg'); button.type = 'button';
      button.dataset.step = id;
      button.append(el('span', 'bar'), el('span', 'lbl'));
      button.addEventListener('click', () => {
        if (button.getAttribute('aria-disabled') === 'true') return;
        dispatchFlow({ type: button.hasAttribute('aria-current') ? 'close-reopened' : 'reopen', step: id });
      });
      li.append(button); bar.append(li);
    }
    bar.addEventListener('keydown', event => {
      if (!['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
      const buttons = [...bar.querySelectorAll('button')], index = buttons.indexOf(event.target);
      if (index < 0) return;
      buttons[(index + (event.key === 'ArrowRight' ? 1 : 5)) % 6].focus(); event.preventDefault();
    });
  }
  steps.forEach((step, index) => {
    const button = bar.children[index].firstElementChild;
    const status = step.skipped ? 'skipped' : step.open && step.status === 'done' ? 'viewing' : step.status;
    button.dataset.status = status;
    button.dataset.tip = STEP_COPY[step.id].tip;
    button.setAttribute('aria-disabled', String(step.status === 'upcoming' || step.skipped));
    if (step.status === 'current') button.setAttribute('aria-current', 'step'); else button.removeAttribute('aria-current');
    button.setAttribute('aria-label', `Step ${index + 1} of 6: ${STEP_COPY[step.id].title}, ${status === 'current' ? 'current step' : status}`);
    button.lastElementChild.textContent = `${step.skipped ? '– ' : step.status === 'done' ? '✓ ' : ''}${step.label}`;
  });
}

export function drawActions(steps, view, activePage) {
  const open = steps.find(step => step.open), current = steps.find(step => step.status === 'current');
  const reviewing = open.id !== current.id && !isEditableReopen(view);
  const action = primaryAction(open.id, view, activePage);
  q('#panelActions').classList.remove('hidden');
  q('#panelBack').hidden = open.id === 'cart';
  q('#panelPrimary').textContent = reviewing ? `Back to ${STEP_COPY[current.id].title}` : action.label;
  q('#panelPrimary').disabled = !reviewing && action.disabled;
  const captures = q('#panelCaptures');
  if (captures) { captures.hidden = reviewing; captures.inert = reviewing; }
}

let pendingClear = false;
export function confirmPanelPlanClear() {
  if (pendingClear) { q('#panelClearConfirm')?.focus(); return Promise.resolve(false); }
  pendingClear = true;
  const trigger = document.activeElement;
  const dialog = el('div', 'panel-clear-confirm');
  dialog.id = 'panelClearConfirm'; dialog.tabIndex = -1;
  dialog.setAttribute('role', 'alertdialog');
  dialog.setAttribute('aria-labelledby', 'panelClearTitle');
  dialog.setAttribute('aria-describedby', 'panelClearDescription');
  const title = el('strong', '', 'Clear the plan for this cart?'); title.id = 'panelClearTitle';
  const description = el('p', '', 'The marks on Cardmarket disappear.'); description.id = 'panelClearDescription';
  const clear = el('button', 'btn btn-destructive', 'Clear plan'), keep = el('button', 'btn btn-outline', 'Keep');
  clear.type = keep.type = 'button'; clear.id = 'panelClearPlan'; keep.id = 'panelKeepPlan';
  dialog.append(title, description, clear, keep);
  q('#panelBar').append(dialog);
  dialog.focus();
  return new Promise(resolve => {
    const finish = approved => {
      document.removeEventListener('keydown', onKey, true);
      dialog.remove(); pendingClear = false;
      if (trigger?.isConnected) trigger.focus();
      resolve(approved);
    };
    const onKey = event => {
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); finish(false); }
    };
    document.addEventListener('keydown', onKey, true);
    keep.addEventListener('click', () => finish(false));
    clear.addEventListener('click', () => finish(true));
  });
}
