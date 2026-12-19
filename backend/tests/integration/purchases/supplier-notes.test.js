// tests/integration/purchases/supplier-notes.test.js
// Notas de venta de proveedores (spec 18, T3): regalos, impuestos sumados,
// descuento, total según la nota, devoluciones, cambios y su cancelación.
const request = require('supertest');
const app     = require('../../../app');
const db      = require('../../../src/config/db');
const { loginAs }        = require('../../helpers/auth');
const { createTestUser } = require('../../helpers/users');
const { openTestRegister, createTestProduct, paymentMethodId } = require('../../helpers/sales');
const { PNG_BYTES }      = require('../../helpers/expenses');
const { todayInMexico }  = require('../../../src/utils/timezone');

let token;
let sessionId;
const ids = {};

const post = (body) => request(app).post('/api/purchases').set('Authorization', `Bearer ${token}`)
  .send({ provider_id: ids.pepsi, payment_method_id: ids.transfer, ...body });

const register = async (body) => {
  const res = await post(body);
  if (res.status !== 201) throw new Error(`register: ${res.status} ${res.body.message}`);
  return res.body.data;
};

const cancel = (purchase) => request(app).post(`/api/purchases/${purchase.purchase_id}/cancel`)
  .set('Authorization', `Bearer ${token}`).send({ reason: 'Se capturó mal' });

const costOf = async ({ productId }) => {
  const [[row]] = await db.query('SELECT purchase_price FROM products WHERE product_id = ?', [productId]);
  return row.purchase_price;
};

const stockOf = async ({ productId }, variantId = null) => {
  const [[row]] = await db.query(
    'SELECT quantity FROM inventory_stock WHERE branch_id = 1 AND product_id = ? AND variant_id <=> ?',
    [productId, variantId]
  );
  return row ? row.quantity : 0;
};

const movementsOf = async (purchase) => {
  const [rows] = await db.query(
    `SELECT product_id, operation_type, quantity FROM inventory_movements
      WHERE reference_type = 'purchase' AND reference_id = ? ORDER BY movement_id`,
    [purchase.purchase_id]
  );
  return rows.map(r => [r.product_id, r.operation_type, r.quantity]);
};

const countPurchases = async () => (await db.query('SELECT COUNT(*) AS n FROM purchases'))[0][0].n;

const paid = ({ productId }, quantity, unitCost, extra = {}) =>
  ({ product_id: productId, quantity, unit_cost: unitCost, ...extra });

beforeAll(async () => {
  const supervisor = await createTestUser({ role: 'supervisor' });
  ({ sessionId } = await openTestRegister({ userId: supervisor.userId, openAmount: 5000 }));
  token = await loginAs(supervisor);
  ids.cash     = await paymentMethodId('cash');
  ids.transfer = await paymentMethodId('transfer');
  const [pepsi] = await db.query("INSERT INTO providers (name, is_active) VALUES ('Pepsi', 1)");
  ids.pepsi = pepsi.insertId;
});

