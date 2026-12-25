// The buying facts under a card's price: a new version that is announced, what a copy costs delivered,
// the lowest and highest price of 90 days, and foil beside non-foil. Pure; facts only, no advice.
import { guidePrices, printingNames, shortDay } from './panel-price-model.mjs?v=20261225n1';
import { calculateShippingCost, calculateTrusteeFee } from './shipping.mjs?v=20261225n1';
import { createUpcomingLookup } from './upcoming-printings.mjs';
import { panelMoney } from './panel-view.mjs?v=20261225n1';

const RANGE_DAYS = 90;
const SELLER_COUNTRY = 'Germany';
const MIN_PRICE_FOR_EFFECT = 2; // € per copy; what a new version did to older ones was only measured from here up
// Every set has them, so the list of announced cards leaves them out.
const BASIC_LAND = /^(Snow-Covered )?(Plains|Island|Swamp|Mountain|Forest)$|^Wastes$/i;

const cents = value => Math.round(value * 100);
const longDate = day => new Date(`${day}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
const inSet = printing => (printing.setName ? ` (${printing.setName})` : '');

// upcoming: the stored answer of upcoming-printings.mjs or null. Null for basic lands.
export function newsFact({ name, productId = '', price = null, upcoming = null, loading = false, error = '', now = Date.now() }) {
  if (BASIC_LAND.test(String(name).trim())) return null;
  const lookup = createUpcomingLookup(upcoming, { now });
  const action = lookup && !lookup.stale ? null : { label: loading ? 'Loading…' : 'Check for new versions', disabled: loading };
  const base = { action, error, found: false, text: '', more: [], checked: lookup ? shortDay(lookup.savedAt) : '', stale: Boolean(lookup?.stale) };
  if (!lookup) return { ...base, text: 'New versions have not been checked.' };
  const printings = [...new Map(lookup.printingsOf(name).map(one => [`${one.releasedAt}|${one.setName}`, one])).values()];
  if (!printings.length) return { ...base, text: `No new version announced (checked ${base.checked}).` };
  const notOut = printings.find(one => one.firstPrinting);
  const own = productId && lookup.printingsOf(name).find(one => String(one.idProduct) === String(productId));
  const first = notOut || own || printings[0];
  const text = `${notOut ? 'This card comes out' : own ? 'This version comes out' : 'A new version comes out'} on ${longDate(first.releasedAt)}${inSet(first)}.`;
  const more = printings.filter(one => one !== first && !(one.releasedAt === first.releasedAt && one.setName === first.setName))
    .slice(0, 2).map(one => `Also on ${longDate(one.releasedAt)}${inSet(one)}.`);
  if (!notOut && !own && price >= MIN_PRICE_FOR_EFFECT) more.push('Older versions got about 13 % cheaper in the one set measured.');
  return { ...base, found: true, text, more };
}

// One copy, alone in its parcel, from a German seller who asks the usual price.
export function costFact(price, shippingRecords) {
  if (!(price > 0) || !shippingRecords?.length) return null;
  const shipping = calculateShippingCost({ shippingRecords, country: SELLER_COUNTRY, cardCount: 1, orderValue: price });
  if (!shipping.ok) return null;
  const { fee } = calculateTrusteeFee({ articleValue: price, shippingMethod: shipping.method, tracked: shipping.tracked, isRegistered: shipping.isRegistered });
  return {
    total: `About ${panelMoney((cents(price) + cents(shipping.cost) + cents(fee)) / 100)} with shipping`,
    parts: `Bought alone from a German seller: ${panelMoney(price)} usual price + ${panelMoney(shipping.cost)} ${shipping.tracked ? 'tracked shipping' : 'shipping'}${fee ? ` + ${panelMoney(fee)} trustee fee` : ''}.`,
    caveat: 'An estimate: the usual price is for all countries.'
  };
}

// days and values: the line of the chart, one price per day, today last.
export function rangeFact(days, values) {
  const from = Math.max(0, values.length - RANGE_DAYS);
  const seen = values.map((value, index) => ({ value, day: days[index], index })).filter(one => one.index >= from && Number.isFinite(one.value));
  const today = values.at(-1);
  if (seen.length < 2 || !Number.isFinite(today)) return null;
  // Of several days with the same price the latest one is named.
  const low = seen.reduce((a, b) => (cents(b.value) <= cents(a.value) ? b : a));
  const high = seen.reduce((a, b) => (cents(b.value) >= cents(a.value) ? b : a));
  const above = (cents(today) - cents(low.value)) / 100, below = (cents(high.value) - cents(today)) / 100;
  const sentence = !above && !below ? 'The price has not changed in this time.'
    : !above ? `Today is the lowest price of this time, ${panelMoney(below)} below the highest.`
      : !below ? `Today is the highest price of this time, ${panelMoney(above)} above the lowest.`
        : `Today is ${panelMoney(above)} above the lowest and ${panelMoney(below)} below the highest.`;
  const row = (label, one) => ({ label, day: shortDay(one.day), value: panelMoney(one.value) });
  return {
    title: seen[0].index > from ? `Since ${shortDay(seen[0].day)}` : `Last ${RANGE_DAYS} days`,
    rows: [row('Lowest', low), row('Highest', high)], sentence
  };
}

// The usual price of both finishes. Over all printings each finish has its own cheapest one, so
// its set is named: the two may be different printings.
export function finishFact(guide, metacardId, scope, names) {
  const of = foil => guidePrices(guide, scope === 'any' ? { metacardId } : { productId: scope }, foil);
  const plain = of(false), foil = of(true);
  if (!(plain.trend > 0) || !(foil.trend > 0)) return null;
  const more = (cents(foil.trend) - cents(plain.trend)) / 100;
  const row = (label, one) => ({ label, set: scope === 'any' ? names.get(one.productId) || '' : '', value: panelMoney(one.trend) });
  return {
    rows: [row('Non-foil', plain), row('Foil', foil)],
    sentence: !more ? 'Foil costs the same.' : `Foil costs ${panelMoney(Math.abs(more))} ${more > 0 ? 'more' : 'less'}.`
  };
}

/** model: priceViewModel() of the same card. */
export function priceFacts({ guide, model, setNames = null, shippingRecords = null, upcoming = null, loading = false, error = '', now = Date.now() }) {
  const names = printingNames(guide, model.metacardId, setNames, model.scope);
  const price = guidePrices(guide, model.scope === 'any' ? { metacardId: model.metacardId } : { productId: model.scope }, model.finish === 'foil').trend;
  return {
    news: newsFact({ name: model.name, productId: model.scope === 'any' ? '' : model.scope, price, upcoming, loading, error, now }),
    cost: costFact(price, shippingRecords),
    range: model.chart && !model.lead ? rangeFact(model.chart.days, model.chart.values) : null,
    finishes: finishFact(guide, model.metacardId, model.scope, names)
  };
}
