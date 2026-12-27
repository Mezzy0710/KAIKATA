// The Watchlist's list for price shock emails: which cards it holds, its text, the prefilled GitHub issue, the panel section.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { fakeDocument } from './helpers/fake-dom.mjs';
import { compactPriceGuide } from '../src/price-guide-loader.mjs';
import { MAX_ISSUE_URL, SHOCK_EMAILS_KEY, parseRepo, priceTargets, restoreShockEmails, shockIssue, shockListText, shockTargets } from '../src/shock-email-list.mjs';
import { initShockEmails, shockEmailsModel } from '../src/panel-shock-emails.mjs';

const read = path => fs.readFileSync(new URL(path, import.meta.url), 'utf8');
const context = vm.createContext({});
for (const file of ['cartforge-wants-parser.js', 'cartforge-wantslist-parser.js']) vm.runInContext(read(`../extension/${file}`), context);
const data = JSON.parse(JSON.stringify(context.CartforgeWantsListParser.parseWantsList(read('fixtures/pages-2026-12/wants-list.html'), 'https://www.cardmarket.com/en/Magic/Wants/90000001')));
const NOW = Date.parse('2026-12-24T12:00:00Z');
const list = { id: '90000001', name: 'Test deck', capture: { capturedAt: new Date(NOW - 7200000).toISOString(), data } };
const watch = (id, cardName, printing, finish = 'nonfoil', paused = false) => ({ id, cardName, printing, finish, paused });
const entries = [watch('a', 'Sol Ring', { productId: '254220' }), watch('b', 'Griselbrand', { metacardId: '12345' }, 'foil'), watch('c', 'Paused', { productId: '7' }, 'nonfoil', true)];

// ── repository ──
for (const value of ['me/my-archive', ' https://github.com/me/my-archive/ ', 'github.com/me/my-archive.git']) assert.equal(parseRepo(value), 'me/my-archive', value);
for (const value of ['', 'me', 'me/my archive', 'https://evil.example/me/x', 'me/x/issues', 'me/..', 'me/x?y=1']) assert.equal(parseRepo(value), null, value);
assert.deepEqual(restoreShockEmails({ schemaVersion: 1, repo: 'x', listIds: ['1', 'a'], sent: { text: 1 } }), { schemaVersion: 1, repo: '', watches: true, listIds: ['1'], sent: null });

// ── list ──
assert.equal(shockListText(shockTargets({ entries })), 'KAIKATA watchlist v1, 2 lines\nproduct 254220 nonfoil Sol Ring\ncard 12345 foil Griselbrand', 'paused watches stay out');
assert.equal(shockTargets({ entries, lists: [list] }).length, 2, 'a wants list only counts when chosen');
const all = shockTargets({ entries, lists: [list], listIds: ['90000001'] });
assert.equal(all.length, 2 + data.wants.length);
const wantFor = kind => data.wants.find(want => want.productPath === kind);
const exact = wantFor('product'), any = wantFor('any');
assert.ok(all.some(target => target.kind === 'product' && target.id === exact.idProduct && target.name === exact.cardName));
assert.ok(all.some(target => target.kind === 'name' && target.name === any.cardName), 'without daily prices an any-expansion want goes by name');
const createdAt = '2026-12-24T02:46:53+0100';
const guide = compactPriceGuide({ savedAt: NOW, priceGuide: { createdAt, priceGuides: [] }, productList: { createdAt, products: [{ idProduct: any.idProduct, name: any.cardName, idExpansion: 1, idMetacard: 777 }] } });
assert.ok(shockTargets({ lists: [list], listIds: ['90000001'], guide }).some(target => target.kind === 'card' && target.id === 777));
const wants = (...rows) => ({ lists: [{ id: '1', name: 'x', capture: { data: { wants: rows.map(([idProduct, foil]) => ({ idProduct, foil, productPath: 'product', cardName: 'Sol  Ring' })) } } }], listIds: ['1'] });
assert.deepEqual(shockTargets(wants([5, 'yes'], [5, 'no'], [5, 'yes'], [6, 'any'])).map(t => [t.id, t.finish, t.name]), [[5, 'foil', 'Sol Ring'], [5, 'nonfoil', 'Sol Ring'], [6, 'any', 'Sol Ring']]);
assert.deepEqual(shockTargets(wants([5, 'yes'], [5, 'any'], [5, 'no'])).map(t => t.finish), ['any'], '"any" covers foil and non-foil');

