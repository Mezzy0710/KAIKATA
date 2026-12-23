// One shared tooltip. Never interprets markup from captured data.
export function initPanelTooltip(root = document.body) {
  const doc = root.ownerDocument;
  const tip = doc.createElement('div');
  tip.id = 'panelTooltip'; tip.className = 'tip'; tip.role = 'tooltip'; tip.hidden = true;
  root.append(tip);
  let owner = null, timer = null, previousDescription = null;
  function close() {
    clearTimeout(timer); tip.hidden = true;
    if (owner) {
      if (previousDescription === null) owner.removeAttribute('aria-describedby');
      else owner.setAttribute('aria-describedby', previousDescription);
    }
    owner = null;
  }
  function show(target) {
    clearTimeout(timer);
    if (owner !== target) {
      close(); owner = target; previousDescription = owner.getAttribute('aria-describedby');
    }
    tip.textContent = target.dataset.tip;
    owner.setAttribute('aria-describedby', [previousDescription, tip.id].filter(Boolean).join(' '));
    tip.hidden = false;
    const width = doc.documentElement.clientWidth, height = doc.documentElement.clientHeight;
    tip.style.maxWidth = `${Math.max(0, Math.min(260, width - 24))}px`;
    const r = target.getBoundingClientRect();
    tip.style.left = `${Math.max(12, Math.min(r.left, width - tip.offsetWidth - 12))}px`;
    tip.style.top = `${Math.max(8, Math.min(r.bottom + 8, height - tip.offsetHeight - 8))}px`;
  }
  const targetOf = event => event.target.closest?.('[data-tip]');
  root.addEventListener('pointerover', event => {
    if (tip.contains(event.target)) clearTimeout(timer);
    else if (targetOf(event)) show(targetOf(event));
  });
  root.addEventListener('pointerout', event => {
    if (targetOf(event) || tip.contains(event.target)) {
      clearTimeout(timer);
      timer = setTimeout(() => { if (!owner?.contains(doc.activeElement)) close(); }, 250);
    }
  });
  root.addEventListener('focusin', event => { if (targetOf(event)) show(targetOf(event)); else close(); });
  root.addEventListener('focusout', () => {
    clearTimeout(timer);
    timer = setTimeout(() => { if (!tip.matches(':hover') && !owner?.matches(':hover')) close(); }, 250);
  });
  root.addEventListener('keydown', event => { if (event.key === 'Escape') close(); });
  doc.defaultView.addEventListener('scroll', close, true);
  doc.defaultView.addEventListener('resize', close);
  return { close };
}
