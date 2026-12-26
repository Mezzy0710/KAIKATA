// "Before you buy" on the Plan screen: a short note under a planned card when another version usually
// costs less or a new one is coming, and one block that says what could not be checked. The facts come
// from card-check.mjs; this is their wording, their state and their DOM. Facts only, no advice.
import { state } from './app-context.mjs?v=20261227c1';
import { checkPlanCards } from './card-check.mjs';
import { currentPlanChoices } from './candidates-flow.mjs?v=20261227c1';
import { createGuideStore } from './guide-store.mjs';
import { downloadPriceGuide } from './price-guide-loader.mjs';
import { downloadUpcomingPrintings, UPCOMING_STORAGE_KEY } from './upcoming-printings.mjs';
import { buildOfferGroups } from './offer-groups.mjs?v=20261227c1';
import { cameraButton } from './panel-card-picture.mjs?v=20261227c1';
import { alertBox, button, cardmarketUrl, count, el, fold, icon, pageLink, panelMoney } from './panel-view.mjs?v=20261227c1';

const CAVEAT = 'Before shipping. Usual price for all conditions and languages.';
const OLDER_CHEAPER = 'Older versions usually got a little cheaper when a new one came out (13 % in the one set measured).';
const RELEASE_DAY = 'In all three sets measured on Cardmarket, cards of €5 or more were about 43 % cheaper on release day than a week before.';
const UNCHECKED = new Set(['list-unclear', 'version-unknown', 'finish-unknown']);

const dateText = (value, options) => new Date(value).toLocaleDateString('en-GB', { timeZone: 'UTC', ...options });
const longDate = day => dateText(`${day}T00:00:00Z`, { day: 'numeric', month: 'long', year: 'numeric' });
// Cardmarket writes offsets as +0100, which not every engine parses.
const shortDate = value => dateText(typeof value === 'string' ? value.replace(/([+-]\d{2})(\d{2})$/, '$1:$2') : value, { day: 'numeric', month: 'short' });

function cheaperNote(card) {
  const { state: kind, versions } = card.cheaper;
  if (kind !== 'found' && kind !== 'outside-list') return null;
  const outside = kind === 'outside-list';
  return {
    kind: outside ? 'outside' : 'cheaper', demand: card.demandIndex, offers: [...(card.offers || [])], card: card.cardName,
    // versions[0] saves the most, so it is also the cheapest of them.
    line: outside ? `Other versions usually cost from ${panelMoney(versions[0].usualPrice)}.`
      : `Another version usually costs ${panelMoney(versions[0].saving)} less${card.wanted > 1 ? ` for ${card.wanted} copies` : ''}.`,
    why: [outside && 'Your wants list asks for exactly the version in your plan, so it does not accept these.', CAVEAT].filter(Boolean),
    versions: versions.map(one => ({
      idProduct: one.idProduct, foil: one.foil, set: one.setName || 'Set unknown', price: panelMoney(one.usualPrice),
      less: `${panelMoney(one.saving)} less${card.wanted > 1 ? ` for ${card.wanted}` : ''}`
    }))
  };
}

function newNote(card) {
  const { state: kind, printings } = card.upcoming;
  if (kind !== 'coming' && kind !== 'not-released') return null;
  const [first, ...more] = printings;
  const coming = kind === 'coming';
  return {
    kind: 'new', demand: card.demandIndex, offers: [...(card.offers || [])], card: card.cardName,
    line: coming ? `New version on ${longDate(first.releasedAt)}${first.setName ? ` (${first.setName})` : ''}${first.allowed ? '' : ', not on your list'}.`
      : `This card comes out on ${longDate(first.releasedAt)}.`,
    why: [...more.map(one => `Also on ${longDate(one.releasedAt)}${one.setName ? ` (${one.setName})` : ''}.`), coming ? OLDER_CHEAPER : RELEASE_DAY],
    versions: []
  };
}

// check: checkPlanCards(). work: { loading, error }. Pure.
export function buyModel(check, { loading = false, error = '' } = {}) {
  const notes = check.cards.flatMap(card => [cheaperNote(card), newNote(card)].filter(Boolean));
  const reasons = check.cards.map(card => card.cheaper.reason);
  const unchecked = check.cards.filter(card => card.cheaper.state === 'not-checked' && UNCHECKED.has(card.cheaper.reason)).length;
  const needPrices = !check.prices.loaded || check.prices.stale, needNews = !check.news.loaded || check.news.stale;
  const lines = [
    !check.prices.loaded && "Load today's prices to check for cheaper versions.",
    !check.news.loaded && 'New versions have not been checked.',
    reasons.includes('no-list') && 'Choose your wants list, so I know which versions you accept.',
    unchecked > 0 && `${count(unchecked, 'card')} could not be checked.`
  ].filter(Boolean);
  const dates = [
    check.prices.loaded && `Prices from ${shortDate(check.prices.date)}${check.prices.stale ? ' (old)' : ''}`,
    check.news.loaded && `new versions checked ${shortDate(check.news.savedAt)}${check.news.stale ? ' (old)' : ''}`
  ].filter(Boolean).join(', ');
  const action = !needPrices && !needNews ? null : {
    label: loading ? 'Loading…' : needPrices && needNews ? 'Check prices and new versions' : needPrices ? "Load today's prices" : 'Check for new versions',
    disabled: loading,
    hint: [needPrices && 'Downloads about 50 MB from Cardmarket.', needNews && 'Asks Scryfall one general question about announced cards.'].filter(Boolean).join(' ')
  };
  return { notes, lines, dates: dates && `${dates[0].toUpperCase()}${dates.slice(1)}.`, action, error, needPrices, needNews };
}

