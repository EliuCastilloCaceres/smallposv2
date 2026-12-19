// tests/integration/products/update-variants.test.js
// Variantes en PUT /api/products/:id: las nuevas quedan activas, las que no
// vienen se desactivan y una etiqueta ya usada se reutiliza.
const request = require('supertest');
const app     = require('../../../app');
const db      = require('../../../src/config/db');
const { loginAs }           = require('../../helpers/auth');
const { createTestProduct } = require('../../helpers/sales');

let token;
let productId;
let S;
let M;

const save = (variants) =>
  request(app)
    .put(`/api/products/${productId}`)
    .set('Authorization', `Bearer ${token}`)
    .send({ is_variable: true, variants });

const listActive = async () => {
  const res = await request(app)
    .get(`/api/products/${productId}/variants`)
    .set('Authorization', `Bearer ${token}`);
  expect(res.status).toBe(200);
  return res.body.data.map(v => v.label).sort();
};

const addVariant = async (label) => {
  const [result] = await db.query(
    'INSERT INTO product_variants (product_id, label) VALUES (?, ?)', [productId, label]
  );
  return { variant_id: result.insertId, label, sku: null };
};

beforeAll(async () => { token = await loginAs(); });

beforeEach(async () => {
  ({ productId } = await createTestProduct({ purchasePrice: 50, salePrice: 100 }));
  await db.query('UPDATE products SET is_variable = 1 WHERE product_id = ?', [productId]);
  S = await addVariant('S');
  M = await addVariant('M');
});

describe('PUT /api/products/:id with variants', () => {
  it('keeps a new variant active next to the existing ones', async () => {
    expect((await save([S, M, { label: 'L' }])).status).toBe(200);
    expect(await listActive()).toEqual(['L', 'M', 'S']);
  });

  it('deactivates the variants that were removed', async () => {
    expect((await save([S])).status).toBe(200);
    expect(await listActive()).toEqual(['S']);
  });

  it('deactivates the old ones when all are replaced', async () => {
    expect((await save([{ label: 'L' }, { label: 'XL' }])).status).toBe(200);
    expect(await listActive()).toEqual(['L', 'XL']);
  });

  it('reactivates the inactive variant with the same label, with the new SKU', async () => {
    await save([S]);

    expect((await save([S, { label: 'M', sku: `M-${productId}` }])).status).toBe(200);

    const [rows] = await db.query(
      "SELECT variant_id, sku, is_active FROM product_variants WHERE product_id = ? AND label = 'M'", [productId]
    );
    expect(rows).toEqual([{ variant_id: M.variant_id, sku: `M-${productId}`, is_active: 1 }]);
  });

  it('rejects the label of a variant that is already in the list', async () => {
    expect((await save([S, M, { label: 'M' }])).status).toBe(409);
    expect(await listActive()).toEqual(['M', 'S']);
  });
});
