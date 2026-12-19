// tests/integration/migrations/019-widen-cost-precision.test.js
// Costo con 6 decimales y notas de proveedores (spec 18, T1). Parte de una
// base en la migración 018, con una compra guardada con la forma vieja.
const fs    = require('fs');
const os    = require('os');
const path  = require('path');
const mysql = require('mysql2/promise');
const db    = require('../../../src/config/db');
const { TEST_DB, resetDatabase } = require('../../helpers/database');
const { runMigrations }          = require('../../../src/utils/migrations');
const { createTestUser }         = require('../../helpers/users');
const { createTestProduct, paymentMethodId } = require('../../helpers/sales');

const MIGRATIONS_DIR = path.join(__dirname, '../../../migrations');

let oldDir;
let product;
let purchaseId;

const migrate = async (dir) => {
  const conn = await mysql.createConnection({ ...TEST_DB, multipleStatements: true });
  try {
    await runMigrations(conn, { dir });
  } finally {
    await conn.end();
  }
};

beforeAll(async () => {
  await resetDatabase({ migrate: false });
  oldDir = fs.mkdtempSync(path.join(os.tmpdir(), 'migrations-018-'));
  fs.readdirSync(MIGRATIONS_DIR).filter(f => f < '019').forEach(
    f => fs.copyFileSync(path.join(MIGRATIONS_DIR, f), path.join(oldDir, f))
  );
  await migrate(oldDir);

  const user = await createTestUser();
  product = await createTestProduct({ purchasePrice: 18.75 });
  const [purchase] = await db.query('INSERT INTO purchases SET ?', [{
    branch_id: 1, purchase_date: '2026-12-01', provider_id: 1, payment_method_id: await paymentMethodId('cash'),
    total: 190, created_by: user.userId,
  }]);
  purchaseId = purchase.insertId;
  await db.query('INSERT INTO purchase_items SET ?', [{
    purchase_id: purchaseId, product_id: product.productId, quantity: 20, unit_cost: 9.5, subtotal: 190,
    cost_before: 8, cost_after: 9.33,
  }]);

  await migrate(MIGRATIONS_DIR);
});

afterAll(() => fs.rmSync(oldDir, { recursive: true, force: true }));

describe('migration 019-widen-cost-precision', () => {
  it('keeps the existing costs', async () => {
    const [[row]]  = await db.query('SELECT purchase_price FROM products WHERE product_id = ?', [product.productId]);
    const [[item]] = await db.query(
      'SELECT unit_cost, cost_before, cost_after FROM purchase_items WHERE purchase_id = ?', [purchaseId]
    );

    expect(row.purchase_price).toBe(18.75);
    expect(item).toEqual({ unit_cost: 9.5, cost_before: 8, cost_after: 9.33 });
  });

  it('saves a cost with 6 decimals, and still defaults to 0', async () => {
    await db.query('UPDATE products SET purchase_price = 15.662222 WHERE product_id = ?', [product.productId]);
    const [created] = await db.query("INSERT INTO products (provider_id, name) VALUES (1, 'Sin costo')");
    const [rows] = await db.query(
      'SELECT purchase_price FROM products WHERE product_id IN (?, ?) ORDER BY product_id', [product.productId, created.insertId]
    );

    expect(rows.map(r => r.purchase_price)).toEqual([15.662222, 0]);
  });
});

describe('migration 020-add-supplier-notes on existing purchases', () => {
  it('keeps the total, and fills the subtotal and the calculated total with it', async () => {
    const [[purchase]] = await db.query(
      `SELECT total, subtotal, calculated_total, ieps_rate, iva_rate, discount_amount, discount_concept,
              credit_total, supplier_total, adjustment_amount, adjustment_type
         FROM purchases WHERE purchase_id = ?`,
      [purchaseId]
    );

    expect(purchase).toEqual({
      total: 190, subtotal: 190, calculated_total: 190, ieps_rate: null, iva_rate: null, discount_amount: 0,
      discount_concept: null, credit_total: 0, supplier_total: null, adjustment_amount: 0, adjustment_type: null,
    });
  });

  it('leaves the lines without gifts, discount or captured cost', async () => {
    const [[item]] = await db.query(
      'SELECT quantity, gift_quantity, captured_cost, subtotal, discount_amount FROM purchase_items WHERE purchase_id = ?',
      [purchaseId]
    );

    expect(item).toEqual({ quantity: 20, gift_quantity: 0, captured_cost: null, subtotal: 190, discount_amount: 0 });
  });
});
