// src/services/purchaseService.js
// Módulo de compras (specs/14-modulo-de-compras.md) y notas de venta de
// proveedores (specs/18-notas-de-proveedor.md).
//
// - Una compra guarda proveedor, fecha, sucursal, método de pago (activos,
//   sin Crédito), folio, notas y comprobante opcionales, su total y quién la
//   registró. Cada línea lleva producto, variante (obligatoria en un producto
//   variable), piezas pagadas y de regalo, costo unitario y subtotal.
// - Puede llevar descuento, devoluciones al proveedor y cambios. Su total es
//   el de la nota o, si no se capturó, el calculado: líneas − descuento −
//   devoluciones. Las cuentas están en helpers/purchaseCalc.js.
// - Al registrarla, en la misma transacción: cada línea entra al inventario
//   de la sucursal ('purchase', ligada a la compra) y el costo de cada
//   producto se recalcula con el promedio ponderado global. Después se
//   aplican los cambios (sale y entra) y al final las devoluciones (salen).
// - "Pagado desde caja": solo con Efectivo, de hoy y de una caja con sesión
//   abierta de la sucursal. Se crea su salida en cash_movements, de tipo
//   'purchase', por el total.
// - El comprobante se puede agregar o reemplazar después de registrar la
//   compra, mientras esté activa (specs/15-comprobante-despues-de-guardar.md);
//   se guarda quién lo subió y cuándo.
// - No se edita: se cancela con motivo. Cancelar revierte el inventario de
//   líneas, cambios y devoluciones, todo o nada, y no toca el costo. Si se pagó desde
//   caja y su sesión sigue abierta, registra el reingreso ('purchase_refund').
// - Alcance por sucursal: un usuario con sucursal solo ve y registra las de
//   la suya (lo resuelve el controller); el admin central ve todas.

const db = require('../config/db');
const stockService = require('./stockService');
const {
  NotFoundError, ValidationError, ForbiddenError, ConflictError, InsufficientStockError,
} = require('../errors/AppError');
const { todayInMexico } = require('../utils/timezone');
const {
  isValidDate, toId, toFlag, optionalText, parseOptionalText, parseRecordDate,
  findPaymentMethod, findActiveProvider, assertActiveBranch, lockOpenSession, registerRefund,
} = require('../helpers/cashOutflows');
const {
  round2, round6, roundTo, computeLines, computeTotals, weightedCost, exchangedCost,
} = require('../helpers/purchaseCalc');

const FOLIO_MAX = 50;
const NOTES_MAX = 255;
const REASON_MAX = 255;
const DISCOUNT_CONCEPT_MAX = 100;
const MAX_ITEMS = 200;
const MOVEMENT_DESCRIPTION_MAX = 100; // cash_movements.description
const STOCK_REASON_MAX = 255;         // inventory_movements.reason
const MAX_AMOUNT = 9999999999.99;     // decimal(12,2)
const MAX_QUANTITY = 999999999.999;   // decimal(12,3)
const PRODUCT_SEARCH_LIMIT = 10;
const STATUSES = ['active', 'cancelled', 'all'];

const COST_DECIMALS = 6;              // decimal(16,6)

// ¿n tiene a lo más `decimals` decimales? (tolera el error del punto flotante)
const hasDecimals = (n, decimals) => {
  const scaled = n * 10 ** decimals;
  return Math.abs(scaled - Math.round(scaled)) < 1e-3;
};

const isEmpty = (value) => value === '' || value === null || value === undefined;

// ─── Validaciones ─────────────────────────────────────────────────────────────

// label: el renglón, para los mensajes ("Línea 2", "Cambio 1"…). Vacío = 0.
const parseQuantity = (value, label, noun = 'la cantidad') => {
  const n = isEmpty(value) ? 0 : Number(value);
  if (!Number.isFinite(n) || n < 0) throw new ValidationError(`${label}: ${noun} no puede ser negativa`);
  if (!hasDecimals(n, 3)) throw new ValidationError(`${label}: ${noun} admite hasta 3 decimales`);
  if (n > MAX_QUANTITY) throw new ValidationError(`${label}: ${noun} es demasiado grande`);
  return roundTo(n, 3);
};

const parsePositiveQuantity = (value, label) => {
  const n = parseQuantity(value, label);
  if (n === 0) throw new ValidationError(`${label}: la cantidad debe ser mayor a 0`);
  return n;
};

const parseAmount = (value, subject, decimals = 2) => {
  const n = Number(value);
  if (isEmpty(value) || !Number.isFinite(n) || n <= 0) throw new ValidationError(`${subject} debe ser mayor a 0`);
  if (!hasDecimals(n, decimals)) throw new ValidationError(`${subject} admite hasta ${decimals} decimales`);
  if (n > MAX_AMOUNT) throw new ValidationError(`${subject} es demasiado grande`);
  return roundTo(n, decimals);
};

// Porcentaje de IEPS o IVA que se sumó a los costos, o null si no se sumó
const parseRate = (value, name) => {
  if (isEmpty(value)) return null;
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0 || n > 100) {
    throw new ValidationError(`El porcentaje de ${name} debe ser mayor a 0 y hasta 100`);
  }
  if (!hasDecimals(n, 4)) throw new ValidationError(`El porcentaje de ${name} admite hasta 4 decimales`);
  return roundTo(n, 4);
};

// Los renglones llegan como arreglo (JSON) o como texto JSON (multipart, con
// comprobante)
const parseList = (value, message) => {
  let list = value;
  if (typeof value === 'string') {
    try { list = JSON.parse(value); } catch { list = null; }
  }
  if (!Array.isArray(list)) throw new ValidationError(message);
  return list;
};

// Producto y variante de un renglón; que existan se valida con la BD después
const parseProduct = (productValue, variantValue, label) => {
  const productId = toId(productValue);
  if (!productId) throw new ValidationError(`${label}: el producto no existe o está inactivo`);
  const variantId = isEmpty(variantValue) ? null : toId(variantValue);
  if (!isEmpty(variantValue) && !variantId) {
    throw new ValidationError(`${label}: la variante no existe o está inactiva`);
  }
  return { productId, variantId };
};