describe('acceptance cases', () => {
  it('A: 8 pza at $15.12 and 1 bought at $20.00 leave the cost at 15.662222', async () => {
    const lemonade = await createTestProduct({ purchasePrice: 15.12, stock: 8 });

    const purchase = await register({ items: [paid(lemonade, 1, 20)] });

    expect(await costOf(lemonade)).toBe(15.662222);
    expect(purchase.items[0]).toMatchObject({ cost_before: 15.12, cost_after: 15.662222 });
  });

  it('B: 24 at $20.00 with 12 free and no stock leave the cost at 13.333333', async () => {
    const soda = await createTestProduct({ purchasePrice: 0, stock: 0 });

    const purchase = await register({ items: [paid(soda, 24, 20, { gift_quantity: 12 })] });

    expect(purchase).toMatchObject({ total: 480, subtotal: 480 });
    expect(purchase.items[0]).toMatchObject({ quantity: 24, gift_quantity: 12, subtotal: 480 });
    expect(await costOf(soda)).toBe(13.333333);
    expect(await stockOf(soda)).toBe(36);
  });

  it('C: $1,000.37 against a note of $1,000.00 is adjusted without touching the cost', async () => {
    const noted   = await createTestProduct({ purchasePrice: 0, stock: 0 });
    const without = await createTestProduct({ purchasePrice: 0, stock: 0 });

    const purchase = await register({ items: [paid(noted, 1, 1000.37)], supplier_total: 1000 });
    await register({ items: [paid(without, 1, 1000.37)] });

    expect(purchase).toMatchObject({
      calculated_total: 1000.37, supplier_total: 1000, adjustment_amount: -0.37, adjustment_type: 'rounding', total: 1000,
    });
    expect(await costOf(noted)).toBe(1000.37);
    expect(await costOf(without)).toBe(1000.37);
  });

  it('D: 10 at $20.00 returning 2 for $40.00 leave $160.00 to pay, and the cost uses only the 10', async () => {
    const coke = await createTestProduct({ purchasePrice: 15, stock: 10 });

    const purchase = await register({
      items: [paid(coke, 10, 20)],
      returns: [{ product_id: coke.productId, quantity: 2, credited_amount: 40 }],
      payment_method_id: ids.cash, paid_from_register: true, cash_register_id: 1,
    });

    expect(purchase).toMatchObject({ subtotal: 200, credit_total: 40, total: 160 });
    expect(purchase.returns).toEqual([expect.objectContaining({ quantity: 2, credited_amount: 40 })]);
    expect(await costOf(coke)).toBe(17.5); // (10 × 15 + 10 × 20) / 20
    expect(await stockOf(coke)).toBe(18);
    expect(await movementsOf(purchase)).toEqual([
      [coke.productId, 'purchase', 10],
      [coke.productId, 'purchase_return', -2],
    ]);
    const [[movement]] = await db.query(
      'SELECT session_id, amount FROM cash_movements WHERE cash_movement_id = ?', [purchase.cash_movement.cash_movement_id]
    );
    expect(movement).toEqual({ session_id: sessionId, amount: 160 });
  });
});

describe('taxes added to the cost', () => {
  it('saves the rates, the captured cost and the final cost with its decimals', async () => {
    const product = await createTestProduct({ purchasePrice: 0, stock: 0 });

    const purchase = await register({
      items: [paid(product, 10, 25.056, { captured_cost: 20 })], ieps_rate: 8, iva_rate: 16,
    });

    expect(purchase).toMatchObject({ ieps_rate: 8, iva_rate: 16, total: 250.56 });
    expect(purchase.items[0]).toMatchObject({ captured_cost: 20, unit_cost: 25.056 });
    expect(await costOf(product)).toBe(25.056);
  });

  it.each([
    [{ ieps_rate: 0 },        'El porcentaje de IEPS debe ser mayor a 0 y hasta 100'],
    [{ iva_rate: 100.5 },     'El porcentaje de IVA debe ser mayor a 0 y hasta 100'],
    [{ iva_rate: 16.001234 }, 'El porcentaje de IVA admite hasta 4 decimales'],
  ])('checks %o', async (rates, message) => {
    const product = await createTestProduct();

    const res = await post({ items: [paid(product, 1, 10)], ...rates });

    expect(res.status).toBe(400);
    expect(res.body.message).toBe(message);
  });
});

