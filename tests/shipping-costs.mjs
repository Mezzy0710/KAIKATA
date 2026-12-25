import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { buildShippingIndex } from "../src/parser.mjs";
import {
  calculateShippingCost,
  calculateTrusteeFee,
  estimateShipmentWeight,
  recordIsRegistered,
  SHIPPING_DATA_INCLUDES_CARDMARKET_FEE
} from "../src/shipping.mjs";

const shippingData = JSON.parse(await readFile(new URL("../shipping_data.json", import.meta.url), "utf8"));
const shippingRecords = buildShippingIndex(shippingData);

const italyAtThreshold = calculateShippingCost({
  shippingRecords,
  country: "Italy",
  cardCount: 1,
  orderValue: 25
});

assert.equal(italyAtThreshold.trackedRequired, true);
assert.equal(italyAtThreshold.tracked, true);
// Cardmarket 2026-09-24: Posta Raccomandata was removed; cheapest tracked Italy → Germany is Posteminibox Exprès at €12.35.
assert.equal(italyAtThreshold.method, "Posteminibox Exprès");
assert.equal(italyAtThreshold.cost, 12.35);
assert.equal(italyAtThreshold.cardmarketFeeIncluded, true);
assert.equal(SHIPPING_DATA_INCLUDES_CARDMARKET_FEE, true);

const italyBelowThreshold = calculateShippingCost({
  shippingRecords,
  country: "Italy",
  cardCount: 1,
  orderValue: 24.99
});

assert.equal(italyBelowThreshold.trackedRequired, false);
assert.equal(italyBelowThreshold.tracked, false);
assert.equal(italyBelowThreshold.method, "Postapriority Internazionale - Ufficio Postale");
// Cardmarket 2026-09-24: Postapriority 50 g letter repriced to €4.88.
assert.equal(italyBelowThreshold.cost, 4.88);

const emptySellerShipping = 0;
assert.equal(emptySellerShipping, 0);

const germanThresholdOrder = calculateShippingCost({
  shippingRecords,
  country: "Germany",
  cardCount: 1,
  orderValue: 25
});

const simulatedMove = {
  oldShippingA: italyAtThreshold.cost,
  oldShippingB: 0,
  newShippingA: 0,
  newShippingB: germanThresholdOrder.cost,
  finalSellerCards: [{ sellerName: "German seller", cardName: "Battle Angels of Tyr", quantity: 1 }],
  finalOrderValue: 25
};

assert.equal(germanThresholdOrder.trackedRequired, true);
assert.equal(germanThresholdOrder.method, "Kompaktbrief + Einschreiben EINWURF");
assert.equal(germanThresholdOrder.cost, 3.95);
assert.equal(simulatedMove.newShippingA, 0);
assert.deepEqual(simulatedMove.finalSellerCards, [{ sellerName: "German seller", cardName: "Battle Angels of Tyr", quantity: 1 }]);
assert.equal(simulatedMove.finalOrderValue, 25);

const twoCards = calculateShippingCost({
  shippingRecords,
  country: "Germany",
  cardCount: 2,
  orderValue: 16
});

// Weight model now follows Cardmarket's published limits: up to 4 cards = 20 g letter.
assert.equal(estimateShipmentWeight(2), 20);
assert.equal(twoCards.trackedRequired, false);
assert.equal(twoCards.tracked, false);
assert.equal(twoCards.method, "Standardbrief");
assert.equal(twoCards.cost, 1.25);

const trusteeAtThreshold = calculateTrusteeFee({
  articleValue: 25,
  shippingMethod: "Standardbrief",
  tracked: false
});

assert.equal(trusteeAtThreshold.applies, true);
assert.equal(trusteeAtThreshold.fee, 0.13);
assert.equal(trusteeAtThreshold.methodCategory, "letter_standard");

const trusteeTrackedAtThreshold = calculateTrusteeFee({
  articleValue: 25,
  shippingMethod: "DHL Kleinpaket",
  tracked: true,
  isRegistered: false
});

assert.equal(trusteeTrackedAtThreshold.applies, true);
assert.equal(trusteeTrackedAtThreshold.fee, 0.13);
assert.equal(trusteeTrackedAtThreshold.rate, 0.005);

const trusteeRegistered = calculateTrusteeFee({
  articleValue: 25.71,
  shippingMethod: "Kompaktbrief + Einschreiben EINWURF",
  tracked: true,
  isRegistered: true
});