const productKey = ({ productId, variantId }) => `${productId}:${variantId ?? 0}`;

// Líneas: quantity son las piezas pagadas y gift_quantity las de regalo. Una
// línea sin piezas pagadas es solo un regalo: su costo se resuelve con la BD
// (resolveGiftCosts), y unitCost es null si no se mandó.
const parseItems = (value) => {
  const items = parseList(value, 'Las líneas de la compra no son válidas');
  if (items.length === 0) throw new ValidationError('La compra debe tener al menos un producto');
  if (items.length > MAX_ITEMS) {
    throw new ValidationError(`La compra no puede tener más de ${MAX_ITEMS} productos`);
  }

  const seen = new Set();
  const parsed = items.map((item, i) => {
    const label = `Línea ${i + 1}`;
    if (!item || typeof item !== 'object') throw new ValidationError(`${label}: no es válida`);
    const product = parseProduct(item.product_id, item.variant_id, label);
    const key = productKey(product);
    if (seen.has(key)) throw new ValidationError(`${label}: el producto ya está en otra línea de la compra`);
    seen.add(key);

    const quantity = parseQuantity(item.quantity, label);
    const gift     = parseQuantity(item.gift_quantity, label, 'la cantidad de regalo');
    if (quantity + gift === 0) throw new ValidationError(`${label}: la cantidad debe ser mayor a 0`);
    const unitCost = quantity === 0 && isEmpty(item.unit_cost)
      ? null
      : parseAmount(item.unit_cost, `${label}: el costo unitario`, COST_DECIMALS);
    const capturedCost = isEmpty(item.captured_cost)
      ? unitCost
      : parseAmount(item.captured_cost, `${label}: el costo capturado`, COST_DECIMALS);
    if (quantity * (unitCost ?? 0) > MAX_AMOUNT) throw new ValidationError(`${label}: el subtotal es demasiado grande`);
    return { label, ...product, quantity, gift, unitCost, capturedCost };
  });
  if (!parsed.some(i => i.quantity > 0)) {
    throw new ValidationError('La compra debe tener al menos un producto pagado');
  }
  return parsed;
};

// Devoluciones / notas de crédito (spec 18, requisitos 16–18)
const parseReturns = (value) => {
  if (isEmpty(value)) return [];
  const returns = parseList(value, 'Las devoluciones de la compra no son válidas');
  if (returns.length > MAX_ITEMS) {
    throw new ValidationError(`La compra no puede tener más de ${MAX_ITEMS} devoluciones`);
  }
  const seen = new Set();
  return returns.map((item, i) => {
    const label = `Devolución ${i + 1}`;
    if (!item || typeof item !== 'object') throw new ValidationError(`${label}: no es válida`);
    const product = parseProduct(item.product_id, item.variant_id, label);
    const key = productKey(product);
    if (seen.has(key)) throw new ValidationError(`${label}: el producto ya está en otra devolución`);
    seen.add(key);
    return {
      label, ...product,
      quantity: parsePositiveQuantity(item.quantity, label),
      credited: parseAmount(item.credited_amount, `${label}: el monto acreditado`),
    };
  });
};

// Cambios (spec 18, requisitos 14, 15 y 18): sale product_id y entra
// received_product_id o, si no se manda, el mismo producto y variante
const parseExchanges = (value) => {
  if (isEmpty(value)) return [];
  const exchanges = parseList(value, 'Los cambios de la compra no son válidos');
  if (exchanges.length > MAX_ITEMS) {
    throw new ValidationError(`La compra no puede tener más de ${MAX_ITEMS} cambios`);
  }
  const seen = new Set();
  const parsed = exchanges.map((item, i) => {
    const label = `Cambio ${i + 1}`;
    if (!item || typeof item !== 'object') throw new ValidationError(`${label}: no es válido`);
    const out = parseProduct(item.product_id, item.variant_id, label);
    const received = isEmpty(item.received_product_id)
      ? out
      : parseProduct(item.received_product_id, item.received_variant_id, label);
    const key = `${productKey(out)}>${productKey(received)}`;
    if (seen.has(key)) throw new ValidationError(`${label}: ya está en otro cambio de la compra`);
    seen.add(key);
    return { label, out, received, quantity: parsePositiveQuantity(item.quantity, label) };
  });

  // Entre productos distintos, el que sale no puede ser el que entra en otro
  // cambio: el costo dependería del orden
  const different = parsed.filter(e => e.out.productId !== e.received.productId);
  const receivedIds = new Set(different.map(e => e.received.productId));
  const chained = different.find(e => receivedIds.has(e.out.productId));
  if (chained) {
    throw new ValidationError(`${chained.label}: el producto que sale ya entra en otro cambio de la compra`);
  }
  return parsed;
};

// Descuento de la nota, con su concepto obligatorio (spec 18, requisito 10)
const parseDiscount = (data) => {
  const amount = isEmpty(data.discount_amount) || Number(data.discount_amount) === 0
    ? 0
    : parseAmount(data.discount_amount, 'El descuento');
  const concept = parseOptionalText(
    data.discount_concept, DISCOUNT_CONCEPT_MAX,
    `El concepto del descuento no puede superar los ${DISCOUNT_CONCEPT_MAX} caracteres`
  );
  if (amount > 0 && !concept) throw new ValidationError('Escribe el concepto del descuento');
  return { amount, concept: amount > 0 ? concept : null };
};

