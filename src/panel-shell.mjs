// Panel shell rendering only. Flow data and navigation are supplied by the controller.
import { STEP_COPY, describeStages, primaryAction, isPlanCurrent } from './panel-steps.mjs?v=20261225z2';
import { svgIcon } from './panel-icons.mjs?v=20261225z2';
import { announce, focusHeading, focusLost, isShown, setDisabled } from './panel-a11y.mjs';
const q = selector => document.querySelector(selector);
function el(tag, className = '', text) {
  const node = document.createElement(tag); node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}
export function isEditableReopen(view) {
  return view.panelFlow?.editable === true && !isPlanCurrent(view);
}
export function drawStepBar(steps, view, dispatchFlow, changeAndReplan) {
  const open = steps.find(step => step.open), current = steps.find(step => step.status === 'current');
  const stages = describeStages(steps);
  drawStages(stages, dispatchFlow);
  drawHeading(stages);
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

// The heading of the open step. Screen readers find it, and hear it when the step changes.
function drawHeading(stages) {
  let node = q('#panelStepHeading');
  if (!node) {
    node = el('h1', 'sr-only'); node.id = 'panelStepHeading'; node.dataset.screen = '';
    q('#optimizerView').prepend(node);
  }
  const at = stages.findIndex(stage => stage.open), text = `Cart Optimizer, step ${at + 1} of ${stages.length}: ${stages[at].label}`;
  if (node.textContent === text) return;
  const first = !node.textContent;
  node.textContent = text;
  if (!first && isShown(q('#optimizerView')) && document.activeElement !== node) announce(`Step ${at + 1} of ${stages.length}: ${stages[at].label}`, { topic: 'step' });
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
  setDisabled(q('#panelPrimary'), !reviewing && action.disabled);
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
      // A button that only made sense with the old plan is gone after "Clear plan".
      if (approved) setTimeout(() => { if (focusLost()) focusHeading(); }, 0);
    };
    const onKey = event => {
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); finish(false); }
    };
    document.addEventListener('keydown', onKey, true);
    keep.addEventListener('click', () => finish(false));
    clear.addEventListener('click', () => finish(true));
  });
}
