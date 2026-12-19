// src/components/Purchases/purchaseForm.js
// Piezas que comparten el módulo Compras y la compra del POS
// (specs/14-modulo-de-compras.md y specs/18-notas-de-proveedor.md): las líneas
// de la compra con sus impuestos y regalos, los cambios, las devoluciones, el
// total contra la nota, el FormData de POST /purchases y ver o descargar el
// comprobante. El comprobante sigue las mismas reglas que el de un gasto.
//
// Costo de una línea (spec 18, requisitos 2–5):
//  - capturedCost: el que se escribió antes de sumar impuestos;
//  - unitCost: el costo final, que es el que se ve y se manda;
//  - pending: se está escribiendo con un impuesto encendido; al salir del
//    campo (settleLine) pasa a ser el capturado y recibe los impuestos;
//  - manual: se editó con los impuestos ya sumados. Los botones no lo cambian
//    hasta restablecer.
import { openRecordReceipt, downloadRecordReceipt } from '../Expenses/expenseForm'

export { money, fmtExpenseDate as fmtPurchaseDate, receiptError, RECEIPT_ACCEPT, MAX_RECEIPT_MB } from '../Expenses/expenseForm'

export const MAX_LINES = 200
// Diferencia contra la nota que se ajusta sola; la misma del backend
// (helpers/purchaseCalc.js)
export const ROUNDING_LIMIT = 1

// toFixed quita primero el error del punto flotante
const roundTo = (n, decimals) => {
  const factor = 10 ** decimals
  return Math.round(Number((n * factor).toFixed(4))) / factor
}
const round2 = (n) => roundTo(n, 2)
const round3 = (n) => roundTo(n, 3)
const round6 = (n) => roundTo(n, 6)

const isPositive = (value) => value !== '' && Number(value) > 0

// ─── Impuestos ───────────────────────────────────────────────────────────────

export const INITIAL_TAXES = { ieps: { on: false, rate: '8' }, iva: { on: false, rate: '16' } }

const isValidRate = (rate) => isPositive(rate) && Number(rate) <= 100 && round6(Number(rate)) === roundTo(Number(rate), 4)

export const taxesError = (taxes) => {
  for (const [key, name] of [['ieps', 'IEPS'], ['iva', 'IVA']]) {
    if (taxes[key].on && !isValidRate(taxes[key].rate)) {
      return `El porcentaje de ${name} debe ser mayor a 0 y hasta 100, con hasta 4 decimales`
    }
  }
  return null
}

const hasTaxes = (taxes) => taxes.ieps.on || taxes.iva.on

// Un porcentaje a medio escribir no suma nada todavía
const factorOf = ({ on, rate }) => (on && isValidRate(rate) ? 1 + Number(rate) / 100 : 1)

// El IVA va sobre el costo más el IEPS
export const withTaxes = (captured, taxes) => round6(captured * factorOf(taxes.ieps) * factorOf(taxes.iva))

// Costo de la línea desde el capturado, salvo que se haya ajustado a mano
const applyTaxes = (line, taxes) => {
  if (line.manual) return line
  const unitCost = line.capturedCost === '' ? '' : String(withTaxes(Number(line.capturedCost), taxes))
  return { ...line, unitCost }
}

// Termina la captura de una línea que se escribió con un impuesto encendido
export const settleLine = (line, taxes) => {
  if (!line.pending) return line
  return applyTaxes({ ...line, pending: false, capturedCost: line.unitCost }, taxes)
}

// Enciende, apaga o cambia el porcentaje de un impuesto: todas las líneas se
// recalculan desde su costo capturado
export const retaxLines = (lines, previousTaxes, nextTaxes) =>
  lines.map(l => applyTaxes(settleLine(l, previousTaxes), nextTaxes))

// Los costos vuelven al capturado, sin impuestos ni ajustes a mano
export const resetLines = (lines) => lines.map(l => {
  const capturedCost = l.pending ? l.unitCost : l.capturedCost
  return { ...l, pending: false, manual: false, capturedCost, unitCost: capturedCost }
})

// Se escribe en el costo de la línea
export const editCost = (line, value, taxes) => {
  if (line.manual) return { ...line, unitCost: value }
  if (!hasTaxes(taxes)) return { ...line, unitCost: value, capturedCost: value }
  if (line.pending || line.capturedCost === '') return { ...line, unitCost: value, pending: true }
  return { ...line, unitCost: value, manual: true }
}

// ─── Líneas ──────────────────────────────────────────────────────────────────

// Un producto o una variante solo va en una línea (spec 14, requisito 3)
export const lineKey = (productId, variantId) => `${productId}:${variantId ?? 0}`

