// KAIKATA live test: does Cardmarket accept a button press made by a script?
// Paste into the Chrome console on ONE of these pages. It does one thing per paste and shows the result in a box:
//   a seller's Singles page  -> puts 1 copy of the cheapest card on the page (2 EUR at most) into the cart
//   the cart page            -> removes that same card again
//   a Shopping Wizard result -> unticks one card of a seller with two or more cards, then presses that seller's button
// It never opens the checkout, sends nothing to anyone but Cardmarket, and keeps its notes in this browser only.
(async () => {
  const KEY = 'kaikataLiveTest';
  const notes = JSON.parse(localStorage.getItem(KEY) || '{"lines":[],"added":null}');
  const box = document.createElement('div');
  box.id = 'kaikata-live-test';
  box.style.cssText = 'position:fixed;z-index:99999;right:16px;bottom:16px;width:380px;max-height:70vh;overflow:auto;padding:14px 16px;border-radius:10px;background:#111;color:#fff;font:14px/1.45 system-ui;white-space:pre-wrap';
  document.getElementById(box.id)?.remove();
  document.body.append(box);
  const save = () => { localStorage.setItem(KEY, JSON.stringify(notes)); box.textContent = `KAIKATA live test\n\n${notes.lines.join('\n')}`; };
  const say = line => { notes.lines.push(line); save(); };
  const wait = ms => new Promise(done => setTimeout(done, ms));
  const euro = text => { const hit = String(text || '').match(/([\d.,]+)\s*€/); return hit ? Number(hit[1].replace(/\./g, '').replace(',', '.')) : NaN; };
  const cart = () => {
    const node = document.querySelector('#cart');
    return { count: Number(node?.querySelector('.main-nav-badge')?.textContent.trim()) || 0, value: euro(node?.textContent) || 0 };
  };
  const change = (a, b) => `cart ${a.count} -> ${b.count} cards, ${a.value.toFixed(2)} -> ${b.value.toFixed(2)} EUR`;
  const until = async (test, ms = 12000) => { for (let t = 0; t < ms; t += 250) { if (test()) return true; await wait(250); } return false; };
  const path = location.pathname;
  const add = 'form[data-ajax-action="ShoppingCart_Add_AddArticlesFromUserOffers"]';
  window.addEventListener('pagehide', () => { notes.lines.push('   (Cardmarket reloaded the page after the press)'); localStorage.setItem(KEY, JSON.stringify(notes)); }, { once: true });

  if (/checkout/i.test(path)) return say('This is the checkout. Nothing was done.');

  if (/\/Users\/[^/]+\/Offers\/Singles/i.test(path)) {
    const rows = [...document.querySelectorAll('[id^="stockRow"]')].map(row => ({
      row, id: row.id.slice(8), price: euro(row.querySelector('.color-primary')?.textContent), form: row.querySelector(add),
      name: row.querySelector('a[href*="/Products/Singles/"]')?.textContent.trim() || ''
    })).filter(entry => entry.form && entry.price > 0).sort((a, b) => a.price - b.price);
    const pick = rows[0];
    if (!pick) return say('ADD: no card with an Add button was found on this page. Nothing was pressed.');
    if (pick.price > 2) return say(`ADD: the cheapest card here costs ${pick.price.toFixed(2)} EUR. Open a seller with a card up to 2 EUR. Nothing was pressed.`);
    const select = pick.row.querySelector(`select[name="amount[${pick.id}]"]`);
    if (select) { select.value = '1'; select.dispatchEvent(new Event('change', { bubbles: true })); }
    const before = cart();
    notes.added = { id: pick.id, name: pick.name };
    say(`ADD: pressing "Put in shopping cart" for ${pick.name}, ${pick.price.toFixed(2)} EUR ...`);
    pick.form.querySelector('button[type="submit"]').click();
    const ok = await until(() => cart().count > before.count);
    await wait(1000);
    return say(`   ${ok ? 'YES, it worked' : 'NO, the cart did not change'}: ${change(before, cart())}`);
  }

  if (/\/ShoppingCart\/?$/i.test(path)) {
    if (!notes.added) return say('REMOVE: run the test on a seller page first. Nothing was pressed.');
    const forms = [...new Map([...document.querySelectorAll('form[data-ajax-action="ShoppingCart_RemoveArticle"]')]
      .map(form => [form.querySelector('[name="idArticle"]')?.value, form])).entries()];
    const rowOf = form => form.closest('tr, [data-article-id]');
    const byId = forms.filter(([id]) => id === notes.added.id);
    const byName = forms.filter(([, form]) => rowOf(form)?.textContent.includes(notes.added.name));
    const [hit] = byId.length ? byId : byName.length === 1 ? byName : [];
    if (!hit) return say(`REMOVE: ${notes.added.name} was not found for certain. Remove it by hand. Nothing was pressed.`);
    const [id, form] = hit, before = cart();
    say(`REMOVE: pressing the trash button for ${notes.added.name} (article number ${id === notes.added.id ? 'unchanged' : 'changed by Cardmarket'}) ...`);
    form.querySelector('button[type="submit"]').click();
    const gone = () => ![...document.querySelectorAll('form[data-ajax-action="ShoppingCart_RemoveArticle"] [name="idArticle"]')].some(input => input.value === id);
    const ok = await until(gone);
    await wait(1000);
    if (ok) notes.added = null;
    return say(`   ${ok ? 'YES, it worked' : 'NO, the card is still there (or Cardmarket asks a question)'}: ${change(before, cart())}`);
  }

  if (/Wizard/i.test(path)) {
    const ids = form => [...form.querySelectorAll('input[name^="idArticle["]')].map(input => input.name.match(/\d+/)[0]);
    const form = [...document.querySelectorAll('form[data-ajax-callback="AjaxActions.addToShoppingCart"]')].find(one => ids(one).length > 1);
    if (!form) return say('WIZARD: no seller with two or more cards in this result. Nothing was pressed.');
    const all = ids(form);
    let card = form.parentElement;
    while (card && !card.querySelector(`input[name="checkboxArticle[${all[0]}]"]`)) card = card.parentElement;
    if (!card) return say('WIZARD: the tick boxes were not found. Nothing was pressed.');
    const amounts = Object.fromEntries(all.map(id => [id, Number(form.querySelector(`input[name="amount[${id}]"]`)?.value) || 1]));
    const boxes = [...card.querySelectorAll(`input[name="checkboxArticle[${all[0]}]"]`)].filter(input => input.checked);
    for (const input of boxes) if (input.checked) input.click();
    await wait(800);
    const inForm = ids(form).includes(all[0]) && form.querySelector(`input[name="amount[${all[0]}]"]`)?.value !== '0';
    const rest = all.slice(1).reduce((sum, id) => sum + amounts[id], 0), whole = rest + amounts[all[0]];
    const before = cart();
    say(`WIZARD: seller with ${all.length} cards, unticked one (${inForm ? 'the form still lists it' : 'it left the form at once'}). Pressing "Add to cart" ...`);
    form.querySelector('button[type="submit"]').click();
    const ok = await until(() => cart().count > before.count);
    await wait(1000);
    const more = cart().count - before.count;
    return say(`   ${!ok ? 'NO, the cart did not change' : more === rest ? 'YES, only the ticked cards were added' : more === whole ? 'The press works, but the unticked card was added too' : `The press works, but ${more} copies came in instead of ${rest}`}: ${change(before, cart())}`);
  }

  say('Open a seller\'s Singles page, your cart or a Shopping Wizard result, then paste again.');
})();