// Keeps the stored list of announced cards and runs the two downloads, each only after a press.
export function createBuyCheck({ host, redraw, guide, guides = createGuideStore({ storage: host.storage }) }) {
  const storage = {
    get: async key => (await host.storage.get(key))?.[key] ?? null,
    set: (key, value) => host.storage.set({ [key]: value })
  };
  let upcoming = null, loading = false, error = '', known = [], checked = null;
  const ready = (async () => {
    try { upcoming = await storage.get(UPCOMING_STORAGE_KEY); } catch { return; }
    redraw();
  })();
  // The price view of a card checks for new versions too.
  globalThis.chrome?.storage?.onChanged?.addListener?.((changes, areaName) => {
    if (areaName !== 'local' || !changes[UPCOMING_STORAGE_KEY]) return;
    upcoming = changes[UPCOMING_STORAGE_KEY].newValue ?? null;
    redraw();
  });

  return {
    ready,
    // The notes for the plan on screen. Null when the plan is not the one of the last run any more.
    model(result) {
      const choices = result && currentPlanChoices();
      if (!choices) return null;
      const key = [choices, result, guide(), upcoming];
      if (key.some((value, index) => value !== known[index])) {
        known = key;
        const rows = choices.cards(result);
        checked = checkPlanCards({
          rows, groups: state.activeDemandGroups || buildOfferGroups(state.parsed.sellers), guide: guide(), upcoming,
          narrowed: group => Object.values(state.variantPreferences[group.cardName] || {}).some(value => value && value !== 'any')
        });
        // Which rows of the plan each card stands in, by the plan's own listing ids.
        for (const card of checked.cards) {
          card.offers = new Set(rows.find(row => row.demandIndex === card.demandIndex).current.map(({ offer }) => `${offer.sellerIndex}:${offer.itemIndex}`));
        }
      }
      return buyModel(checked, { loading, error });
    },
    async load(model) {
      if (loading || !model) return;
      loading = true; error = ''; redraw();
      const failures = [];
      if (model.needPrices) {
        const prices = await downloadPriceGuide({ guides });
        if (!prices.ok) failures.push(prices.error);
      }
      if (model.needNews) {
        const news = await downloadUpcomingPrintings({ storage });
        if (news.ok) upcoming = news.upcoming; else failures.push(news.error);
      }
      loading = false; error = failures.join(' '); redraw();
    }
  };
}

// ── DOM ───────────────────────────────────────────────────────────────────────────────────
const GLYPH = { cheaper: 'layers', new: 'sparkles', outside: '' };

function versionNode(note, version, run, key) {
  const open = button('link-btn b-open', `${version.set}${version.foil ? ', foil' : ''}`,
    () => run('open-version', { idProduct: version.idProduct, foil: version.foil, cardName: note.card }), `${key}-open-${version.idProduct}-${version.foil}`);
  open.setAttribute('aria-label', `Prices of ${note.card}, ${version.set}`);
  const link = pageLink('link-btn b-market', 'Cardmarket', cardmarketUrl(`Products?idProduct=${version.idProduct}`, state.cardmarketCartUrl), `${note.card}, ${version.set}`);
  link.append(icon('ext'));
  return el('div', 'o-row b-version',
    cameraButton({ productId: version.idProduct, name: note.card, set: version.set, key: `${key}-${version.idProduct}-${version.foil}` }),
    open, el('span', 'o-price', version.price), el('span', 'o-meta', version.less), link);
}

// One line; the versions and the reasons open on a press.
export function buyNote(note, run, place) {
  const key = `buy-${place}-${note.kind}-${note.demand}`;
  const summary = el('summary', '', GLYPH[note.kind] && icon(GLYPH[note.kind]), el('span', '', note.line), icon('down'));
  const node = el('details', `b-note b-${note.kind}`, summary,
    el('div', 'body', ...note.versions.map(version => versionNode(note, version, run, key)), ...note.why.map(text => el('p', 'b-why', text))));
  node.dataset.key = key;
  return node;
}

// The block for the whole plan: which cards have a note, what was not checked, and the one button.
export function buyBlock(model, run) {
  if (!model) return null;
  const cards = [...new Set(model.notes.map(note => note.demand))];
  const action = model.action && button('btn btn-outline', model.action.label, () => run('check-buy'), 'check-buy');
  if (action) action.disabled = model.action.disabled;
  return el('section', 'b-block',
    el('h3', 'b-title', 'Before you buy'),
    cards.length > 0 && fold('buy-cards', { glyph: 'info', label: `${count(cards.length, 'card')} with a note` }, cards.map(demand => {
      const notes = model.notes.filter(note => note.demand === demand);
      return el('div', 'b-card', el('p', 'b-name', notes[0].card), ...notes.map(note => buyNote(note, run, 'all')));
    })),
    ...model.lines.map(text => el('p', 'b-line', text)),
    model.error && alertBox('danger', '', model.error),
    action && el('div', 'p-stack b-action', action, el('p', 'p-hint', model.action.hint)),
    model.dates && el('p', 'p-hint b-dates', model.dates));
}
