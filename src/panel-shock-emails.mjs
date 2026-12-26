// "Price emails" in the panel's Watchlist: which cards the user's own price archive on GitHub
// watches. Nothing is sent from here; "Get emails" opens GitHub with the list filled in.
// The archive's address is asked once. A build of its owner can bring it (../price-archive.json,
// written by scripts/package-extension.mjs), and then it is never asked. It is not in this repo.
import { SHOCK_EMAILS_KEY, parseRepo, priceTargets, restoreShockEmails, shockIssue, shockListText, shockTargets } from './shock-email-list.mjs';
import { boxFold } from './panel-box.mjs?v=20261230a1';
import { captureAge } from './page-captures.mjs?v=20261230a1';
import { alertBox, button, count, el, mountView, pageLink } from './panel-view.mjs?v=20261230a1';

const day = at => new Date(at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });

// The extension's own file, so no request leaves the browser.
async function builtInArchive() {
  try { return (await (await fetch(new URL('../price-archive.json', import.meta.url))).json()).repo; }
  catch { return ''; }
}

const chosen = (settings, entries) => (settings.watches ? entries : []);

// What goes to GitHub: the cards to watch for sudden moves, then the watches' prices.
function listOf(settings, { entries = [], lists = [], guide = null }) {
  const watched = chosen(settings, entries);
  const cards = shockTargets({ entries: watched, lists, listIds: settings.listIds, guide });
  return { cards, targets: [...cards, ...priceTargets({ entries: watched, guide })] };
}
// What "changed" is judged by. Without the guide's own exclusions, which are not there until it is read.
const signature = (settings, data) => shockListText([...listOf(settings, data).cards, ...priceTargets({ entries: chosen(settings, data.entries || []) })]);

export function shockEmailsModel({ settings, builtIn = '', entries = [], lists = [], guide = null, problem = '', draft = null, editing = false, now = Date.now() }) {
  const { listIds, sent, watches } = settings;
  const repo = settings.repo || parseRepo(builtIn) || '';
  const { cards, targets } = listOf(settings, { entries, lists, guide }), active = entries.filter(entry => !entry.paused).length;
  const state = !sent ? 'new' : sent.text === signature(settings, { entries, lists, guide }) ? 'current' : 'changed';
  return {
    state, repo, repoText: draft ?? settings.repo, problem, total: cards.length,
    // The field is there until an address is known, and again on "Change".
    setup: !repo || editing, changeable: Boolean(settings.repo) && !editing,
    watches: { on: watches, meta: count(active, 'card') },
    lists: lists.filter(list => list.capture).map(list => ({
      id: list.id, name: list.name, on: listIds.includes(list.id),
      meta: `${count(list.capture.data.wants.length, 'card')}, ${captureAge(list.capture, now).text.replace(/^Read/, 'read')}`
    })),
    sentAt: sent ? day(sent.at) : '',
    // An empty list is only worth sending to stop the emails.
    issue: repo && (targets.length || sent) ? shockIssue(repo, targets) : null
  };
}

// KAIKATA cannot know whether Create was pressed, so no state claims that the emails are on.
const states = { new: () => 'Not set up', current: model => `${count(model.total, 'card')}, opened on GitHub ${model.sentAt}`, changed: () => 'Your list changed, update it once' };

function buttonText({ state, total }) {
  if (state !== 'new' && !total) return 'Stop emails';
  return { new: 'Get emails', current: 'Open on GitHub again', changed: 'Update emails' }[state];
}

function nextStep(model) {
  if (!model.repo) return 'First enter the address of your price archive.';
  if (!model.issue) return 'Tick at least one of the lists above.';
  if (model.issue.paste) return 'The list is too long to fill in. KAIKATA copies it when you press: paste it on GitHub, then press Create.';
  if (model.state === 'current') return 'If you pressed Create there, there is nothing to do until your cards or prices change.';
  return `GitHub opens with ${count(model.total, 'card')} filled in. Press Create there, that is all. Without Create, nothing changes.`;
}

