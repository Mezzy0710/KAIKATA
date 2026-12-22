// Panel shell rendering only. Flow data and navigation are supplied by the controller.
import { STEP_IDS, STEP_COPY, stepSummary, primaryAction } from './panel-steps.mjs?v=20261222a';
import { dataAge } from './panel-home.mjs?v=20261222a';
const q = selector => document.querySelector(selector);
function el(tag, className = '', text) {
  const node = document.createElement(tag); node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}
export function drawStepBar(steps, view, cartReadAt, dispatchFlow) {
  const bar = q('#panelStepBar');
  const open = steps.find(step => step.open), current = steps.find(step => step.status === 'current');
  const copy = STEP_COPY[open.id];
  q('#panelStepHome').textContent = `⌂ Cart Optimizer · Step ${STEP_IDS.indexOf(open.id) + 1} of 6`;
  q('#panelStepTitle').textContent = copy.title;
  q('#panelStepSub').textContent = copy.sub;
  q('#panelStepInfo').dataset.tip = copy.tip;
  q('#panelCartContext').hidden = !view.parsed?.sellers?.length;
  q('#panelCartContext').textContent = `${stepSummary('cart', view)} · ${cartReadAt ? `Read ${dataAge(cartReadAt)}` : 'Read time unknown'}`;
  q('#panelViewing').hidden = open.id === current.id;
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
  const reviewing = open.id !== current.id;
  const action = primaryAction(open.id, view, activePage);
  q('#panelActions').classList.remove('hidden');
  q('#panelBack').hidden = open.id === 'cart';
  q('#panelPrimary').textContent = reviewing ? `Back to ${STEP_COPY[current.id].title}` : action.label;
  q('#panelPrimary').disabled = !reviewing && action.disabled;
  const captures = q('#panelCaptures');
  if (captures) { captures.hidden = reviewing; captures.inert = reviewing; }
}