// Todo lo que se puede validar sin la BD: líneas, cambios, devoluciones,
// impuestos, descuento y el total contra la nota (requisitos 19–21)
const parseNote = (data) => {
  const items         = parseItems(data.items);
  const returns       = parseReturns(data.returns);
  const exchanges     = parseExchanges(data.exchanges);
  const discount      = parseDiscount(data);
  const iepsRate      = parseRate(data.ieps_rate, 'IEPS');
  const ivaRate       = parseRate(data.iva_rate, 'IVA');
  const supplierTotal = isEmpty(data.supplier_total)
    ? null
    : parseAmount(data.supplier_total, 'El total según la nota');
  const creditTotal   = round2(returns.reduce((sum, r) => sum + r.credited, 0));

  const totals = computeTotals({
    lines: computeLines(items, discount.amount), discountAmount: discount.amount, creditTotal, supplierTotal,
  });
  if (totals.subtotal > MAX_AMOUNT) throw new ValidationError('El total de la compra es demasiado grande');
  if (discount.amount > 0 && discount.amount >= totals.subtotal) {
    throw new ValidationError('El descuento debe ser menor al subtotal de la compra');
  }
  if (totals.calculatedTotal <= 0) {
    throw new ValidationError('El total de la compra debe ser mayor a 0: revisa el descuento y las devoluciones');
  }
  if (totals.adjustmentType === 'difference' && !toFlag(data.confirm_difference)) {
    const difference = Math.abs(totals.adjustmentAmount).toFixed(2);
    throw new ValidationError(
      `La diferencia contra la nota es de $${difference}. Revisa la captura y confírmala para guardar.`
    );
  }
  return { items, returns, exchanges, discount, iepsRate, ivaRate, supplierTotal, creditTotal, totals };
};

// Productos y variantes de los renglones ([{ label, productId, variantId }] de
// líneas, cambios y devoluciones), activos y bien combinados. Bloquea las
// filas de los productos (FOR UPDATE, en orden de id para no cruzarse con
// otra compra) porque su costo se recalcula en esta transacción. Devuelve
// { products: Map product_id → { name, purchase_price }, variants: Map
// variant_id → { label } }.
const lockProducts = async (conn, items) => {
  const productIds = [...new Set(items.map(i => i.productId))].sort((a, b) => a - b);
  const [productRows] = await conn.query(
    `SELECT product_id, name, is_variable, purchase_price, is_active
       FROM products WHERE product_id IN (?) ORDER BY product_id FOR UPDATE`,
    [productIds]
  );
  const products = new Map(productRows.map(p => [p.product_id, p]));

  const variantIds = items.map(i => i.variantId).filter(id => id !== null);
  const variants = new Map();
  if (variantIds.length > 0) {
    const [variantRows] = await conn.query(
      'SELECT variant_id, product_id, label, is_active FROM product_variants WHERE variant_id IN (?)',
      [variantIds]
    );
    variantRows.forEach(v => variants.set(v.variant_id, v));
  }

  for (const item of items) {
    const product = products.get(item.productId);
    if (!product || !product.is_active) {
      throw new ValidationError(`${item.label}: el producto no existe o está inactivo`);
    }
    if (product.is_variable && item.variantId === null) {
      throw new ValidationError(`${item.label}: elige la variante de «${product.name}»`);
    }
    if (!product.is_variable && item.variantId !== null) {
      throw new ValidationError(`${item.label}: «${product.name}» no tiene variantes`);
    }
    if (item.variantId !== null) {
      const variant = variants.get(item.variantId);
      if (!variant || !variant.is_active || variant.product_id !== item.productId) {
        throw new ValidationError(`${item.label}: la variante no existe o está inactiva`);
      }
    }
  }
  return { products, variants };
};

// ─── Costos (spec 18, requisitos 8–15) ────────────────────────────────────────

// Un regalo de un producto que no se paga en la compra entra a su costo
// actual; si no tiene, al que se capturó (requisito 9). El de otra variante de
// un producto pagado no lleva costo propio (requisito 8).
const resolveGiftCosts = (items, products) => {
  const paidProducts = new Set(items.filter(i => i.quantity > 0).map(i => i.productId));
  return items.map(item => {
    if (item.quantity > 0) return item;
    if (paidProducts.has(item.productId)) return { ...item, unitCost: 0, capturedCost: null };
    const product = products.get(item.productId);
    const currentCost = Number(product.purchase_price);
    if (currentCost > 0) return { ...item, unitCost: currentCost, capturedCost: null };
    if (item.unitCost === null) {
      throw new ValidationError(`${item.label}: «${product.name}» no tiene costo, captura uno para su regalo`);
    }
    return item;
  });
};

// Map product_id → existencia en todas las sucursales y variantes
const loadStock = async (conn, productIds) => {
  const [rows] = await conn.query(
    `SELECT product_id, COALESCE(SUM(quantity), 0) AS stock
       FROM inventory_stock WHERE product_id IN (?) GROUP BY product_id`,
    [productIds]
  );
  return new Map(rows.map(r => [r.product_id, Number(r.stock)]));
};

const groupBy = (list, idOf) => {
  const groups = new Map();
  for (const item of list) groups.set(idOf(item), [...(groups.get(idOf(item)) ?? []), item]);
  return groups;
};

// Costo de los productos de las líneas, una vez por producto con todas sus
// líneas (requisito 12). stock: la existencia antes de esta compra. Devuelve
// Map product_id → { before, after, received }.
const computeLineCosts = (lines, products, stock) => {
  const costs = new Map();
  for (const [productId, group] of groupBy(lines, l => l.productId)) {
    const before   = Number(products.get(productId).purchase_price);
    const received = group.reduce((sum, l) => sum + l.received, 0);
    const value    = group.reduce((sum, l) => sum + l.value, 0);
    const after    = weightedCost({ stock: stock.get(productId) ?? 0, currentCost: before, quantity: received, value });
    costs.set(productId, { before, after, received });
  }
  return costs;
};