// Producto de GET /purchases/products, o una de sus variantes, en un renglón
const toProduct = (product, variant) => ({
  key:          lineKey(product.product_id, variant?.variant_id),
  productId:    product.product_id,
  variantId:    variant?.variant_id ?? null,
  name:         product.name,
  variantLabel: variant?.label ?? null,
  sku:          variant?.sku ?? product.sku,
  uom:          product.uom,
  currentCost:  product.purchase_price,
})

// Agrega el producto (o la variante) a la compra; si ya está, suma 1 a su
// cantidad en lugar de repetir la línea. El costo empieza vacío: el actual
// puede incluir impuestos y los botones los sumarían otra vez.
export const addLine = (lines, product, variant = null) => {
  const key = lineKey(product.product_id, variant?.variant_id)
  const existing = lines.find(l => l.key === key)
  if (!existing) {
    return [...lines, {
      ...toProduct(product, variant),
      quantity: '1', gift: '', capturedCost: '', unitCost: '', pending: false, manual: false,
    }]
  }
  return lines.map(l => (l.key === key ? { ...l, quantity: String(round3((Number(l.quantity) || 0) + 1)) } : l))
}

// Cómo se calcula el costo de una línea:
//  - 'paid': tiene piezas pagadas, así que lleva costo;
//  - 'shared': solo regalo, de otra variante de un producto pagado: reparten
//    el costo entre todas las piezas;
//  - 'current': solo regalo de un producto que no se paga: entra a su costo
//    actual;
//  - 'missing': como el anterior, pero el producto no tiene costo y lo pide.
export const costMode = (line, lines) => {
  if (isPositive(line.quantity) || !isPositive(line.gift)) return 'paid'
  if (lines.some(l => l.productId === line.productId && isPositive(l.quantity))) return 'shared'
  return line.currentCost > 0 ? 'current' : 'missing'
}

// Lo pagado en la línea, sin redondear; null si falta la cantidad o el costo
const lineAmount = (line, lines, taxes) => {
  if (costMode(line, lines) !== 'paid') return 0
  const { unitCost } = settleLine(line, taxes)
  if (!isPositive(line.quantity) || !isPositive(unitCost)) return null
  return Number(line.quantity) * Number(unitCost)
}

export const lineSubtotal = (line, lines, taxes) => {
  const amount = lineAmount(line, lines, taxes)
  return amount === null ? null : round2(amount)
}

export const lineLabel = (line) => (line.variantLabel ? `${line.name} (${line.variantLabel})` : line.name)

// ─── Cambios y devoluciones ──────────────────────────────────────────────────

const addRow = (rows, product, variant, extra) => {
  const row = toProduct(product, variant)
  return rows.some(r => r.key === row.key) ? rows : [...rows, { ...row, quantity: '1', ...extra }]
}

// received null: entra el mismo producto. Cada renglón lleva su propio id,
// porque un producto puede salir por dos distintos
export const addExchange = (exchanges, product, variant = null) => {
  const id = exchanges.reduce((max, e) => Math.max(max, e.id), 0) + 1
  return [...exchanges, { ...toProduct(product, variant), id, quantity: '1', received: null }]
}

export const receivedProduct = (product, variant = null) => toProduct(product, variant)

export const addReturn = (returns, product, variant = null) => addRow(returns, product, variant, { amount: '' })

// ─── Total ───────────────────────────────────────────────────────────────────

const amountOf = (value) => (isPositive(value) ? Number(value) : 0)

// Resumen de la compra contra la nota (spec 18, requisitos 19–21).
// adjustmentType: 'rounding' se guarda solo y 'difference' pide confirmar.
export const purchaseSummary = ({ lines, taxes, discount, returns, supplierTotal }) => {
  const paid     = lines.reduce((sum, l) => sum + (lineAmount(l, lines, taxes) ?? 0), 0)
  const credits  = returns.reduce((sum, r) => sum + amountOf(r.amount), 0)
  const calculated = round2(paid - amountOf(discount.amount) - credits)
  const hasNote    = isPositive(supplierTotal)
  const difference = hasNote ? round2(Number(supplierTotal) - calculated) : 0
  let adjustmentType = null
  if (difference !== 0) adjustmentType = Math.abs(difference) <= ROUNDING_LIMIT ? 'rounding' : 'difference'
  return {
    subtotal: round2(paid),
    discount: amountOf(discount.amount),
    credits:  round2(credits),
    calculated,
    hasNote,
    difference,
    adjustmentType,
    total: hasNote ? Number(supplierTotal) : calculated,
  }
}

// ─── Validación ──────────────────────────────────────────────────────────────