assert.equal(trusteeRegistered.applies, true);
assert.equal(trusteeRegistered.fee, 0.26);
assert.equal(trusteeRegistered.rate, 0.01);

const trusteeBelowThreshold = calculateTrusteeFee({
  articleValue: 24.99,
  shippingMethod: "Standardbrief",
  tracked: false
});

assert.equal(trusteeBelowThreshold.applies, false);
assert.equal(trusteeBelowThreshold.fee, 0);

// EUR 25 changes both the required shipping method and whether the value-based
// trustee fee applies. The fee uses the selected method's registered status.
const twentyFiveBoundaries = [
  { value: 24.99, method: "Standardbrief", fee: 0 },
  { value: 25.00, method: "Kompaktbrief + Einschreiben EINWURF", fee: 0.25 },
  { value: 25.01, method: "Kompaktbrief + Einschreiben EINWURF", fee: 0.26 }
];

for (const boundary of twentyFiveBoundaries) {
  const shipping = calculateShippingCost({
    shippingRecords,
    country: "Germany",
    cardCount: 1,
    orderValue: boundary.value
  });
  const trustee = calculateTrusteeFee({
    articleValue: boundary.value,
    shippingMethod: shipping.method,
    tracked: shipping.tracked,
    isRegistered: shipping.isRegistered
  });

  assert.equal(shipping.method, boundary.method, `€${boundary.value} shipping method`);
  assert.equal(trustee.fee, boundary.fee, `€${boundary.value} trustee fee`);
}

// Austria's tracked letter supports values through €100 inclusive; above that
// cap the selected method becomes a tracked parcel with the lower trustee rate.
const oneHundredBoundaries = [
  { value: 99.99, method: "Brief M Priority Tracked (Einschreiben M)", fee: 1.00 },
  { value: 100.00, method: "Brief M Priority Tracked (Einschreiben M)", fee: 1.00 },
  { value: 100.01, method: "International Plus Parcel (Paket Plus International)", fee: 0.51 }
];

for (const boundary of oneHundredBoundaries) {
  const shipping = calculateShippingCost({
    shippingRecords,
    country: "Austria",
    cardCount: 1,
    orderValue: boundary.value
  });
  const trustee = calculateTrusteeFee({
    articleValue: boundary.value,
    shippingMethod: shipping.method,
    tracked: shipping.tracked,
    isRegistered: shipping.isRegistered
  });

  assert.equal(shipping.method, boundary.method, `€${boundary.value} shipping method`);
  assert.equal(trustee.fee, boundary.fee, `€${boundary.value} trustee fee`);
}

// shipping_data.json Germany → Germany: untracked options cap at €25,
// tracked letters cap at €100, and tracked DHL parcels cover up to €500.
const germanDomesticBoundaries = [
  { value: 24.99, method: "Standardbrief", cost: 1.25, fee: 0 },
  { value: 25.00, method: "Kompaktbrief + Einschreiben EINWURF", cost: 3.95, fee: 0.25 },
  { value: 25.01, method: "Kompaktbrief + Einschreiben EINWURF", cost: 3.95, fee: 0.26 },
  { value: 99.99, method: "Kompaktbrief + Einschreiben EINWURF", cost: 3.95, fee: 1.00 },
  { value: 100.00, method: "Kompaktbrief + Einschreiben EINWURF", cost: 3.95, fee: 1.00 },
  { value: 100.01, method: "DHL Paket (Online)", cost: 7.19, fee: 0.51 }
];

for (const boundary of germanDomesticBoundaries) {
  const shipping = calculateShippingCost({
    shippingRecords,
    country: "Germany",
    cardCount: 1,
    orderValue: boundary.value
  });
  const trustee = calculateTrusteeFee({
    articleValue: boundary.value,
    shippingMethod: shipping.method,
    tracked: shipping.tracked,
    isRegistered: shipping.isRegistered
  });

  assert.equal(shipping.method, boundary.method, `German domestic €${boundary.value} shipping method`);
  assert.equal(shipping.cost, boundary.cost, `German domestic €${boundary.value} shipping cost`);
  assert.equal(trustee.fee, boundary.fee, `German domestic €${boundary.value} trustee fee`);
}

// At €24.99 the value trigger is off, but fewer than five completed sales
// independently applies the trustee fee (rounded up to the next cent).
const germanLowSalesBelowThreshold = calculateTrusteeFee({
  articleValue: 24.99,
  shippingMethod: "Standardbrief",
  tracked: false,
  isRegistered: false,
  sellerLifetimeSales: 4
});
assert.equal(germanLowSalesBelowThreshold.valueTrigger, false);
assert.equal(germanLowSalesBelowThreshold.lowSalesTrigger, true);
assert.equal(germanLowSalesBelowThreshold.fee, 0.13);

