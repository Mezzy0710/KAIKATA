// Part of scripts/panel-e2e.cjs: the user's own choices on the Plan screen, with the real worker.
//   price against shipments → Swap → Undo → reload → use the plan → Swap on a confirmed plan
// The September cart is handed over the way the cart page's "Transfer to KAIKATA" does it.
const fs = require('node:fs');
const path = require('node:path');

const FIXTURE = path.resolve(__dirname, '../tests/fixtures/real-cart-2026-09.txt');
const PLAN_KEY = 'cartforgeConfirmedPlanV3';

module.exports = async function choiceSteps({ panel, openPanel, waitOpen, check, shots }) {
  let view;
  const attach = async (next) => { panel = next; await panel.setViewportSize({ width: 420, height: 900 }); view = panel.locator('#panelPlanView'); };
  await attach(panel);
  const text = async (selector) => (await view.locator(selector).first().innerText()).replace(/\s+/g, ' ');
  const total = async () => Number((await text('.p-key')).match(/€(\d+\.\d\d)/)[1]);
  const dial = () => view.locator('.p-dial button').evaluateAll((nodes) => nodes.map((node) => `${node.innerText.replace(/\s+/g, ' ').trim()}${node.getAttribute('aria-pressed') === 'true' ? ' *' : ''}`));
  const totalIs = (amount) => panel.waitForFunction((expected) => document.querySelector('#panelPlanView .p-key')?.textContent.includes(expected), `€${amount.toFixed(2)}`, { timeout: 20000 });
  const cents = (value) => Math.round(value * 100);
  const stored = () => panel.evaluate(async (key) => (await chrome.storage.local.get(key))[key]?.plan, PLAN_KEY);
  // The offer that raises the total least, or the one with this key; opens its seller.
  const cheapestSwap = async (key = '') => {
    await view.locator('.o-use').first().waitFor({ state: 'attached' });
    await panel.waitForFunction(() => [...document.querySelectorAll('#panelPlanView .o-choice')].filter((row) => /Swap|Keep/.test(row.textContent)).every((row) => /€/.test(row.querySelector('.o-diff').textContent)), null, { timeout: 30000 });
    return view.evaluate((root, wanted) => {
      const rows = [...root.querySelectorAll('.o-choice')].filter((row) => row.querySelector('.o-use')?.textContent.trim().match(/^(Swap|Keep)$/));
      const price = (row) => { const found = row.querySelector('.o-diff').textContent.match(/([+−]?)€(\d+\.\d\d)/); return Number(found[2]) * (found[1] === '−' ? -1 : 1); };
      const row = rows.filter((one) => (wanted ? one.querySelector('.o-use').dataset.key === wanted : price(one) > 0)).sort((a, b) => price(a) - price(b))[0];
      if (!row) return null;
      for (let at = row; at !== root; at = at.parentElement) if (at.matches('details')) at.open = true;
      return { price: price(row), row: row.textContent, key: row.querySelector('.o-use').dataset.key };
    }, key);
  };
  // By its key: the exact calculation still puts in figures, and each of them draws the rows again.
  const pressSwap = ({ key }) => view.locator(`[data-key="${key}"]`).click();
  const proven = () => view.locator('.p-dial button[title^="Checked: no cheaper plan"]').waitFor({ timeout: 30000 });
  // After the plan the solver works out the swap figures, for at most a minute; then its worker is gone.
  const oneWorker = async () => { for (let left = 150; left && panel.workers().length !== 1; left -= 1) await panel.waitForTimeout(500); return panel.workers().length; };

  await panel.evaluate(async (payload) => chrome.storage.local.set({ cartforgeIncomingCartV1: { payload } }), JSON.parse(fs.readFileSync(FIXTURE, 'utf8').replace(/^\s*CARTFORGE_CART=/, '')));
  await panel.waitForFunction(() => /23 sellers/.test(document.querySelector('#panelCartView')?.textContent || ''), null, { timeout: 15000 });
  await panel.getByRole('button', { name: 'Continue without a wants list' }).click();
  await waitOpen('plan');
  await panel.click('#panelSkip');
  await view.locator('.p-dial').waitFor({ timeout: 30000 });
  await view.locator('.p-dial button').nth(2).waitFor({ timeout: 30000 }); // the rows come one by one
  check('price against shipments: the three plans of the September cart', JSON.stringify(await dial()) === '["13 cheapest *","12 +€3.00","11 +€24.24"]', JSON.stringify(await dial()));
  check('the search runs beside the panel', panel.workers().length >= 1, String(panel.workers().length));
  check('the figures are read out in words, never as "the best"', await view.locator('.p-dial button').nth(1).getAttribute('aria-label') === '12 shipments, €3.00 more than the cheapest found' && !/\bbest\b/i.test(await view.innerText()));
  await proven();
  const workers = await oneWorker();
  check('the exact calculation runs in the extension and ends', workers === 1, String(workers));
  const cheapest = await total();
  await shots(panel, 'step-2-plan-choices');

  await view.locator('.p-dial button').nth(1).click();
  await totalIs(cheapest + 3);
  check('12 shipments: the plan changes with it', /€3\.00 more than your cart .* 12 .*shipments, 1 fewer/.test(await text('.p-key')) && (await dial())[1] === '12 +€3.00 *', `${await text('.p-key')} ${await dial()}`);
  const toast = await panel.locator('#panelToast').innerText();
  check('the message says what changed', /Total \+€3\.00, 12 shipments instead of 13/.test(toast.replace(/\s+/g, ' ')), toast);

  const offer = await cheapestSwap(), before = await total();
  check('offers show what the swap changes', Boolean(offer), 'no Swap button');
  await shots(panel, 'step-2-plan-offers');
  await pressSwap(offer);
  await view.locator('.p-own').waitFor({ timeout: 20000 });
  await view.locator('.p-dial').waitFor({ timeout: 30000 });
  await proven();
  const swapped = await total();
  check('a swap never costs more than its figure', cents(swapped - before) <= cents(offer.price), `${before} → ${swapped}, shown ${offer.price}, ${offer.row}`);
  check('the choice is named with an undo', /1 choice of yours/.test(await text('.p-own')) && /Undo it/.test(await text('.p-own')), await text('.p-own'));
  await shots(panel, 'step-2-plan-swapped');

  await view.locator('.p-own button').click();
  await totalIs(before);
  check('undo goes back to the cent', cents(await total()) === cents(before) && await view.locator('.p-own').count() === 0);
  await pressSwap(await cheapestSwap(offer.key));
  await view.locator('.p-own').waitFor({ timeout: 20000 });
  await totalIs(swapped);

  const rowsNow = async () => (await view.locator('.s-line').allInnerTexts()).filter((row) => /€/.test(row)).map((row) => row.replace(/\s+/g, ' ')).join(' | ');
  const sellersBefore = await rowsNow();
  await panel.waitForTimeout(800); await panel.close();
  await attach(await openPanel());
  await waitOpen('plan');
  await view.locator('.p-own').waitFor({ timeout: 20000 });
  check('a reload keeps the shipments and the swap', cents(await total()) === cents(swapped) && await rowsNow() === sellersBefore, `${await total()} / ${swapped}\n${await rowsNow()}\n${sellersBefore}`);

  await panel.waitForFunction(() => document.querySelector('#panelPrimary').textContent === 'Use this plan' && !document.querySelector('#panelPrimary').disabled);
  await panel.click('#panelPrimary');
  await panel.waitForFunction(async (key) => Boolean((await chrome.storage.local.get(key))[key]), PLAN_KEY, { timeout: 10000 });
  const plan = await stored();
  check('the confirmed plan is the one on screen', cents(plan.totals.selectedTotal) === cents(swapped) && plan.sellers.length >= 12, `${plan.totals.selectedTotal} / ${swapped}`);

  // Changing a confirmed plan asks first, like "Change and re-plan".
  await panel.click('.seg[data-stage="plan"]'); await waitOpen('plan');
  await pressSwap(await cheapestSwap());
  await panel.locator('[role="alertdialog"]').waitFor();
  await panel.click('#panelKeepPlan');
  check('a swap on a confirmed plan asks, Keep changes nothing', (await stored())?.optimizationSessionId === plan.optimizationSessionId && cents(await total()) === cents(swapped), `${await total()}`);
  await view.locator('.o-use').first().waitFor({ state: 'attached' });
  await pressSwap(await cheapestSwap());
  await panel.locator('[role="alertdialog"]').waitFor();
  await panel.click('#panelClearPlan');
  await panel.waitForFunction(() => /2 choices of yours/.test(document.querySelector('#panelPlanView .p-own')?.textContent || ''), null, { timeout: 20000 });
  check('after Clear plan the swap is made and must be confirmed again', !(await stored()) && await panel.locator('#panelPrimary').innerText() === 'Use this plan', await panel.locator('#panelPrimary').innerText());
  await view.locator('.p-own button').click();
  await totalIs(before);
  check('Undo all takes back every choice', await view.locator('.p-own').count() === 0);
  return panel;
};
