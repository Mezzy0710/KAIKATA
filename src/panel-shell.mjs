// Panel shell rendering only. Flow data and navigation are supplied by the controller.
import { STEP_COPY, describeStages, stepSummary, primaryAction, isPlanCurrent } from './panel-steps.mjs?v=20261225s';
import { dataAge } from './panel-home.mjs?v=20261225s';
import { svgIcon } from './panel-icons.mjs?v=20261225s';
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
  const open = steps.find(step => step.open), current = steps.find(step => step.status === 'current');
  drawStages(describeStages(steps), dispatchFlow);
  // The bar already says "Cart" and "Plan"; the two screens of Apply say which one they are.
  const named = ['cart', 'plan'].includes(open.id);
  q('#panelStepHeading').hidden = named;
  q('#panelStepTitle').textContent = STEP_COPY[open.id].title;
  q('#panelStepInfo').dataset.tip = STEP_COPY[open.id].tip;
  q('#panelCartContext').hidden = named || !view.parsed?.sellers?.length;
  q('#panelCartContext').textContent = `${panelCartSummary(view).replace(/^Cart · /, '')} · ${cartReadAt ? `Read ${dataAge(cartReadAt)}` : 'Read time unknown'}`;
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
}

function drawStages(stages, dispatchFlow) {
  const bar = q('#panelStepBar');
  if (!bar.children.length) {
    for (const { id, tip } of stages) {
      const button = el('button', 'seg'); button.type = 'button';
      button.dataset.stage = id; button.dataset.tip = tip;
      button.append(el('span', 'bar'), el('span', 'lbl'));
      // A done step opens for reading; the current one leads back to where the user was.
      button.addEventListener('click', () => {
        if (button.dataset.target) dispatchFlow({ type: 'reopen', step: button.dataset.target });
        else if (button.hasAttribute('aria-current') && button.dataset.open !== 'true') dispatchFlow({ type: 'close-reopened' });
      });
      const li = el('li'); li.append(button); bar.append(li);
    }
    bar.addEventListener('keydown', event => {
      if (!['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
      const buttons = [...bar.querySelectorAll('button')], index = buttons.indexOf(event.target.closest('button'));
      if (index < 0) return;
      buttons[(index + (event.key === 'ArrowRight' ? 1 : buttons.length - 1)) % buttons.length].focus(); event.preventDefault();
    });
  }
  stages.forEach((stage, index) => {
    const button = bar.children[index].firstElementChild;
    button.dataset.status = stage.open && stage.status === 'done' ? 'viewing' : stage.status;
    button.dataset.target = stage.target || '';
    button.dataset.open = String(stage.open);
    button.setAttribute('aria-disabled', String(stage.status === 'upcoming'));
    if (stage.status === 'current') button.setAttribute('aria-current', 'step'); else button.removeAttribute('aria-current');
    const words = { current: 'current step', upcoming: 'later', done: stage.open ? 'done, on screen' : 'done' }[stage.status];
    button.setAttribute('aria-label', `Step ${index + 1} of ${stages.length}: ${stage.label}, ${words}`);
    button.lastElementChild.replaceChildren(...(stage.status === 'done' ? [svgIcon('check', 'small')] : []), stage.label);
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