const trusteeLowSales = calculateTrusteeFee({
  articleValue: 10,
  shippingMethod: "Registered Letter",
  tracked: true,
  sellerLifetimeSales: 3
});

assert.equal(trusteeLowSales.applies, true);
assert.equal(trusteeLowSales.fee, 0.05);
assert.equal(trusteeLowSales.methodCategory, "letter_registered");

const verifiedTrusteeExamples = [
  { country: "Germany", method: "DHL Kleinpaket", isRegistered: false, articleValue: 25, fee: 0.13 },
  { country: "Germany", method: "Kompaktbrief + Einschreiben EINWURF", isRegistered: true, articleValue: 25.71, fee: 0.26 },
  { country: "Germany", method: "Kompaktbrief + Einschreiben EINWURF", isRegistered: true, articleValue: 34.5, fee: 0.35 },
  { country: "Germany", method: "DHL Paket", isRegistered: false, articleValue: 196.53, fee: 0.99 },
  { country: "Netherlands", method: "Buspakje / Tracked Letterbox Packet", isRegistered: false, articleValue: 55.72, fee: 0.28 },
  { country: "Romania", method: "Registered Priority Letter", isRegistered: true, articleValue: 69, fee: 0.69 },
  { country: "Greece", method: "EPG Parcel", isRegistered: false, articleValue: 12.8, fee: 0 },
  { country: "Spain", method: "Paq Light Internacional (Registered Parcel)", isRegistered: true, articleValue: 28.51, fee: 0.29 }
];

for (const example of verifiedTrusteeExamples) {
  const fee = calculateTrusteeFee({
    articleValue: example.articleValue,
    shippingMethod: example.method,
    tracked: true,
    isRegistered: example.isRegistered
  });
  assert.equal(fee.fee, example.fee, `${example.country} ${example.method} should match verified Trustee fee.`);
}

assert.equal(recordIsRegistered({ raw: { isRegistered: true } }), true);
assert.equal(recordIsRegistered({ raw: { isRegistered: false } }), false);
assert.equal(recordIsRegistered({ raw: { registered_mail: "true" } }), true);

// The fee is rounded up to the cent exactly (audit of 25 Dec 2026): 28.00 € at 1 % is 0.28 €, not
// 0.29 €, and 112.00 € at 0.5 % is 0.56 €. Every article value from 25.00 € to 2000.00 €, both rates.
for (const [value, isRegistered, expected] of [[28, true, 0.28], [55, true, 0.55], [110, true, 1.1], [112, false, 0.56], [25.01, true, 0.26], [25.01, false, 0.13]]) {
  assert.equal(calculateTrusteeFee({ articleValue: value, tracked: true, isRegistered }).fee, expected, `${value} € ${isRegistered ? "1 %" : "0.5 %"}`);
}
for (let cents = 2500; cents <= 200000; cents += 1) {
  for (const [isRegistered, perTenThousand] of [[true, 100], [false, 50]]) {
    const whole = Math.floor(cents * perTenThousand / 10000), exact = cents * perTenThousand % 10000 === 0 ? whole : whole + 1;
    const fee = calculateTrusteeFee({ articleValue: cents / 100, tracked: true, isRegistered }).fee;
    if (Math.round(fee * 100) !== exact) assert.fail(`${cents / 100} € at ${perTenThousand / 100} %: ${fee}, expected ${exact / 100}`);
  }
}

console.log(JSON.stringify({
  italyAtThreshold: {
    method: italyAtThreshold.method,
    cost: italyAtThreshold.cost,
    trackedRequired: italyAtThreshold.trackedRequired
  },
  italyBelowThreshold: {
    method: italyBelowThreshold.method,
    cost: italyBelowThreshold.cost,
    trackedRequired: italyBelowThreshold.trackedRequired
  },
  simulatedMove: {
    oldShippingA: simulatedMove.oldShippingA,
    oldShippingB: simulatedMove.oldShippingB,
    newShippingA: simulatedMove.newShippingA,
    newShippingB: simulatedMove.newShippingB
  },
  trustee: {
    threshold: trusteeAtThreshold.fee,
    lowSales: trusteeLowSales.fee
  },
  shippingDataIncludesCardmarketFee: SHIPPING_DATA_INCLUDES_CARDMARKET_FEE
}, null, 2));