describe('gifts', () => {
  it('shares the cost when the gift is another variant of a paid product', async () => {
    const shirt = await createTestProduct({ purchasePrice: 0, stock: 0, variants: ['CH', 'M'] });
    const [ch, m] = shirt.variantIds;

    await register({ items: [
      paid(shirt, 24, 20, { variant_id: ch }),
      { product_id: shirt.productId, variant_id: m, quantity: 0, gift_quantity: 12 },
    ] });

    expect(await costOf(shirt)).toBe(13.333333);
    expect([await stockOf(shirt, ch), await stockOf(shirt, m)]).toEqual([24, 12]);
  });

  it('brings a product that is not paid at its current cost, ignoring the one that is sent', async () => {
    const soda = await createTestProduct({ purchasePrice: 0, stock: 0 });
    const gift = await createTestProduct({ purchasePrice: 8, stock: 10 });

    const purchase = await register({ items: [
      paid(soda, 10, 20),
      { product_id: gift.productId, quantity: 0, gift_quantity: 6, unit_cost: 99 },
    ] });

    expect(purchase.total).toBe(200);
    expect(purchase.items[1]).toMatchObject({ quantity: 0, gift_quantity: 6, unit_cost: 8, subtotal: 0 });
    expect([await costOf(soda), await costOf(gift), await stockOf(gift)]).toEqual([20, 8, 16]);
  });

  it('asks for a cost when the gift has none', async () => {
    const soda = await createTestProduct();
    const gift = await createTestProduct({ purchasePrice: 0, stock: 3 });
    const items = (extra) => [paid(soda, 1, 20), { product_id: gift.productId, quantity: 0, gift_quantity: 2, ...extra }];

    const without = await post({ items: items({}) });
    await register({ items: items({ unit_cost: 7.5 }) });

    expect(without.status).toBe(400);
    expect(without.body.message).toMatch(/^Línea 2: «.*» no tiene costo, captura uno para su regalo$/);
    expect(await costOf(gift)).toBe(7.5);
  });

  it('rejects a purchase with only gifts', async () => {
    const gift = await createTestProduct();

    const res = await post({ items: [{ product_id: gift.productId, quantity: 0, gift_quantity: 2 }] });

    expect(res.status).toBe(400);
    expect(res.body.message).toBe('La compra debe tener al menos un producto pagado');
  });
});

describe('discount', () => {
  it('lowers the total and the cost of each product by its amount', async () => {
    const a = await createTestProduct({ stock: 0 });
    const b = await createTestProduct({ stock: 0 });

    const purchase = await register({
      items: [paid(a, 10, 20), paid(b, 5, 40)], discount_amount: 40, discount_concept: ' Pronto pago ',
    });

    expect(purchase).toMatchObject({ subtotal: 400, discount_amount: 40, discount_concept: 'Pronto pago', total: 360 });
    expect(purchase.items.map(i => i.discount_amount)).toEqual([20, 20]);
    expect([await costOf(a), await costOf(b)]).toEqual([18, 36]);
  });

  it.each([
    ['without concept',      { discount_amount: 5 }, 'Escribe el concepto del descuento'],
    ['equal to the subtotal', { discount_amount: 20, discount_concept: 'x' }, 'El descuento debe ser menor al subtotal de la compra'],
    ['negative',             { discount_amount: -5, discount_concept: 'x' }, 'El descuento debe ser mayor a 0'],
    ['with a long concept',  { discount_amount: 5, discount_concept: 'x'.repeat(101) }, 'El concepto del descuento no puede superar los 100 caracteres'],
  ])('rejects a discount %s', async (_, discount, message) => {
    const product = await createTestProduct();

    const res = await post({ items: [paid(product, 1, 20)], ...discount });

    expect(res.status).toBe(400);
    expect(res.body.message).toBe(message);
  });
});

describe('total of the note', () => {
  it('asks to confirm a difference over $1.00, and then pays the total of the note', async () => {
    const product = await createTestProduct({ stock: 0 });
    const body = { items: [paid(product, 10, 20)], supplier_total: 190 };

    const without  = await post(body);
    const purchase = await register({ ...body, confirm_difference: true });

    expect(without.status).toBe(400);
    expect(without.body.message).toBe('La diferencia contra la nota es de $10.00. Revisa la captura y confírmala para guardar.');
    expect(purchase).toMatchObject({ calculated_total: 200, adjustment_amount: -10, adjustment_type: 'difference', total: 190 });
    expect(await costOf(product)).toBe(20);
  });
});

