// src/helpers/purchaseCalc.js
// Cálculo de una compra (specs/18-notas-de-proveedor.md): importes de las
// líneas, descuento, total contra la nota del proveedor y costo promedio
// ponderado. Funciones puras, sin base de datos. El costo conserva 6
// decimales; el dinero que se paga se redondea al centavo solo al final.

// Diferencia contra la nota que se ajusta sola (requisito 20)
const ROUNDING_LIMIT = 1;

// toFixed quita primero el error del punto flotante (1.005 × 100 = 100.4999…)
const roundTo = (n, decimals) => {
  const factor = 10 ** decimals;
  return Math.round(Number((n * factor).toFixed(4))) / factor;
};
const round2 = (n) => roundTo(n, 2);
const round6 = (n) => roundTo(n, 6);

// items: [{ productId, quantity (pagadas), gift, unitCost }]. Una línea sin
// piezas pagadas es un regalo: si su producto tiene piezas pagadas en otra
// línea (otra variante), no vale nada y reparte ese costo (requisito 8); si
// no, entra a unitCost (requisito 9).
//
// Agrega a cada línea: amount (lo pagado, sin redondear), subtotal, discount
// (su parte del descuento, en proporción a amount), received y value (lo que
// suma al costo promedio).
const computeLines = (items, discountAmount = 0) => {
  const paidProducts = new Set(items.filter(i => i.quantity > 0).map(i => i.productId));
  const paid = items.reduce((sum, i) => sum + (i.quantity > 0 ? i.quantity * i.unitCost : 0), 0);

  return items.map(item => {
    const received = item.quantity + item.gift;
    if (!(item.quantity > 0)) {
      const value = paidProducts.has(item.productId) ? 0 : item.gift * item.unitCost;
      return { ...item, amount: 0, subtotal: 0, discount: 0, received, value };
    }
    const amount   = item.quantity * item.unitCost;
    const discount = discountAmount > 0 ? (discountAmount * amount) / paid : 0;
    return { ...item, amount, subtotal: round2(amount), discount, received, value: amount - discount };
  });
};

// Total de la compra (requisitos 19–21). supplierTotal: el total según la
// nota, o null si no se capturó.
const computeTotals = ({ lines, discountAmount = 0, creditTotal = 0, supplierTotal = null }) => {
  const paid = lines.reduce((sum, l) => sum + l.amount, 0);
  const calculatedTotal  = round2(paid - discountAmount - creditTotal);
  const adjustmentAmount = supplierTotal === null ? 0 : round2(supplierTotal - calculatedTotal);
  let adjustmentType = null;
  if (adjustmentAmount !== 0) {
    adjustmentType = Math.abs(adjustmentAmount) <= ROUNDING_LIMIT ? 'rounding' : 'difference';
  }
  return {
    subtotal: round2(paid),
    calculatedTotal,
    adjustmentAmount,
    adjustmentType,
    total: supplierTotal ?? calculatedTotal,
  };
};

// Costo promedio ponderado de un producto (requisito 12):
//   (E × C + valor) / (E + piezas). Sin existencia o sin costo, valor / piezas.
const weightedCost = ({ stock, currentCost, quantity, value }) => {
  if (stock <= 0 || currentCost <= 0) return round6(value / quantity);
  return round6((stock * currentCost + value) / (stock + quantity));
};

// Costo del producto que entra en cambios por otro producto (requisito 15).
// entries: [{ quantity, cost }], con el costo del que sale. Las piezas de un
// producto sin costo entran al costo del que las recibe.
const exchangedCost = ({ stock, currentCost, entries }) => {
  const costed = entries.filter(e => e.cost > 0);
  if (costed.length === 0) return currentCost;

  const total = (list, valueOf) => list.reduce((sum, e) => sum + valueOf(e), 0);
  if (stock <= 0 || currentCost <= 0) {
    return round6(total(costed, e => e.quantity * e.cost) / total(costed, e => e.quantity));
  }
  return weightedCost({
    stock, currentCost,
    quantity: total(entries, e => e.quantity),
    value:    total(entries, e => e.quantity * (e.cost > 0 ? e.cost : currentCost)),
  });
};

module.exports = {
  ROUNDING_LIMIT, roundTo, round2, round6, computeLines, computeTotals, weightedCost, exchangedCost,
};