export function initShockEmails({ storage, toast, captures = () => null, archive = builtInArchive }) {
  const root = el('div');
  let settings = restoreShockEmails(null), builtIn = '', watch = {}, problem = '', draft = null, editing = false, loaded = false;

  async function save(patch) {
    settings = { ...settings, ...patch };
    problem = ''; draft = null;
    try { await storage.set({ [SHOCK_EMAILS_KEY]: settings }); }
    catch { problem = 'Your choice could not be saved. Try again.'; }
    draw();
  }
  function setRepo(value) {
    const repo = parseRepo(value);
    if (repo || !value.trim()) { editing = false; return save({ repo: repo || '' }); }
    draft = value; editing = true;
    problem = 'That is not the address of a GitHub repository. Paste it from your browser, or enter owner/name.';
    draw();
  }
  function opened(paste) {
    const lists = captures()?.lists || [];
    const text = signature(settings, { ...watch, lists });
    if (paste) navigator.clipboard.writeText(paste).then(() => toast('List copied. Paste it into the text field on GitHub.'), () => toast('The list could not be copied. Choose fewer wants lists.'));
    return save({ sent: { text, at: Date.now() } });
  }

  function source(key, on, name, meta, change) {
    const box = el('input');
    box.type = 'checkbox'; box.checked = on; box.dataset.key = key;
    box.addEventListener('change', () => change(box.checked));
    return el('label', 'p-check', box, el('span', 'p-min', el('span', 'p-block', name), el('span', 'x-small', meta)));
  }

  function setupField(model) {
    const repo = el('input', 'p-input');
    repo.id = 'panelShockRepo'; repo.placeholder = 'https://github.com/…'; repo.autocomplete = 'off'; repo.spellcheck = false; repo.value = model.repoText;
    repo.dataset.key = 'shock-repo';
    repo.addEventListener('change', () => setRepo(repo.value));
    const caption = el('label', 'w-q', 'Address of your price archive');
    caption.htmlFor = repo.id;
    return el('div', 'p-field', caption, repo,
      el('span', 'x-small', 'Asked once. It is your own repository on GitHub that checks prices. Without one there are no emails.'));
  }

  function build(model) {
    const sources = [
      source('shock-watches', model.watches.on, `This Watchlist, ${model.watches.meta}`, 'Paused cards don’t count.', on => save({ watches: on })),
      ...model.lists.map(list => source(`shock-list-${list.id}`, list.on, `“${list.name}”`, `${list.meta}. Only sudden moves, a wants list has no price of yours.`,
        on => save({ listIds: on ? [...settings.listIds, list.id] : settings.listIds.filter(id => id !== list.id) })))];
    const send = model.issue ? pageLink('btn btn-sm btn-outline', `${buttonText(model)} ↗`, model.issue.url) : Object.assign(button('btn btn-sm btn-outline', buttonText(model), () => {}), { disabled: true });
    if (model.issue) { send.dataset.key = 'shock-send'; send.addEventListener('click', () => opened(model.issue.paste)); }
    return [boxFold('shock-emails', { glyph: 'mail', color: 'violet', title: 'Emails about your cards', sub: states[model.state](model) }, [
      el('p', 'x-lead', 'You get an email when a card may have reached your price (a “possible hit”), or when its usual price suddenly jumps or drops. Your price archive on GitHub checks once a day and sends it.'),
      model.setup && setupField(model),
      model.problem && alertBox('danger', '', model.problem),
      ...sources, !model.lists.length && el('p', 'x-small', 'To add a wants list, open it on Cardmarket while this panel is open.'),
      el('div', 'x-acts', send), el('p', 'x-small', nextStep(model)),
      el('p', 'x-small', 'Cardmarket’s price list does not say the seller’s country or, for non-foils, the condition. So look before you buy.'),
      model.changeable && button('link-btn', 'Change price archive', () => { editing = true; draw(); }, 'shock-change')].filter(Boolean))];
  }

  function draw(next) {
    if (next) watch = { entries: next.entries, guide: next.guide };
    if (loaded) mountView(root, shockEmailsModel({ settings, builtIn, ...watch, lists: captures()?.lists || [], problem, draft, editing }), build);
  }
  const read = Promise.resolve(storage.get(SHOCK_EMAILS_KEY)).then(data => { settings = restoreShockEmails(data?.[SHOCK_EMAILS_KEY]); }, () => { problem = 'Your saved choice could not be read.'; });
  const ready = Promise.all([read, Promise.resolve(archive()).then(value => { builtIn = value || ''; }, () => {})])
    .then(() => { loaded = true; draw(); });
  return { root, draw, ready };
}