describe('returns', () => {
  it('does not change the cost of a returned product that is not in the purchase', async () => {
    const bought   = await createTestProduct({ stock: 0 });
    const returned = await createTestProduct({ purchasePrice: 12, stock: 5 });

    await register({
      items: [paid(bought, 10, 20)], returns: [{ product_id: returned.productId, quantity: 2, credited_amount: 30 }],
    });

    expect([await costOf(bought), await costOf(returned), await stockOf(returned)]).toEqual([20, 12, 3]);
  });

  it('saves nothing and responds 409 without enough stock', async () => {
    const bought   = await createTestProduct({ purchasePrice: 10, stock: 5 });
    const returned = await createTestProduct({ stock: 1 });
    const before   = await countPurchases();

    const res = await post({
      items: [paid(bought, 10, 20)], returns: [{ product_id: returned.productId, quantity: 2, credited_amount: 30 }],
    });

    expect(res.status).toBe(409);
    expect(res.body.message).toMatch(/^No hay stock suficiente de «.*» para devolverlo al proveedor\.$/);
    expect([await costOf(bought), await stockOf(bought), await countPurchases()]).toEqual([10, 5, before]);
  });

  it('rejects credits that leave nothing to pay, a repeated product and a missing amount', async () => {
    const product = await createTestProduct();
    const back = (amount) => ({ product_id: product.productId, quantity: 1, credited_amount: amount });
    const items = [paid(product, 1, 20)];

    const all      = await post({ items, returns: [back(20)] });
    const repeated = await post({ items, returns: [back(1), back(2)] });
    const missing  = await post({ items, returns: [back('')] });

    expect(all.body.message).toBe('El total de la compra debe ser mayor a 0: revisa el descuento y las devoluciones');
    expect(repeated.body.message).toBe('Devolución 2: el producto ya está en otra devolución');
    expect(missing.body.message).toBe('Devolución 1: el monto acreditado debe ser mayor a 0');
    expect([all.status, repeated.status, missing.status]).toEqual([400, 400, 400]);
  });
});

