// tests/unit/helpers/purchaseCalc.test.js
// Cálculo de una compra (spec 18, T2): líneas con regalos y descuento, total
// contra la nota y costo promedio ponderado.
const {
  round2, round6, computeLines, computeTotals, weightedCost, exchangedCost,
} = require('../../../src/helpers/purchaseCalc');

const line = (overrides = {}) => ({ productId: 1, quantity: 1, gift: 0, unitCost: 20, ...overrides });

// Costo nuevo de un producto con una sola línea
const costWith = (item, { stock = 0, currentCost = 0, discount = 0 } = {}) => {
  const [l] = computeLines([item], discount);
  return weightedCost({ stock, currentCost, quantity: l.received, value: l.value });
};

describe('rounding', () => {
  it('rounds halves up despite the floating point error', () => {
    expect([round2(1.005), round2(8.575), round2(1.0049), round6(1 / 3)]).toEqual([1.01, 8.58, 1, 0.333333]);
  });
});

describe('weightedCost', () => {
  it('case A: 8 pza at $15.12 and 1 bought at $20.00 give 15.662222', () => {
    expect(costWith(line(), { stock: 8, currentCost: 15.12 })).toBe(15.662222);
  });

  it('case B: 24 paid at $20.00 with 12 free and no stock give 13.333333', () => {
    expect(costWith(line({ quantity: 24, gift: 12 }))).toBe(13.333333);
  });

  it('takes the cost of the purchase with negative stock or without cost', () => {
    expect(costWith(line(), { stock: -3, currentCost: 15 })).toBe(20);
    expect(costWith(line(), { stock: 50, currentCost: 0 })).toBe(20);
  });
});

describe('computeLines', () => {
  it('spreads the discount by the amount of each line: $40 over 10 at $20 and 5 at $40', () => {
    const lines = computeLines([line({ quantity: 10 }), line({ productId: 2, quantity: 5, unitCost: 40 })], 40);

    expect(lines.map(l => l.discount)).toEqual([20, 20]);
    expect(lines.map(l => l.value / l.received)).toEqual([18, 36]);
  });

  it('gives no value to a gift of another variant of a paid product', () => {
    const [paid, gift] = computeLines([
      line({ variantId: 1, quantity: 24 }),
      line({ variantId: 2, quantity: 0, gift: 12, unitCost: 0 }),
    ]);

    expect(gift).toMatchObject({ value: 0, received: 12, subtotal: 0 });
    expect(round2((paid.value + gift.value) / (paid.received + gift.received))).toBe(13.33);
  });

  it('brings a gift of a product that is not paid at its own cost, out of the subtotal and the discount', () => {
    const [, gift] = computeLines([line({ quantity: 10 }), line({ productId: 2, quantity: 0, gift: 6, unitCost: 8 })], 10);

    expect(gift).toMatchObject({ value: 48, received: 6, amount: 0, subtotal: 0, discount: 0 });
    expect(weightedCost({ stock: 10, currentCost: 8, quantity: gift.received, value: gift.value })).toBe(8);
  });
});

describe('computeTotals', () => {
  const totals = (items, rest = {}) => computeTotals({ lines: computeLines(items, rest.discountAmount), ...rest });

  it('rounds only at the end: 3 lines of $25.056 add up to $75.17', () => {
    expect(totals([1, 2, 3].map(productId => line({ productId, unitCost: 25.056 }))).total).toBe(75.17);
  });

  it('case C: $1,000.37 against a note of $1,000.00 is a rounding adjustment of -0.37', () => {
    expect(totals([line({ unitCost: 1000.37 })], { supplierTotal: 1000 })).toEqual({
      subtotal: 1000.37, calculatedTotal: 1000.37, adjustmentAmount: -0.37, adjustmentType: 'rounding', total: 1000,
    });
  });

  it('case D: 10 at $20.00 with $40.00 credited leave $160.00', () => {
    expect(totals([line({ quantity: 10 })], { creditTotal: 40 })).toMatchObject({ subtotal: 200, total: 160 });
  });

  it.each([
    [21,    'rounding',   1],
    [19,    'rounding',   -1],
    [21.01, 'difference', 1.01],
    [20,    null,         0],
  ])('against a note of %s gives the adjustment %s', (supplierTotal, adjustmentType, adjustmentAmount) => {
    expect(totals([line()], { supplierTotal })).toMatchObject({ adjustmentType, adjustmentAmount, total: supplierTotal });
  });

  it('subtracts the discount and the credits', () => {
    expect(totals([line({ quantity: 10 })], { discountAmount: 15.5, creditTotal: 40 }).total).toBe(144.5);
  });
});

describe('exchangedCost', () => {
  it('averages the cost of the product that leaves: 4 at $15 and 2 worth $18 give $16', () => {
    expect(exchangedCost({ stock: 4, currentCost: 15, entries: [{ quantity: 2, cost: 18 }] })).toBe(16);
  });

  it('takes it whole without stock or without cost', () => {
    const entries = [{ quantity: 2, cost: 18 }];
    expect(exchangedCost({ stock: 0, currentCost: 15, entries })).toBe(18);
    expect(exchangedCost({ stock: 4, currentCost: 0, entries })).toBe(18);
  });

  it('keeps the cost when the product that leaves has none', () => {
    expect(exchangedCost({ stock: 4, currentCost: 15, entries: [{ quantity: 2, cost: 0 }] })).toBe(15);
    expect(exchangedCost({ stock: 4, currentCost: 0, entries: [{ quantity: 2, cost: 0 }] })).toBe(0);
  });
});