const linesError = (lines, taxes) => {
  if (lines.length === 0) return 'Agrega al menos un producto a la compra'
  if (lines.length > MAX_LINES) return `La compra no puede tener más de ${MAX_LINES} productos`
  for (const [i, line] of lines.entries()) {
    const label = `Línea ${i + 1}`
    if (!isPositive(line.quantity) && !isPositive(line.gift)) return `${label}: la cantidad debe ser mayor a 0`
    const mode = costMode(line, lines)
    if ((mode === 'paid' || mode === 'missing') && !isPositive(settleLine(line, taxes).unitCost)) {
      return `${label}: el costo unitario debe ser mayor a 0`
    }
  }
  if (!lines.some(l => isPositive(l.quantity))) return 'La compra debe tener al menos un producto pagado'
  return null
}

// Mensaje del primer problema, o null si se puede mandar. El backend vuelve a
// validar todo.
export const purchaseError = (note) => {
  const { lines, taxes, discount, exchanges, returns } = note
  const message = linesError(lines, taxes) ?? taxesError(taxes)
  if (message) return message

  for (const [i, e] of exchanges.entries()) {
    if (!isPositive(e.quantity)) return `Cambio ${i + 1}: la cantidad debe ser mayor a 0`
  }
  for (const [i, r] of returns.entries()) {
    if (!isPositive(r.quantity)) return `Devolución ${i + 1}: la cantidad debe ser mayor a 0`
    if (!isPositive(r.amount))   return `Devolución ${i + 1}: el monto acreditado debe ser mayor a 0`
  }
  if (isPositive(discount.amount) && !discount.concept.trim()) return 'Escribe el concepto del descuento'

  const summary = purchaseSummary(note)
  if (summary.calculated <= 0) {
    return 'El total de la compra debe ser mayor a 0: revisa el descuento y las devoluciones'
  }
  if (summary.adjustmentType === 'difference' && !note.confirmed) {
    return 'Revisa la diferencia contra la nota y confírmala para guardar'
  }
  return null
}

// ─── Envío ───────────────────────────────────────────────────────────────────

const toItem = (line, lines, taxes) => {
  const { unitCost, capturedCost } = settleLine(line, taxes)
  const item = {
    product_id:    line.productId,
    variant_id:    line.variantId,
    quantity:      Number(line.quantity) || 0,
    gift_quantity: Number(line.gift) || 0,
  }
  // Un regalo con costo actual, o que reparte el de otra variante, no manda el suyo
  if (['shared', 'current'].includes(costMode(line, lines))) return item
  return { ...item, unit_cost: Number(unitCost), captured_cost: Number(capturedCost || unitCost) }
}

// FormData para POST /purchases. fields: el encabezado; note: líneas,
// impuestos, descuento, cambios, devoluciones y total según la nota. Los
// campos vacíos no se mandan y los renglones van como JSON.
export const buildPurchaseFormData = (fields, note, receipt) => {
  const { lines, taxes, discount, exchanges, returns, supplierTotal } = note
  const hasDiscount = isPositive(discount.amount)
  const { adjustmentType } = purchaseSummary(note)
  const all = {
    ...fields,
    ieps_rate:          taxes.ieps.on ? taxes.ieps.rate : '',
    iva_rate:           taxes.iva.on ? taxes.iva.rate : '',
    discount_amount:    hasDiscount ? discount.amount : '',
    discount_concept:   hasDiscount ? discount.concept.trim() : '',
    supplier_total:     supplierTotal,
    confirm_difference: adjustmentType === 'difference' && note.confirmed,
  }

  const form = new FormData()
  Object.entries(all).forEach(([key, value]) => {
    if (value === null || value === undefined || value === '' || value === false) return
    form.append(key, String(value))
  })
  form.append('items', JSON.stringify(lines.map(l => toItem(l, lines, taxes))))
  if (exchanges.length > 0) {
    form.append('exchanges', JSON.stringify(exchanges.map(e => ({
      product_id: e.productId,
      variant_id: e.variantId,
      quantity:   Number(e.quantity),
      ...(e.received && { received_product_id: e.received.productId, received_variant_id: e.received.variantId }),
    }))))
  }
  if (returns.length > 0) {
    form.append('returns', JSON.stringify(returns.map(r => ({
      product_id:      r.productId,
      variant_id:      r.variantId,
      quantity:        Number(r.quantity),
      credited_amount: Number(r.amount),
    }))))
  }
  if (receipt) form.append('receipt', receipt)
  return form
}

export const openPurchaseReceipt = (purchaseId) => openRecordReceipt('purchases', purchaseId)

export const downloadPurchaseReceipt = (purchaseId, fileName) =>
  downloadRecordReceipt('purchases', purchaseId, fileName || `comprobante-compra-${purchaseId}`)