// Costo de los productos que entran en un cambio por otro producto: toman el
// del que sale, con las existencias y los costos que dejan las líneas
// (requisito 15). Devuelve Map product_id → { before, after }.
const computeExchangeCosts = (exchanges, products, stock, lineCosts) => {
  const costAfterLines = (id) => lineCosts.get(id)?.after ?? Number(products.get(id).purchase_price);
  const different = exchanges.filter(e => e.out.productId !== e.received.productId);
  const costs = new Map();
  for (const [productId, group] of groupBy(different, e => e.received.productId)) {
    const before = costAfterLines(productId);
    const after  = exchangedCost({
      stock:       (stock.get(productId) ?? 0) + (lineCosts.get(productId)?.received ?? 0),
      currentCost: before,
      entries:     group.map(e => ({ quantity: e.quantity, cost: costAfterLines(e.out.productId) })),
    });
    costs.set(productId, { before, after });
  }
  return costs;
};

// ─── Lectura ──────────────────────────────────────────────────────────────────

const DETAIL_SQL = `
  SELECT p.purchase_id, DATE_FORMAT(p.purchase_date, '%Y-%m-%d') AS purchase_date,
         p.total, p.folio, p.notes, p.status,
         p.subtotal, p.ieps_rate, p.iva_rate, p.discount_amount, p.discount_concept, p.credit_total,
         p.calculated_total, p.supplier_total, p.adjustment_amount, p.adjustment_type,
         p.branch_id, b.name AS branch_name,
         p.provider_id, pv.name AS provider_name,
         p.payment_method_id, pm.name AS payment_method_name, pm.code AS payment_method_code,
         p.receipt_file, p.receipt_name,
         p.receipt_uploaded_by, p.receipt_uploaded_at,
         CONCAT_WS(' ', ru.first_name, ru.last_name) AS receipt_uploaded_by_name,
         p.created_at, CONCAT_WS(' ', cu.first_name, cu.last_name) AS created_by_name,
         p.cash_movement_id, cm.session_id, cr.name AS register_name, crs.closed_at AS session_closed_at,
         p.cancel_reason, p.cancelled_at, CONCAT_WS(' ', xu.first_name, xu.last_name) AS cancelled_by_name,
         p.refund_cash_movement_id
    FROM purchases p
    JOIN branches b         ON b.branch_id = p.branch_id
    JOIN providers pv       ON pv.provider_id = p.provider_id
    JOIN payment_methods pm ON pm.payment_method_id = p.payment_method_id
    JOIN users cu           ON cu.user_id = p.created_by
    LEFT JOIN users xu      ON xu.user_id = p.cancelled_by
    LEFT JOIN users ru      ON ru.user_id = p.receipt_uploaded_by
    LEFT JOIN cash_movements cm          ON cm.cash_movement_id = p.cash_movement_id
    LEFT JOIN cash_register_sessions crs ON crs.session_id = cm.session_id
    LEFT JOIN cash_registers cr          ON cr.cash_register_id = crs.cash_register_id
`;

const ITEMS_SQL = `
  SELECT pi.purchase_item_id, pi.product_id, pr.name AS product_name, pr.sku, pr.uom,
         pi.variant_id, v.label AS variant_label, v.sku AS variant_sku,
         pi.quantity, pi.gift_quantity, pi.captured_cost, pi.unit_cost, pi.subtotal, pi.discount_amount,
         pi.cost_before, pi.cost_after
    FROM purchase_items pi
    JOIN products pr              ON pr.product_id = pi.product_id
    LEFT JOIN product_variants v  ON v.variant_id = pi.variant_id
   WHERE pi.purchase_id = ?
   ORDER BY pi.purchase_item_id
`;

const RETURNS_SQL = `
  SELECT t.purchase_return_id, t.product_id, pr.name AS product_name, pr.uom,
         t.variant_id, v.label AS variant_label, t.quantity, t.credited_amount
    FROM purchase_returns t
    JOIN products pr              ON pr.product_id = t.product_id
    LEFT JOIN product_variants v  ON v.variant_id = t.variant_id
   WHERE t.purchase_id = ?
   ORDER BY t.purchase_return_id
`;

const EXCHANGES_SQL = `
  SELECT e.purchase_exchange_id, e.quantity,
         e.product_id, pr.name AS product_name, pr.uom, e.variant_id, v.label AS variant_label,
         e.received_product_id, rp.name AS received_product_name,
         e.received_variant_id, rv.label AS received_variant_label,
         e.received_cost_before, e.received_cost_after
    FROM purchase_exchanges e
    JOIN products pr              ON pr.product_id = e.product_id
    JOIN products rp              ON rp.product_id = e.received_product_id
    LEFT JOIN product_variants v  ON v.variant_id = e.variant_id
    LEFT JOIN product_variants rv ON rv.variant_id = e.received_variant_id
   WHERE e.purchase_id = ?
   ORDER BY e.purchase_exchange_id
`;

const toDetail = (r, { items, returns, exchanges }) => ({
  purchase_id:         r.purchase_id,
  purchase_date:       r.purchase_date,
  total:               r.total,
  subtotal:            r.subtotal,
  ieps_rate:           r.ieps_rate,
  iva_rate:            r.iva_rate,
  discount_amount:     r.discount_amount,
  discount_concept:    r.discount_concept,
  credit_total:        r.credit_total,
  calculated_total:    r.calculated_total,
  supplier_total:      r.supplier_total,
  adjustment_amount:   r.adjustment_amount,
  adjustment_type:     r.adjustment_type,
  folio:               r.folio,
  notes:               r.notes,
  status:              r.status,
  branch_id:           r.branch_id,
  branch_name:         r.branch_name,
  provider_id:         r.provider_id,
  provider_name:       r.provider_name,
  payment_method_id:   r.payment_method_id,
  payment_method_name: r.payment_method_name,
  payment_method_code: r.payment_method_code,
  has_receipt:         r.receipt_file !== null,
  receipt_name:        r.receipt_name,
  receipt_uploaded_at: r.receipt_uploaded_at,
  receipt_uploaded_by_name: r.receipt_uploaded_by === null ? null : r.receipt_uploaded_by_name,
  created_at:          r.created_at,
  created_by_name:     r.created_by_name,
  paid_from_register:  r.cash_movement_id !== null,
  cash_movement:       r.cash_movement_id === null ? null : {
    cash_movement_id: r.cash_movement_id,
    session_id:       r.session_id,
    register_name:    r.register_name,
    session_open:     r.session_closed_at === null,
  },
  cancel_reason:       r.cancel_reason,
  cancelled_at:        r.cancelled_at,
  cancelled_by_name:   r.status === 'cancelled' ? r.cancelled_by_name : null,
  refund_registered:   r.refund_cash_movement_id !== null,
  items,
  returns,
  exchanges,
});