// ── target prices ──
const priced = (entry, targetCents) => ({ ...entry, targetCents, targetBasis: 'unit' });
const targets = priceTargets({ entries: [priced(entries[0], 150), priced(entries[1], 2499), priced(entries[2], 100), { ...priced(entries[0], 90), targetBasis: 'delivered' }] });
assert.equal(shockListText(targets), 'KAIKATA watchlist v1, 2 lines\nprice product 254220 nonfoil 150 Sol Ring\nprice card 12345 foil 2499 Griselbrand', 'paused and delivered prices stay out');
const twice = [priced(watch('d', 'Tower', { metacardId: '5', excluded: ['8', '9'] }), 100), priced(watch('e', 'Tower', { metacardId: '5', excluded: ['9'] }), 300)];
assert.deepEqual(priceTargets({ entries: twice }).map(t => [t.price, t.not]), [[300, [9]]], 'the highest price, and only what both leave out');
assert.match(shockListText(priceTargets({ entries: twice })), /price card 5 nonfoil 300 not=9 Tower/);
const withCopy = compactPriceGuide({ savedAt: NOW, priceGuide: { createdAt, priceGuides: [] }, productList: { createdAt, products: [{ idProduct: 31, name: 'Tower', idExpansion: 1, idMetacard: 5 }, { idProduct: 32, name: 'Tower', idExpansion: 3, idMetacard: 5 }] } });
const { isPlayableVersion } = await import('../src/edition-names.mjs');
const skipped = [31, 32].filter(idProduct => !isPlayableVersion({ idProduct, idExpansion: idProduct === 31 ? 1 : 3 }));
assert.deepEqual(priceTargets({ entries: [priced(watch('f', 'Tower', { metacardId: '5' }), 100)], guide: withCopy })[0].not, skipped);
// A changed watch price asks to send again.
const own = [priced(entries[0], 150)], asSent = { text: shockListText([...shockTargets({ entries: own }), ...priceTargets({ entries: own })]), at: NOW };
assert.equal(shockEmailsModel({ settings: restoreShockEmails({ schemaVersion: 1, repo: 'me/a', sent: asSent }), entries: own }).state, 'current');
assert.equal(shockEmailsModel({ settings: restoreShockEmails({ schemaVersion: 1, repo: 'me/a', sent: asSent }), entries: [priced(entries[0], 140)] }).state, 'changed');

// ── issue ──
const bodyOf = url => new URL(url).searchParams.get('body');
const issue = shockIssue('me/my-archive', all);
assert.ok(issue.url.startsWith('https://github.com/me/my-archive/issues/new?title=KAIKATA%20watchlist&body='));
assert.equal(bodyOf(issue.url), `\`\`\`\n${shockListText(all)}\n\`\`\``);
const many = n => Array.from({ length: n }, (_, i) => ({ kind: 'product', id: 100000 + i, finish: 'nonfoil', name: 'A card with a rather long name, indeed' }));
const long = shockIssue('me/a', many(120));
assert.ok(long.url.length <= MAX_ISSUE_URL && !bodyOf(long.url).includes('long name') && !long.paste, 'a long list goes without names');
const huge = shockIssue('me/a', many(500));
assert.equal(bodyOf(huge.url), null);
assert.equal(huge.paste.split('\n').length, 501);