describe('exchanges', () => {
  it('leaves the stock, the cost and the total the same for the same product', async () => {
    const bought = await createTestProduct({ stock: 0 });
    const coke   = await createTestProduct({ purchasePrice: 18, stock: 5 });

    const purchase = await register({
      items: [paid(bought, 1, 20)], exchanges: [{ product_id: coke.productId, quantity: 2 }],
    });

    expect(purchase.total).toBe(20);
    expect(purchase.exchanges).toEqual([expect.objectContaining({
      product_id: coke.productId, received_product_id: coke.productId, quantity: 2, received_cost_before: null,
    })]);
    expect([await costOf(coke), await stockOf(coke)]).toEqual([18, 5]);
    expect((await movementsOf(purchase)).slice(1)).toEqual([
      [coke.productId, 'supplier_exchange_out', -2],
      [coke.productId, 'supplier_exchange_in', 2],
    ]);
  });

  it('gives another product the cost of the one that leaves: 4 at $15 and 2 worth $18 give $16', async () => {
    const bought = await createTestProduct({ stock: 0 });
    const coke   = await createTestProduct({ purchasePrice: 18, stock: 10 });
    const fanta  = await createTestProduct({ purchasePrice: 15, stock: 4 });

    const purchase = await register({
      items: [paid(bought, 1, 20)],
      exchanges: [{ product_id: coke.productId, received_product_id: fanta.productId, quantity: 2 }],
    });

    expect(purchase.total).toBe(20);
    expect(purchase.exchanges[0]).toMatchObject({ received_cost_before: 15, received_cost_after: 16 });
    expect([await costOf(coke), await costOf(fanta)]).toEqual([18, 16]);
    expect([await stockOf(coke), await stockOf(fanta)]).toEqual([8, 6]);
  });

  it('uses the costs and the stock that the lines leave', async () => {
    const coke  = await createTestProduct({ purchasePrice: 10, stock: 10 });
    const fanta = await createTestProduct({ purchasePrice: 10, stock: 5 });

    // Coca: (10 × 10 + 10 × 20) / 20 = 15. Fanta: (5 × 10 + 5 × 20) / 10 = 15,
    // y con el cambio (10 × 15 + 2 × 15) / 12 = 15
    const purchase = await register({
      items: [paid(coke, 10, 20), paid(fanta, 5, 20)],
      exchanges: [{ product_id: coke.productId, received_product_id: fanta.productId, quantity: 2 }],
    });

    expect(purchase.items[1]).toMatchObject({ cost_before: 10, cost_after: 15 });
    expect(await costOf(fanta)).toBe(15);
  });

  it('moves the stock from one variant to another without changing the cost', async () => {
    const bought = await createTestProduct({ stock: 0 });
    const shirt  = await createTestProduct({ purchasePrice: 50, stock: 5, variants: ['CH', 'M'] });
    const [ch, m] = shirt.variantIds;

    await register({ items: [paid(bought, 1, 20)], exchanges: [{
      product_id: shirt.productId, variant_id: ch, received_product_id: shirt.productId, received_variant_id: m, quantity: 2,
    }] });

    expect([await stockOf(shirt, ch), await stockOf(shirt, m), await costOf(shirt)]).toEqual([3, 7, 50]);
  });

  it('rejects a chain, a repeated pair and a product without enough stock', async () => {
    const [a, b, c] = [await createTestProduct(), await createTestProduct(), await createTestProduct({ stock: 1 })];
    const items = [paid(a, 1, 20)];
    const swap = (out, received, quantity = 1) =>
      ({ product_id: out.productId, received_product_id: received.productId, quantity });

    const chain    = await post({ items, exchanges: [swap(a, b), swap(b, c)] });
    const repeated = await post({ items, exchanges: [swap(a, b), swap(a, b, 2)] });
    const shortage = await post({ items, exchanges: [swap(c, b, 2)] });

    expect(chain.body.message).toBe('Cambio 2: el producto que sale ya entra en otro cambio de la compra');
    expect(repeated.body.message).toBe('Cambio 2: ya está en otro cambio de la compra');
    expect(shortage.body.message).toMatch(/^No hay stock suficiente de «.*» para cambiarlo\.$/);
    expect([chain.status, repeated.status, shortage.status]).toEqual([400, 400, 409]);
    expect(await stockOf(b)).toBe(10);
  });
});

describe('cancel a supplier note', () => {
  it('reverts the lines with their gifts, the returns and the exchanges, and refunds the total', async () => {
    const soda     = await createTestProduct({ purchasePrice: 10, stock: 10 });
    const returned = await createTestProduct({ stock: 5 });
    const coke     = await createTestProduct({ purchasePrice: 18, stock: 10 });
    const fanta    = await createTestProduct({ purchasePrice: 15, stock: 4 });
    const purchase = await register({
      items:     [paid(soda, 10, 20, { gift_quantity: 2 })],
      returns:   [{ product_id: returned.productId, quantity: 3, credited_amount: 30 }],
      exchanges: [
        { product_id: coke.productId, quantity: 1 },
        { product_id: coke.productId, received_product_id: fanta.productId, quantity: 2 },
      ],
      payment_method_id: ids.cash, paid_from_register: true, cash_register_id: 1,
    });
    const costs = [await costOf(soda), await costOf(fanta)];
    const before = (await movementsOf(purchase)).length;

    const res = await cancel(purchase);

    expect(res.status).toBe(200);
    expect(res.body.data.refund).toBe('registered');
    expect(await Promise.all([soda, returned, coke, fanta].map(p => stockOf(p)))).toEqual([10, 5, 10, 4]);
    expect([await costOf(soda), await costOf(fanta)]).toEqual(costs);
    expect((await movementsOf(purchase)).slice(before)).toEqual([
      [returned.productId, 'purchase_return_cancelled', 3],
      [coke.productId,     'supplier_exchange_in', 2],
      [fanta.productId,    'supplier_exchange_out', -2],
      [soda.productId,     'purchase_cancelled', -12],
    ]);
    const [[refund]] = await db.query(
      "SELECT amount FROM cash_movements WHERE movement_type = 'purchase_refund' ORDER BY cash_movement_id DESC LIMIT 1"
    );
    expect(refund.amount).toBe(170);
  });

  it('cancels nothing when what came in an exchange was already sold', async () => {
    const soda  = await createTestProduct({ stock: 0 });
    const coke  = await createTestProduct({ stock: 10 });
    const fanta = await createTestProduct({ stock: 0 });
    const purchase = await register({
      items: [paid(soda, 1, 20)],
      exchanges: [{ product_id: coke.productId, received_product_id: fanta.productId, quantity: 2 }],
    });
    await db.query('UPDATE inventory_stock SET quantity = 1 WHERE product_id = ?', [fanta.productId]);

    const res = await cancel(purchase);

    expect(res.status).toBe(409);
    expect(res.body.message).toMatch(/para revertir la compra\.$/);
    expect([await stockOf(coke), await stockOf(soda)]).toEqual([8, 1]);
  });
});