// branchId null = cualquier sucursal (admin central). Una compra de otra
// sucursal responde igual que una que no existe.
const findPurchase = async (conn, { purchaseId, branchId = null }) => {
  const params = [toId(purchaseId)];
  let branchFilter = '';
  if (branchId !== null) { branchFilter = 'AND p.branch_id = ?'; params.push(branchId); }
  const [rows] = await conn.query(`${DETAIL_SQL} WHERE p.purchase_id = ? ${branchFilter}`, params);
  if (rows.length === 0) throw new NotFoundError('Compra no encontrada');
  return rows[0];
};

const loadLines = async (conn, purchaseId) => {
  const [items]     = await conn.query(ITEMS_SQL, [purchaseId]);
  const [returns]   = await conn.query(RETURNS_SQL, [purchaseId]);
  const [exchanges] = await conn.query(EXCHANGES_SQL, [purchaseId]);
  return { items, returns, exchanges };
};

const loadDetail = async (conn, row) => toDetail(row, await loadLines(conn, row.purchase_id));

const getPurchaseById = async ({ purchaseId, branchId = null }) =>
  loadDetail(db, await findPurchase(db, { purchaseId, branchId }));

// Archivo del comprobante: { fileName, originalName }
const getReceipt = async ({ purchaseId, branchId = null }) => {
  const row = await findPurchase(db, { purchaseId, branchId });
  if (!row.receipt_file) throw new NotFoundError('La compra no tiene comprobante');
  return { fileName: row.receipt_file, originalName: row.receipt_name };
};

// Lista con filtros y paginación. summary: total y número de las compras
// ACTIVAS del filtro, sin importar el filtro de estado (requisito 32). La
// búsqueda encuentra el folio, las notas o un producto de sus líneas (nombre,
// SKU o SKU de variante).
const listPurchases = async ({
  branchId = null, startDate, endDate, providerId, paymentMethodId,
  status = 'active', search, page = 1, limit = 20,
}) => {
  if (!STATUSES.includes(status)) throw new ValidationError('El estado debe ser active, cancelled o all');
  if (startDate && !isValidDate(startDate)) throw new ValidationError('start_date no es una fecha válida (YYYY-MM-DD)');
  if (endDate && !isValidDate(endDate)) throw new ValidationError('end_date no es una fecha válida (YYYY-MM-DD)');
  if (startDate && endDate && startDate > endDate) {
    throw new ValidationError('start_date no puede ser posterior a end_date');
  }

  const where  = ['1=1'];
  const params = [];
  if (branchId !== null)     { where.push('p.branch_id = ?');         params.push(branchId); }
  if (startDate)             { where.push('p.purchase_date >= ?');    params.push(startDate); }
  if (endDate)               { where.push('p.purchase_date <= ?');    params.push(endDate); }
  if (toId(providerId))      { where.push('p.provider_id = ?');       params.push(toId(providerId)); }
  if (toId(paymentMethodId)) { where.push('p.payment_method_id = ?'); params.push(toId(paymentMethodId)); }
  if (search && search.trim()) {
    where.push(`(p.folio LIKE ? OR p.notes LIKE ? OR EXISTS (
      SELECT 1
        FROM purchase_items si
        JOIN products sp             ON sp.product_id = si.product_id
        LEFT JOIN product_variants sv ON sv.variant_id = si.variant_id
       WHERE si.purchase_id = p.purchase_id
         AND (sp.name LIKE ? OR sp.sku LIKE ? OR sv.sku LIKE ?)
    ))`);
    const like = `%${search.trim()}%`;
    params.push(like, like, like, like, like);
  }
  const baseWhere = where.join(' AND ');

  const statusWhere  = status === 'all' ? '' : ' AND p.status = ?';
  const statusParams = status === 'all' ? [] : [status];

  const safeLimit = Math.min(Math.max(parseInt(limit, 10) || 20, 1), 100);
  const safePage  = Math.max(parseInt(page, 10) || 1, 1);

  const [rows] = await db.query(
    `SELECT p.purchase_id, DATE_FORMAT(p.purchase_date, '%Y-%m-%d') AS purchase_date,
            p.total, p.folio, p.status, p.created_at,
            p.branch_id, b.name AS branch_name,
            pv.name AS provider_name, pm.name AS payment_method_name,
            (SELECT COUNT(*) FROM purchase_items c WHERE c.purchase_id = p.purchase_id) AS item_count,
            (p.cash_movement_id IS NOT NULL) AS paid_from_register,
            (p.receipt_file IS NOT NULL) AS has_receipt
       FROM purchases p
       JOIN branches b         ON b.branch_id = p.branch_id
       JOIN providers pv       ON pv.provider_id = p.provider_id
       JOIN payment_methods pm ON pm.payment_method_id = p.payment_method_id
      WHERE ${baseWhere}${statusWhere}
      ORDER BY p.purchase_date DESC, p.created_at DESC, p.purchase_id DESC
      LIMIT ? OFFSET ?`,
    [...params, ...statusParams, safeLimit, (safePage - 1) * safeLimit]
  );

  const [[{ total }]] = await db.query(
    `SELECT COUNT(*) AS total FROM purchases p WHERE ${baseWhere}${statusWhere}`,
    [...params, ...statusParams]
  );

  const [[summary]] = await db.query(
    `SELECT COUNT(*) AS count, COALESCE(SUM(p.total), 0) AS total_amount
       FROM purchases p WHERE ${baseWhere} AND p.status = 'active'`,
    params
  );

  return {
    data: rows.map(r => ({
      ...r,
      item_count:         Number(r.item_count),
      paid_from_register: !!r.paid_from_register,
      has_receipt:        !!r.has_receipt,
    })),
    pagination: {
      page:       safePage,
      limit:      safeLimit,
      total:      Number(total),
      totalPages: Math.max(1, Math.ceil(Number(total) / safeLimit)),
    },
    summary: {
      count:        Number(summary.count),
      total_amount: +Number(summary.total_amount).toFixed(2),
    },
  };
};

