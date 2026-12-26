// The cards the user wants price emails about (sudden moves, and watch prices reached), written for their own price archive on GitHub.
// Pure. KAIKATA sends nothing itself: it opens a prefilled GitHub issue, and the user presses Create.
// The other end is src/watchlist.mjs in the price archive (format v1), so change both together.
import { lookupFor } from './price-hit.mjs';
import { isPlayableVersion } from './edition-names.mjs';

export const SHOCK_EMAILS_KEY = 'kaikataShockEmailsV1';
export const MAX_ISSUE_URL = 7500; // GitHub refuses addresses of about 8,000 characters
const TITLE = 'KAIKATA watchlist';
const FINISH = { yes: 'foil', no: 'nonfoil' };

export function restoreShockEmails(value) {
  const ok = value?.schemaVersion === 1 ? value : {};
  return {
    schemaVersion: 1, repo: parseRepo(ok.repo) || '', watches: ok.watches !== false,
    listIds: Array.isArray(ok.listIds) ? ok.listIds.filter(id => /^\d+$/.test(id)) : [],
    sent: typeof ok.sent?.text === 'string' && Number.isFinite(ok.sent.at) ? { text: ok.sent.text, at: ok.sent.at } : null
  };
}

// "owner/name" or the repository's address. null when it is neither.
export function parseRepo(value) {
  const clean = String(value || '').trim().replace(/^(?:https?:\/\/)?(?:www\.)?github\.com\//i, '').replace(/(?:\.git)?\/*$/, '');
  return /^[a-z\d](?:[a-z\d-]{0,38})\/[\w.-]{1,100}$/i.test(clean) && !/\/\.{1,2}$/.test(clean) ? clean : null;
}

const plain = name => String(name || '').replace(/\s+/g, ' ').trim().slice(0, 200);

function watchTarget(entry) {
  const { productId, metacardId } = entry.printing;
  const [kind, id] = productId ? ['product', productId] : ['card', metacardId];
  const not = kind === 'card' ? (entry.printing.excluded || []).map(Number) : [];
  return { kind: /^\d+$/.test(id) ? kind : 'name', id: Number(id), finish: entry.finish, ...(not.length ? { not } : {}), name: plain(entry.cardName) };
}

function wantTarget(want, lookup) {
  const finish = FINISH[want.foil] || 'any', name = plain(want.cardName);
  if (want.productPath === 'product' && want.idProduct) return { kind: 'product', id: want.idProduct, finish, name };
  // Any expansion: the picture names one printing, the price guide names the card behind it.
  const card = want.idProduct && lookup?.productFor(want.idProduct)?.idMetacard;
  return card ? { kind: 'card', id: card, finish, name } : { kind: 'name', finish, name };
}

/** Active watches plus the chosen wants lists, each card once. */
export function shockTargets({ entries = [], lists = [], listIds = [], guide = null } = {}) {
  const wants = lists.filter(list => listIds.includes(list.id)).flatMap(list => list.capture?.data.wants || []);
  const lookup = wants.length ? lookupFor(guide) : null;
  const found = new Map();
  for (const target of [...entries.filter(entry => !entry.paused).map(watchTarget), ...wants.map(want => wantTarget(want, lookup))]) {
    if (target.kind === 'name' && !target.name) continue;
    const key = finish => `${target.kind}|${target.kind === 'name' ? target.name.toLowerCase() : target.id}|${finish}`;
    if (found.has(key('any'))) continue;
    if (target.finish === 'any') { found.delete(key('foil')); found.delete(key('nonfoil')); }
    // A wants list that takes any printing wins over the printings a watch leaves out.
    const held = found.get(key(target.finish));
    if (held?.not && !target.not) delete held.not;
    found.set(key(target.finish), held || target);
  }
  return [...found.values()];
}

/**
 * The watches' own prices, one per card and finish: the highest one, because that is reached first.
 * With a guide, collector and oversized printings are left out, as everywhere a watch decides.
 */
export function priceTargets({ entries = [], guide = null } = {}) {
  const lookup = lookupFor(guide), found = new Map();
  for (const entry of entries) {
    if (entry.paused || entry.targetBasis !== 'unit' || !(entry.targetCents > 0)) continue;
    const { kind, id, not = [], name } = watchTarget(entry);
    if (kind === 'name') continue;
    const others = kind === 'card' ? (lookup?.printingsOf(id) || []).filter(product => !isPlayableVersion(product)).map(product => product.idProduct) : [];
    const out = [...new Set([...not, ...others])].sort((a, b) => a - b);
    const key = `${kind}|${id}|${entry.finish}`, held = found.get(key);
    found.set(key, { kind, id, finish: entry.finish, price: Math.max(entry.targetCents, held?.price || 0), name,
      not: held ? held.not.filter(other => out.includes(other)) : out });
  }
  return [...found.values()];
}

export function shockListText(targets, { names = true } = {}) {
  const lines = targets.map(({ kind, id, finish, price, not, name }) => kind === 'name' ? `name ${finish} ${name}`
    : `${price ? 'price ' : ''}${kind} ${id} ${finish}${price ? ` ${price}` : ''}${not?.length ? ` not=${not.join(',')}` : ''}${names && name ? ` ${name}` : ''}`);
  return [`KAIKATA watchlist v1, ${lines.length} ${lines.length === 1 ? 'line' : 'lines'}`, ...lines].join('\n');
}

/** Address of the prefilled issue. A list too long for an address goes without card names first; `paste` holds it if that is still too long. */
export function shockIssue(repo, targets) {
  const base = `https://github.com/${repo}/issues/new?title=${encodeURIComponent(TITLE)}`;
  const filled = names => `${base}&body=${encodeURIComponent(`\`\`\`\n${shockListText(targets, { names })}\n\`\`\``)}`;
  const url = [filled(true), filled(false)].find(address => address.length <= MAX_ISSUE_URL);
  return url ? { url, paste: '' } : { url: base, paste: shockListText(targets) };
}
