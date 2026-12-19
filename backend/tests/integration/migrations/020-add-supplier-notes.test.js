// tests/integration/migrations/020-add-supplier-notes.test.js
// Tablas de devoluciones y de cambios con el proveedor (spec 18, T1). Las
// columnas nuevas sobre compras existentes se prueban en el test de la 019,
// que parte de una base sin migrar.
const db = require('../../../src/config/db');
const { createTestUser } = require('../../helpers/users');
const { createTestProduct, paymentMethodId } = require('../../helpers/sales');

let product;
let other;
let purchaseId;

beforeAll(async () => {
  const user = await createTestUser();
  product = await createTestProduct();
  other   = await createTestProduct();
  const [purchase] = await db.query('INSERT INTO purchases SET ?', [{
    branch_id: 1, purchase_date: '2026-12-01', provider_id: 1, payment_method_id: await paymentMethodId('cash'),
    total: 190, created_by: user.userId,
  }]);
  purchaseId = purchase.insertId;
});

describe('migration 020-add-supplier-notes', () => {
  it('creates purchase_returns, linked to a purchase and a product', async () => {
    const row = { purchase_id: purchaseId, product_id: product.productId, quantity: 1.5, credited_amount: 40.25 };
    await db.query('INSERT INTO purchase_returns SET ?', [row]);
    const [[saved]] = await db.query('SELECT purchase_id, product_id, variant_id, quantity, credited_amount FROM purchase_returns');

    expect(saved).toEqual({ ...row, variant_id: null });
    await expect(db.query('INSERT INTO purchase_returns SET ?', [{ ...row, purchase_id: 999999 }]))
      .rejects.toMatchObject({ code: 'ER_NO_REFERENCED_ROW_2' });
  });

  it('creates purchase_exchanges, with the product that leaves and the one that comes in', async () => {
    const row = { purchase_id: purchaseId, product_id: product.productId, received_product_id: other.productId, quantity: 2 };
    await db.query('INSERT INTO purchase_exchanges SET ?', [{ ...row, received_cost_before: 15, received_cost_after: 15.333333 }]);
    const [[saved]] = await db.query(
      'SELECT product_id, received_product_id, received_variant_id, received_cost_after FROM purchase_exchanges'
    );

    expect(saved).toEqual({
      product_id: product.productId, received_product_id: other.productId, received_variant_id: null,
      received_cost_after: 15.333333,
    });
    await expect(db.query('INSERT INTO purchase_exchanges SET ?', [{ ...row, received_product_id: 999999 }]))
      .rejects.toMatchObject({ code: 'ER_NO_REFERENCED_ROW_2' });
  });
});