// Datos para los formularios de compra (módulo y POS), para que el cajero y
// el almacenista no necesiten providers.read ni otros permisos de catálogo.
// branchId null (admin central): las cajas abiertas de todas las sucursales
// y la lista de sucursales activas para elegir.
const getOptions = async ({ branchId = null }) => {
  const [paymentMethods] = await db.query(
    `SELECT payment_method_id, code, name
       FROM payment_methods WHERE is_active = 1 AND code <> 'credit' ORDER BY name ASC`
  );
  const [providers] = await db.query(
    'SELECT provider_id, name FROM providers WHERE is_active = 1 ORDER BY name ASC'
  );
  const [registers] = await db.query(
    `SELECT cr.cash_register_id, cr.name, cr.branch_id, b.name AS branch_name, s.session_id
       FROM cash_registers cr
       JOIN branches b ON b.branch_id = cr.branch_id
       JOIN cash_register_sessions s ON s.cash_register_id = cr.cash_register_id AND s.closed_at IS NULL
      WHERE cr.is_active = 1 ${branchId !== null ? 'AND cr.branch_id = ?' : ''}
      ORDER BY b.name ASC, cr.name ASC`,
    branchId !== null ? [branchId] : []
  );
  const result = { payment_methods: paymentMethods, providers, registers };
  if (branchId === null) {
    const [branches] = await db.query(
      'SELECT branch_id, name FROM branches WHERE is_active = 1 ORDER BY name ASC'
    );
    result.branches = branches;
  }
  return result;
};

// Productos para las líneas: hasta 10 activos por nombre, SKU o SKU de una
// variante activa, primero los de SKU exacto (el lector de códigos de
// barras). Con su costo actual, sus variantes activas y el stock en la
// sucursal (branchId null: sin stock).
const searchProducts = async ({ branchId = null, search }) => {
  const q = optionalText(search);
  if (!q) return [];
  const like = `%${q}%`;

  const [productRows] = await db.query(
    `SELECT p.product_id, p.name, p.sku, p.uom, p.purchase_price, (p.is_variable = 1) AS is_variable
       FROM products p
      WHERE p.is_active = 1
        AND (p.name LIKE ? OR p.sku LIKE ? OR EXISTS (
          SELECT 1 FROM product_variants v
           WHERE v.product_id = p.product_id AND v.is_active = 1 AND v.sku LIKE ?
        ))
      ORDER BY (p.sku = ? OR EXISTS (
                 SELECT 1 FROM product_variants v
                  WHERE v.product_id = p.product_id AND v.is_active = 1 AND v.sku = ?
               )) DESC,
               p.name ASC
      LIMIT ?`,
    [like, like, like, q, q, PRODUCT_SEARCH_LIMIT]
  );
  if (productRows.length === 0) return [];

  const ids = productRows.map(p => p.product_id);
  const [variantRows] = await db.query(
    `SELECT variant_id, product_id, label, sku
       FROM product_variants WHERE product_id IN (?) AND is_active = 1
      ORDER BY label ASC`,
    [ids]
  );
  let stockRows = [];
  if (branchId !== null) {
    [stockRows] = await db.query(
      'SELECT product_id, variant_id, quantity FROM inventory_stock WHERE branch_id = ? AND product_id IN (?)',
      [branchId, ids]
    );
  }
  const stockOf = (productId, variantId) => {
    if (branchId === null) return null;
    const row = stockRows.find(s => s.product_id === productId && s.variant_id === variantId);
    return row ? Number(row.quantity) : 0;
  };

  return productRows.map(p => {
    const isVariable = !!p.is_variable;
    return {
      product_id:     p.product_id,
      name:           p.name,
      sku:            p.sku,
      uom:            p.uom,
      purchase_price: Number(p.purchase_price),
      is_variable:    isVariable,
      stock:          isVariable ? null : stockOf(p.product_id, null),
      variants:       isVariable
        ? variantRows.filter(v => v.product_id === p.product_id).map(v => ({
          variant_id: v.variant_id,
          label:      v.label,
          sku:        v.sku,
          stock:      stockOf(p.product_id, v.variant_id),
        }))
        : [],
    };
  });
};

// ─── Registro ─────────────────────────────────────────────────────────────────

// Aplica un movimiento de stock de la compra. Si falta stock, responde 409 con
// shortageMessage(name).
const moveStock = async (conn, movement, name, shortageMessage) => {
  try {
    await stockService.applyStockMovement(conn, movement);
  } catch (err) {
    if (!(err instanceof InsufficientStockError)) throw err;
    throw new ConflictError(shortageMessage(name));
  }
};

const withVariant = (name, label) => (label ? `${name} (${label})` : name);