describe('multipart and the report', () => {
  it('accepts the sections as JSON text with a receipt', async () => {
    const bought = await createTestProduct({ stock: 0 });
    const coke   = await createTestProduct();

    const res = await request(app).post('/api/purchases').set('Authorization', `Bearer ${token}`)
      .field('provider_id', String(ids.pepsi)).field('payment_method_id', String(ids.transfer))
      .field('items', JSON.stringify([paid(bought, 10, 20)]))
      .field('returns', JSON.stringify([{ product_id: coke.productId, quantity: 1, credited_amount: 15 }]))
      .field('exchanges', JSON.stringify([{ product_id: coke.productId, quantity: 1 }]))
      .field('supplier_total', '150').field('confirm_difference', 'true')
      .attach('receipt', PNG_BYTES, 'nota.png');

    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ has_receipt: true, total: 150, credit_total: 15, adjustment_amount: -35 });
  });

  it('adds up by product what was paid over the received pieces, and tells what is out of the lines', async () => {
    const product = await createTestProduct({ stock: 0 });
    const filters = { start_date: todayInMexico(), end_date: todayInMexico(), group_by: 'product', limit: 100 };
    const report = async () => (await request(app).get('/api/reports/purchases').query(filters)
      .set('Authorization', `Bearer ${token}`)).body;
    const before = await report();

    await register({
      items: [paid(product, 24, 20, { gift_quantity: 12 })],
      discount_amount: 48, discount_concept: 'Promoción',
      returns: [{ product_id: product.productId, quantity: 1, credited_amount: 20 }], supplier_total: 412.5,
    });

    const after = await report();
    expect(after.data.find(r => r.groupId === product.productId)).toMatchObject({
      quantity: 36, total: 432, averageCost: 12,
    });
    expect(after.outsideLines - before.outsideLines).toBeCloseTo(-19.5, 2); // −20 + 0.50
    expect(after.summary.total - before.summary.total).toBeCloseTo(412.5, 2);
  });
});

describe('sales', () => {
  it('freeze the cost to the cent', async () => {
    const product = await createTestProduct({ purchasePrice: 15.662222 });

    const res = await request(app).post('/api/orders').set('Authorization', `Bearer ${token}`).send({
      cashRegisterId: 1, customerId: 1, subtotal: 25, discount: 0, total: 25,
      payments: [{ payment_method_id: ids.cash, amount: 25, cash_received: 25, cash_change: 0 }],
      items:    [{ product_id: product.productId, variant_id: null, quantity: 1, unit_price: 25, discount: 0, subtotal: 25 }],
    });

    expect(res.status).toBe(201);
    const [[detail]] = await db.query('SELECT purchase_price FROM order_details WHERE product_id = ?', [product.productId]);
    expect(detail.purchase_price).toBe(15.66);
  });
});
