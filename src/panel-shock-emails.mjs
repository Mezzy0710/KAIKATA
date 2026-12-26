// "Price emails" in the panel's Watchlist: which cards the user's own price archive on GitHub
// watches. Nothing is sent from here; "Get emails" opens GitHub with the list filled in.
// The archive's address is asked once. A build of its owner can bring it (../price-archive.json,
// written by scripts/package-extension.mjs), and then it is never asked. It is not in this repo.
import { SHOCK_EMAILS_KEY, parseRepo, priceTargets, restoreShockEmails, shockIssue, shockListText, shockTargets } from './shock-email-list.mjs';
import { captureAge } from './page-captures.mjs?v=20261228a2';
import { alertBox, badge, button, count, disclosure, el, mountView, pageLink } from './panel-view.mjs?v=20261228a2';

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
    watches: { on: watches, meta: count(active, 'active watch', 'active watches') },
    lists: lists.filter(list => list.capture).map(list => ({
      id: list.id, name: list.name, on: listIds.includes(list.id),
      meta: `${count(list.capture.data.wants.length, 'card')} · ${captureAge(list.capture, now).text}`
    })),
    sentAt: sent ? day(sent.at) : '',
    // An empty list is only worth sending to stop the emails.
    issue: repo && (targets.length || sent) ? shockIssue(repo, targets) : null
  };
}

// KAIKATA cannot know whether Create was pressed, so no state claims that the emails are on.
const BADGES = { new: ['muted', 'clock', 'Not set up'], current: ['muted', 'check', 'Opened on GitHub'], changed: ['warning', 'alert', 'List changed'] };

function buttonText({ state, total }) {
  if (state !== 'new' && !total) return 'Stop emails';
  return { new: 'Get emails', current: 'Open on GitHub again', changed: 'Update emails' }[state];
}

function nextStep(model) {
  if (!model.repo) return 'Enter your price archive above first.';
  if (!model.issue) return 'Tick at least one card source above.';
  if (model.issue.paste) return 'The list is too long to fill in. KAIKATA copies it when you press: paste it on GitHub, then press Create.';
  if (model.state === 'current') return `Opened on ${model.sentAt}. If you pressed Create there, there is nothing to do until your cards or prices change.`;
  return `GitHub opens with ${count(model.total, 'card')} filled in. Sign in there if asked, then press Create. Without Create, nothing changes.`;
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
    return el('label', 'p-check', box, el('span', 'p-min', el('span', 'p-block', name), el('span', 'p-hint', meta)));
  }

  function setupField(model) {
    const repo = el('input', 'p-input');
    repo.id = 'panelShockRepo'; repo.placeholder = 'https://github.com/…'; repo.autocomplete = 'off'; repo.spellcheck = false; repo.value = model.repoText;
    repo.dataset.key = 'shock-repo';
    repo.addEventListener('change', () => setRepo(repo.value));
    const caption = el('label', 'p-label', 'Address of your price archive');
    caption.htmlFor = repo.id;
    return el('div', 'p-field', caption, repo,
      el('span', 'p-hint', 'Asked once. It is your own repository on GitHub that checks prices. Without one there are no emails.'));
  }

  function build(model) {
    const sources = [
      source('shock-watches', model.watches.on, 'My Watchlist', model.watches.meta, on => save({ watches: on })),
      ...model.lists.map(list => source(`shock-list-${list.id}`, list.on, list.name, list.meta,
        on => save({ listIds: on ? [...settings.listIds, list.id] : settings.listIds.filter(id => id !== list.id) })))];
    const send = model.issue ? pageLink('btn btn-outline', buttonText(model), model.issue.url) : Object.assign(button('btn btn-outline', buttonText(model), () => {}), { disabled: true });
    if (model.issue) { send.dataset.key = 'shock-send'; send.addEventListener('click', () => opened(model.issue.paste)); }
    return [disclosure('shock-emails', false,
      [el('span', 'p-min', el('span', 'title p-block', 'Price emails'), el('span', 'p-hint', 'When a card jumps, drops or reaches your price')), badge(...BADGES[model.state])],
      [el('div', 'p-pad p-stack',
        el('p', 'p-hint', 'Tick the cards, press the button, then press Create on GitHub. Your price archive there checks once a day, and GitHub emails you when a card suddenly jumps or drops.'),
        el('p', 'p-hint', 'For a Watchlist card it also emails a “possible hit” when the lowest price reaches yours. Cardmarket’s price file does not say the seller’s country or, for non-foils, the condition.'),
        model.setup && setupField(model),
        model.problem && alertBox('danger', '', model.problem),
        el('div', 'p-field', el('span', 'p-label', 'Cards to watch'), ...sources,
          el('span', 'p-hint', model.lists.length ? 'A wants list counts as KAIKATA last read it. Open it on Cardmarket to update it.' : 'To add a wants list, open it on Cardmarket while this panel is open.')),
        send,
        el('p', 'p-hint', nextStep(model)),
        model.changeable && button('link-btn', 'Change price archive', () => { editing = true; draw(); }, 'shock-change'))])];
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