// canReadPurchases: sin purchases.read (el cajero) solo se aceptan compras
// pagadas desde caja (requisito 28). receipt: { fileName, originalName } del
// comprobante ya guardado, o null.
const createPurchase = async ({ branchId, userId, canReadPurchases, data, receipt = null }) => {
  const paidFromRegister = toFlag(data.paid_from_register);
  if (!paidFromRegister && !canReadPurchases) {
    throw new ForbiddenError('Solo puedes registrar compras pagadas desde tu caja');
  }

  const folio = parseOptionalText(data.folio, FOLIO_MAX, `El folio no puede superar los ${FOLIO_MAX} caracteres`);
  const notes = parseOptionalText(data.notes, NOTES_MAX, `Las notas no pueden superar los ${NOTES_MAX} caracteres`);
  const purchaseDate = parseRecordDate(data.purchase_date, 'de la compra');
  if (paidFromRegister && purchaseDate !== todayInMexico()) {
    throw new ValidationError('Una compra pagada desde caja es de hoy');
  }
  const {
    items: parsedItems, returns, exchanges, discount, iepsRate, ivaRate, supplierTotal, creditTotal, totals,
  } = parseNote(data);
  const { total } = totals;

  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();

    await assertActiveBranch(conn, branchId);
    const provider = await findActiveProvider(conn, data.provider_id);
    if (!provider) throw new ValidationError('El proveedor es requerido');
    const paymentMethod = await findPaymentMethod(conn, data.payment_method_id, 'Una compra no se puede pagar con Crédito');

    let sessionId = null;
    if (paidFromRegister) {
      if (paymentMethod.code !== 'cash') {
        throw new ValidationError('Solo una compra en Efectivo se puede pagar desde caja');
      }
      if (!toId(data.cash_register_id)) throw new ValidationError('Elige la caja de la que sale el efectivo');
      sessionId = await lockOpenSession(conn, { cashRegisterId: data.cash_register_id, branchId });
    }

    const { products, variants } = await lockProducts(conn, [
      ...parsedItems,
      ...exchanges.flatMap(e => [{ label: e.label, ...e.out }, { label: e.label, ...e.received }]),
      ...returns,
    ]);
    // Los regalos toman el costo de su producto, ya bloqueado. No cambian lo
    // que se paga, así que los totales siguen valiendo
    const items = computeLines(resolveGiftCosts(parsedItems, products), discount.amount);

    // Antes de las entradas: la existencia previa a esta compra
    const stock         = await loadStock(conn, [...products.keys()]);
    const costs         = computeLineCosts(items, products, stock);
    const exchangeCosts = computeExchangeCosts(exchanges, products, stock, costs);

    // Con comprobante, lo subió quien registra, a la hora del registro
    const [result] = await conn.query(
      `INSERT INTO purchases
         (branch_id, purchase_date, provider_id, payment_method_id, folio, notes,
          subtotal, ieps_rate, iva_rate, discount_amount, discount_concept, credit_total,
          calculated_total, supplier_total, adjustment_amount, adjustment_type, total,
          receipt_file, receipt_name, receipt_uploaded_by, receipt_uploaded_at, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, IF(? IS NULL, NULL, CURRENT_TIMESTAMP), ?)`,
      [
        branchId, purchaseDate, provider.provider_id, paymentMethod.payment_method_id, folio, notes,
        totals.subtotal, iepsRate, ivaRate, discount.amount, discount.concept, creditTotal,
        totals.calculatedTotal, supplierTotal, totals.adjustmentAmount, totals.adjustmentType, total,
        receipt?.fileName ?? null, receipt?.originalName ?? null, receipt ? userId : null,
        receipt?.fileName ?? null, userId,
      ]
    );
    const purchaseId = result.insertId;

    await conn.query(
      `INSERT INTO purchase_items
         (purchase_id, product_id, variant_id, quantity, gift_quantity, captured_cost, unit_cost,
          subtotal, discount_amount, cost_before, cost_after)
       VALUES ?`,
      [items.map(i => [
        purchaseId, i.productId, i.variantId, i.quantity, i.gift, i.capturedCost, i.unitCost,
        i.subtotal, round6(i.discount), costs.get(i.productId).before, costs.get(i.productId).after,
      ])]
    );
    if (exchanges.length > 0) {
      await conn.query(
        `INSERT INTO purchase_exchanges
           (purchase_id, product_id, variant_id, received_product_id, received_variant_id, quantity,
            received_cost_before, received_cost_after)
         VALUES ?`,
        [exchanges.map(e => {
          const cost = e.out.productId === e.received.productId ? null : exchangeCosts.get(e.received.productId);
          return [
            purchaseId, e.out.productId, e.out.variantId, e.received.productId, e.received.variantId, e.quantity,
            cost?.before ?? null, cost?.after ?? null,
          ];
        })]
      );
    }
    if (returns.length > 0) {
      await conn.query(
        'INSERT INTO purchase_returns (purchase_id, product_id, variant_id, quantity, credited_amount) VALUES ?',
        [returns.map(r => [purchaseId, r.productId, r.variantId, r.quantity, r.credited])]
      );
    }

    // Un producto de las líneas que además entra en un cambio queda con el
    // costo de después del cambio
    for (const [productId, { after }] of new Map([...costs, ...exchangeCosts])) {
      await conn.query('UPDATE products SET purchase_price = ? WHERE product_id = ?', [after, productId]);
    }

    const source = `#${purchaseId} – ${provider.name}`;
    const move = ({ productId, variantId }, delta, operationType, reason, shortageMessage) => moveStock(conn, {
      branchId, productId, variantId, delta, operationType,
      reason:        `${reason} ${source}`.slice(0, STOCK_REASON_MAX),
      referenceId:   purchaseId,
      referenceType: 'purchase',
      userId,
    }, withVariant(products.get(productId).name, variants.get(variantId)?.label), shortageMessage);

    // Primero las entradas, después los cambios y al final las devoluciones
    // (spec 18, requisito 18)
    for (const item of items) await move(item, item.received, 'purchase', 'Compra');
    for (const { out, received, quantity } of exchanges) {
      await move(out, -quantity, 'supplier_exchange_out', 'Cambio en la compra',
        name => `No hay stock suficiente de «${name}» para cambiarlo.`);
      await move(received, quantity, 'supplier_exchange_in', 'Cambio en la compra');
    }
    for (const item of returns) {
      await move(item, -item.quantity, 'purchase_return', 'Devolución en la compra',
        name => `No hay stock suficiente de «${name}» para devolverlo al proveedor.`);
    }

    if (paidFromRegister) {
      const [movement] = await conn.query(
        `INSERT INTO cash_movements (session_id, movement_type, amount, description, user_id)
         VALUES (?, 'purchase', ?, ?, ?)`,
        [sessionId, total, `Compra #${purchaseId}: ${provider.name}`.slice(0, MOVEMENT_DESCRIPTION_MAX), userId]
      );
      await conn.query(
        'UPDATE purchases SET cash_movement_id = ? WHERE purchase_id = ?',
        [movement.insertId, purchaseId]
      );
    }

    await conn.commit();
    return getPurchaseById({ purchaseId });
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
};