// ── model ──
const settings = value => restoreShockEmails({ schemaVersion: 1, ...value });
let model = shockEmailsModel({ settings: settings({}), entries, lists: [list, { id: '2', name: 'Unread', capture: null }], now: NOW });
assert.deepEqual([model.state, model.issue, model.setup, model.watches, model.lists], ['new', null, true, { on: true, meta: '2 cards' }, [{ id: '90000001', name: 'Test deck', on: false, meta: `${data.wants.length} cards, read 2 h ago` }]]);
// A build of the owner brings the address: never asked. What the user entered wins.
model = shockEmailsModel({ settings: settings({}), builtIn: 'me/built', entries });
assert.deepEqual([model.setup, model.changeable, model.repoText], [false, false, '']);
assert.ok(model.issue.url.startsWith('https://github.com/me/built/issues/new?'));
assert.ok(shockEmailsModel({ settings: settings({ repo: 'me/own' }), builtIn: 'me/built', entries }).issue.url.startsWith('https://github.com/me/own/'));
assert.equal(shockEmailsModel({ settings: settings({}), builtIn: 'not a repo', entries }).setup, true);
// The Watchlist can be left out.
model = shockEmailsModel({ settings: settings({ repo: 'me/a', watches: false, listIds: ['90000001'] }), entries, lists: [list] });
assert.equal(model.total, data.wants.length);
const sent = { text: shockListText(shockTargets({ entries })), at: NOW };
model = shockEmailsModel({ settings: settings({ repo: 'me/a', sent }), entries });
assert.deepEqual([model.state, model.sentAt], ['current', '24 Dec']);
assert.equal(shockEmailsModel({ settings: settings({ repo: 'me/a', sent }), entries: entries.slice(1) }).state, 'changed');
assert.match(bodyOf(shockEmailsModel({ settings: settings({ repo: 'me/a', sent }) }).issue.url), /v1, 0 lines/, 'an empty list can stop the emails');
assert.equal(shockEmailsModel({ settings: settings({ repo: 'me/a' }) }).issue, null);

// ── panel section ──
fakeDocument();
const memory = {}, toasts = [];
const storage = { async get(key) { return key in memory ? { [key]: structuredClone(memory[key]) } : {}; }, async set(values) { Object.assign(memory, structuredClone(values)); } };
const view = initShockEmails({ storage, toast: text => toasts.push(text), captures: () => ({ lists: [list] }), archive: async () => '' });
await view.ready;
view.draw({ entries, guide: null });
const field = () => view.root.querySelectorAll('input').find(node => node.id === 'panelShockRepo');
const boxes = () => view.root.querySelectorAll('input').filter(node => node.type === 'checkbox'), link = () => view.root.querySelector('a');
assert.match(view.root.text, /Emails about your cards.*Not set up.*Asked once.*This Watchlist, 2 cards.*Test deck.*Get emails.*First enter the address of your price archive/);
assert.equal(link(), null);
field().value = 'nonsense'; await field().fire('change');
assert.match(view.root.text, /not the address of a GitHub repository/);
assert.equal(field().value, 'nonsense', 'what was typed stays');
field().value = 'https://github.com/me/my-archive'; await field().fire('change');
assert.equal(field(), undefined, 'the field goes once the address is known');
boxes()[1].checked = true; await boxes()[1].fire('change');
assert.match(view.root.text, new RegExp(`GitHub opens with ${2 + data.wants.length} cards filled in`));
assert.equal(memory[SHOCK_EMAILS_KEY].sent, null, 'nothing counts as sent before the click');
await link().fire('click'); await new Promise(resolve => setTimeout(resolve));
assert.match(view.root.text, /opened on GitHub.*Open on GitHub again.*If you pressed Create there/);
assert.equal(memory[SHOCK_EMAILS_KEY].sent.text, shockListText(all));
boxes()[0].checked = false; await boxes()[0].fire('change');
assert.match(view.root.text, /Your list changed.*Update emails/);
await link().fire('click'); await new Promise(resolve => setTimeout(resolve));
assert.equal(memory[SHOCK_EMAILS_KEY].sent.text, shockListText(shockTargets({ lists: [list], listIds: ['90000001'] })), 'an unticked Watchlist is not sent');
boxes()[1].checked = false; await boxes()[1].fire('change');
assert.match(view.root.text, /Stop emails/);
await view.root.querySelectorAll('button').find(node => node.textContent === 'Change price archive').fire('click');
assert.equal(field().value, 'me/my-archive');
// With the address from the build the field never shows.
for (const key of Object.keys(memory)) delete memory[key];
const owner = initShockEmails({ storage, toast() {}, archive: async () => 'me/built' });
await owner.ready;
owner.draw({ entries, guide: null });
assert.equal(owner.root.querySelectorAll('input').some(node => node.id === 'panelShockRepo'), false);
assert.match(owner.root.text, /Get emails.*GitHub opens with 2 cards filled in/);
console.log('✓ shock emails: address, list, prefilled issue, model and panel section');
