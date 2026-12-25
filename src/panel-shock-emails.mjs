// "Price shock emails" in the panel's Watchlist: which cards the user's own price archive on GitHub
// watches. Nothing is sent from here; the button opens GitHub with the list filled in.
import { SHOCK_EMAILS_KEY, parseRepo, restoreShockEmails, shockIssue, shockListText, shockTargets } from './shock-email-list.mjs';
import { captureAge } from './page-captures.mjs?v=20261225m8';
import { alertBox, badge, button, count, disclosure, el, mountView, pageLink } from './panel-view.mjs?v=20261225m8';

const day = at => new Date(at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });

export function shockEmailsModel({ settings, entries = [], lists = [], guide = null, problem = '', draft = null, now = Date.now() }) {
  const { repo, listIds, sent } = settings;
  const targets = shockTargets({ entries, lists, listIds, guide }), active = entries.filter(entry => !entry.paused).length;
  const state = !sent ? 'new' : sent.text === shockListText(targets) ? 'current' : 'changed';
  return {
    state, repo, repoText: draft ?? repo, problem, total: targets.length, watches: count(active, 'active watch', 'active watches'),
    lists: lists.filter(list => list.capture).map(list => ({
      id: list.id, name: list.name, on: listIds.includes(list.id),
      meta: `${count(list.capture.data.wants.length, 'card')} · ${captureAge(list.capture, now).text}`
    })),
    sentAt: sent ? day(sent.at) : '',
    // An empty list is only worth sending to stop the emails.
    issue: repo && (targets.length || sent) ? shockIssue(repo, targets) : null
  };
}

const BADGES = { new: ['muted', 'clock', 'Not set up'], current: ['success', 'check', 'Up to date'], changed: ['warning', 'alert', 'List changed'] };

export function initShockEmails({ storage, toast, captures = () => null }) {
  const root = el('div');
  let settings = restoreShockEmails(null), watch = {}, problem = '', draft = null, loaded = false;

  async function save(patch) {
    settings = { ...settings, ...patch };
    problem = ''; draft = null;
    try { await storage.set({ [SHOCK_EMAILS_KEY]: settings }); }
    catch { problem = 'Your choice could not be saved. Try again.'; }
    draw();
  }
  function setRepo(value) {
    const repo = parseRepo(value);
    if (repo || !value.trim()) return save({ repo: repo || '' });
    draft = value;
    problem = 'Enter it as owner/name, or paste the address of the repository.';
    draw();
  }
  function opened(paste) {
    const lists = captures()?.lists || [];
    const text = shockListText(shockTargets({ ...watch, lists, listIds: settings.listIds }));
    if (paste) navigator.clipboard.writeText(paste).then(() => toast('List copied. Paste it into the text field on GitHub.'), () => toast('The list could not be copied. Choose fewer wants lists.'));
    return save({ sent: { text, at: Date.now() } });
  }

  function build(model) {
    const repo = el('input', 'p-input');
    repo.id = 'panelShockRepo'; repo.placeholder = 'owner/name'; repo.autocomplete = 'off'; repo.spellcheck = false; repo.value = model.repoText;
    repo.dataset.key = 'shock-repo';
    repo.addEventListener('change', () => setRepo(repo.value));
    const caption = el('label', 'p-label', 'Your price archive on GitHub');
    caption.htmlFor = repo.id;
    const lists = model.lists.map(list => {
      const box = el('input');
      box.type = 'checkbox'; box.checked = list.on; box.dataset.key = `shock-list-${list.id}`;
      box.addEventListener('change', () => save({ listIds: box.checked ? [...settings.listIds, list.id] : settings.listIds.filter(id => id !== list.id) }));
      return el('label', 'p-check', box, el('span', 'p-min', el('span', 'p-block', list.name), el('span', 'p-hint', list.meta)));
    });
    const label = model.total ? `Send ${count(model.total, 'card')} to GitHub` : 'Send empty list to GitHub';
    const send = model.issue ? pageLink('btn btn-outline', label, model.issue.url) : Object.assign(button('btn btn-outline', label, () => {}), { disabled: true });
    if (model.issue) { send.dataset.key = 'shock-send'; send.addEventListener('click', () => opened(model.issue.paste)); }
    return [disclosure('shock-emails', false,
      [el('span', 'p-min', el('span', 'title p-block', 'Price shock emails'), el('span', 'p-hint', 'When a card suddenly jumps or drops')), badge(...BADGES[model.state])],
      [el('div', 'p-pad p-stack',
        el('p', 'p-hint', 'Your price archive checks these cards once a day and emails you through GitHub.'),
        el('div', 'p-field', caption, repo),
        model.problem && alertBox('danger', '', model.problem),
        el('div', 'p-field', el('span', 'p-label', 'Cards'), el('span', '', model.watches), ...lists,
          el('span', 'p-hint', lists.length ? 'A wants list counts as KAIKATA last read it. Open it on Cardmarket to update it.' : 'To add a whole wants list, open it on Cardmarket while this panel is open.')),
        send,
        el('p', 'p-hint', !model.repo ? 'Enter your price archive first.'
          : model.issue?.paste ? 'The list is too long to fill in. It is copied, so paste it on GitHub and press Create.'
            : `GitHub opens with the list filled in. Press Create there.${model.sentAt ? ` Last opened ${model.sentAt}.` : ''}`))])];
  }

  function draw(next) {
    if (next) watch = { entries: next.entries, guide: next.guide };
    if (loaded) mountView(root, shockEmailsModel({ settings, ...watch, lists: captures()?.lists || [], problem, draft }), build);
  }
  const ready = Promise.resolve(storage.get(SHOCK_EMAILS_KEY)).then(data => { settings = restoreShockEmails(data?.[SHOCK_EMAILS_KEY]); }, () => { problem = 'Your saved choice could not be read.'; })
    .then(() => { loaded = true; draw(); });
  return { root, draw, ready };
}