// ─── Cancelación ──────────────────────────────────────────────────────────────

// refund: 'registered' si se registró el reingreso en la sesión abierta,
// 'session_closed' si se pagó desde caja pero su sesión ya se cerró, o null
// si no se pagó desde caja. El costo de los productos no cambia (decisión
// #34 del borrador).
const cancelPurchase = async ({ purchaseId, branchId = null, userId, reason }) => {
  const cleanReason = optionalText(reason);
  if (!cleanReason) throw new ValidationError('El motivo de la cancelación es requerido');
  if (cleanReason.length > REASON_MAX) {
    throw new ValidationError(`El motivo no puede superar los ${REASON_MAX} caracteres`);
  }

  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();

    const params = [toId(purchaseId)];
    let branchFilter = '';
    if (branchId !== null) { branchFilter = 'AND branch_id = ?'; params.push(branchId); }
    const [[purchase]] = await conn.query(
      `SELECT purchase_id, branch_id, total, status, cash_movement_id
         FROM purchases WHERE purchase_id = ? ${branchFilter} FOR UPDATE`,
      params
    );
    if (!purchase) throw new NotFoundError('Compra no encontrada');
    if (purchase.status === 'cancelled') throw new ValidationError('La compra ya está cancelada');

    // Reversión del inventario, todo o nada: primero vuelve a entrar lo que
    // salió por devoluciones y cambios, y después sale lo que entró (spec 18,
    // requisito 22). Si falta stock, el rollback deshace lo ya aplicado
    const { items, returns, exchanges } = await loadLines(conn, purchase.purchase_id);
    const revert = ({ productId, variantId, name }, delta, operationType, reason) => moveStock(conn, {
      branchId:      purchase.branch_id,
      productId, variantId, delta, operationType,
      reason:        `${reason} de la compra #${purchase.purchase_id}`,
      referenceId:   purchase.purchase_id,
      referenceType: 'purchase',
      userId,
    }, name, n => `No hay stock suficiente de «${n}» para revertir la compra.`);

    const productOf = (r) => ({
      productId: r.product_id, variantId: r.variant_id, name: withVariant(r.product_name, r.variant_label),
    });
    const receivedOf = (e) => ({
      productId: e.received_product_id, variantId: e.received_variant_id,
      name: withVariant(e.received_product_name, e.received_variant_label),
    });
    // Un cambio por el mismo producto no movió el stock
    const moved = exchanges.filter(
      e => e.product_id !== e.received_product_id || e.variant_id !== e.received_variant_id
    );

    for (const r of returns) {
      await revert(productOf(r), Number(r.quantity), 'purchase_return_cancelled', 'Cancelación de la devolución');
    }
    for (const e of moved) {
      await revert(productOf(e), Number(e.quantity), 'supplier_exchange_in', 'Cancelación del cambio');
    }
    for (const e of moved) {
      await revert(receivedOf(e), -Number(e.quantity), 'supplier_exchange_out', 'Cancelación del cambio');
    }
    for (const i of items) {
      await revert(productOf(i), -(Number(i.quantity) + Number(i.gift_quantity)), 'purchase_cancelled', 'Cancelación');
    }

    const { refund, refundMovementId } = await registerRefund(conn, {
      cashMovementId: purchase.cash_movement_id,
      movementType:   'purchase_refund',
      amount:         purchase.total,
      description:    `Reingreso de la compra #${purchase.purchase_id}`,
      userId,
    });

    await conn.query(
      `UPDATE purchases
          SET status = 'cancelled', cancel_reason = ?, cancelled_by = ?, cancelled_at = NOW(),
              refund_cash_movement_id = ?
        WHERE purchase_id = ?`,
      [cleanReason, userId, refundMovementId, purchase.purchase_id]
    );

    await conn.commit();
    return { purchase: await getPurchaseById({ purchaseId: purchase.purchase_id }), refund };
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
};

// ─── Comprobante después de registrar ────────────────────────────────────────

// Agrega o reemplaza el comprobante de una compra activa (spec 15,
// requisitos 4–7). receipt: { fileName, originalName } del archivo ya
// guardado. Devuelve el detalle y el archivo anterior (previousFile), que el
// controller borra después de guardar.
const replaceReceipt = async ({ purchaseId, branchId = null, userId, receipt }) => {
  if (!receipt) throw new ValidationError('Elige el comprobante.');

  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();

    const params = [toId(purchaseId)];
    let branchFilter = '';
    if (branchId !== null) { branchFilter = 'AND branch_id = ?'; params.push(branchId); }
    const [[purchase]] = await conn.query(
      `SELECT purchase_id, status, receipt_file
         FROM purchases WHERE purchase_id = ? ${branchFilter} FOR UPDATE`,
      params
    );
    if (!purchase) throw new NotFoundError('Compra no encontrada');
    if (purchase.status === 'cancelled') {
      throw new ValidationError('No se puede cambiar el comprobante de una compra cancelada.');
    }

    await conn.query(
      `UPDATE purchases
          SET receipt_file = ?, receipt_name = ?, receipt_uploaded_by = ?, receipt_uploaded_at = NOW()
        WHERE purchase_id = ?`,
      [receipt.fileName, receipt.originalName, userId, purchase.purchase_id]
    );

    await conn.commit();
    return {
      purchase:     await getPurchaseById({ purchaseId: purchase.purchase_id }),
      previousFile: purchase.receipt_file,
    };
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
};

module.exports = {
  listPurchases, getPurchaseById, getReceipt, getOptions, searchProducts, createPurchase, cancelPurchase,
  replaceReceipt,
};
