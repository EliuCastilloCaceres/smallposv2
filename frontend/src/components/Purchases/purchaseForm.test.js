// src/components/Purchases/purchaseForm.test.js
// Cuentas del formulario de compra (spec 18, T2): impuestos sobre los costos,
// regalos y total contra la nota.
import { describe, expect, it } from 'vitest'
import {
  INITIAL_TAXES, addLine, costMode, editCost, lineSubtotal, purchaseError, purchaseSummary, resetLines,
  retaxLines, settleLine, withTaxes,
} from './purchaseForm'

const SODA  = { product_id: 20, name: 'Coca', sku: 'COC', uom: 'pza', purchase_price: 12.5 }
const WATER = { product_id: 21, name: 'Agua', sku: 'AGU', uom: 'pza', purchase_price: 0 }

const taxes = (ieps, iva, rates = {}) => ({
  ieps: { on: ieps, rate: rates.ieps ?? '8' }, iva: { on: iva, rate: rates.iva ?? '16' },
})
const NONE = INITIAL_TAXES
const BOTH = taxes(true, true)

const line = (overrides = {}) => ({ ...addLine([], SODA)[0], capturedCost: '20', unitCost: '20', ...overrides })
const note = (overrides = {}) => ({
  lines: [line()], taxes: NONE, discount: { amount: '', concept: '' }, exchanges: [], returns: [],
  supplierTotal: '', confirmed: false, ...overrides,
})

describe('taxes on the cost', () => {
  it('adds the IVA over the cost plus the IEPS: $20 gives 21.6 and 25.056', () => {
    expect([withTaxes(20, taxes(true, false)), withTaxes(20, BOTH), withTaxes(20, NONE)]).toEqual([21.6, 25.056, 20])
  })

  it('returns to the exact captured cost when the taxes are turned off', () => {
    const captured = line({ capturedCost: '12.37', unitCost: '12.37' })
    const [taxed]  = retaxLines([captured], NONE, BOTH)
    const [back]   = retaxLines([taxed], BOTH, NONE)

    expect(taxed.unitCost).toBe('15.497136')
    expect(back.unitCost).toBe('12.37')
  })

  it('takes the cost typed in a new line with the taxes on as captured, when it is settled', () => {
    const typing  = editCost(editCost(line({ capturedCost: '', unitCost: '' }), '2', BOTH), '20', BOTH)
    const settled = settleLine(typing, BOTH)

    expect(typing.unitCost).toBe('20')
    expect(settled).toMatchObject({ capturedCost: '20', unitCost: '25.056', manual: false, pending: false })
    // El subtotal ya los cuenta aunque no se haya salido del campo
    expect(lineSubtotal(typing, [typing], BOTH)).toBe(25.06)
  })

  it('keeps a cost adjusted by hand until it is reset', () => {
    const [taxed]  = retaxLines([line()], NONE, BOTH)
    const adjusted = editCost(taxed, '25', BOTH)
    const [off]    = retaxLines([adjusted], BOTH, NONE)

    expect(adjusted.manual).toBe(true)
    expect(off.unitCost).toBe('25')
    expect(resetLines([off])[0]).toMatchObject({ unitCost: '20', capturedCost: '20', manual: false })
  })

  it('resets a cost that was still being typed to what was typed', () => {
    const typing = editCost(line({ capturedCost: '', unitCost: '' }), '20', BOTH)
    expect(resetLines([typing])[0]).toMatchObject({ unitCost: '20', capturedCost: '20', pending: false })
  })

  it('rejects an invalid rate only when its tax is on', () => {
    expect(purchaseError(note({ taxes: taxes(false, false, { ieps: '' }) }))).toBeNull()
    expect(purchaseError(note({ taxes: taxes(true, false, { ieps: '' }) }))).toMatch(/El porcentaje de IEPS/)
    expect(purchaseError(note({ taxes: taxes(false, true, { iva: '101' }) }))).toMatch(/El porcentaje de IVA/)
  })
})

describe('gifts', () => {
  it('tells how a gift gets its cost', () => {
    const gift    = line({ quantity: '', gift: '6', unitCost: '', capturedCost: '' })
    const variant = { ...gift, key: '20:2', variantId: 2 }
    const water   = { ...gift, ...addLine([], WATER)[0], quantity: '0', gift: '6' }

    expect(costMode(line({ gift: '12' }), [])).toBe('paid')
    expect(costMode(variant, [line(), variant])).toBe('shared')
    expect(costMode(gift, [gift])).toBe('current')
    expect(costMode(water, [water])).toBe('missing')
  })

  it('does not add the gifts to the subtotal', () => {
    const l = line({ quantity: '24', gift: '12' })
    expect(lineSubtotal(l, [l], NONE)).toBe(480)
  })

  it('rejects a purchase with only gifts', () => {
    expect(purchaseError(note({ lines: [line({ quantity: '0', gift: '2' })] })))
      .toBe('La compra debe tener al menos un producto pagado')
  })
})

describe('purchaseSummary', () => {
  it('rounds only at the end', () => {
    const lines = [1, 2, 3].map(n => line({ key: String(n), productId: n, unitCost: '25.056', capturedCost: '25.056' }))
    expect(purchaseSummary(note({ lines })).total).toBe(75.17)
  })

  it('case C: adjusts $1,000.37 to a note of $1,000.00', () => {
    const lines = [line({ unitCost: '1000.37', capturedCost: '1000.37' })]
    expect(purchaseSummary(note({ lines, supplierTotal: '1000' }))).toMatchObject({
      calculated: 1000.37, difference: -0.37, adjustmentType: 'rounding', total: 1000,
    })
  })

  it('case D: subtracts the returns, and the discount', () => {
    const lines = [line({ quantity: '10' })]
    const returns = [{ quantity: '2', amount: '40' }]
    expect(purchaseSummary(note({ lines, returns })).total).toBe(160)
    expect(purchaseSummary(note({ lines, returns, discount: { amount: '10', concept: 'x' } })).total).toBe(150)
  })
})
