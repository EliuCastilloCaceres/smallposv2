import { describe, expect, it } from 'vitest'
import { findSkuMatch, scanAdded, scanNotFound } from './skuMatch'

const simple   = { product_id: 1, is_variable: false, sku: '7501000111', name: 'Refresco' }
const variable = {
  product_id: 2, is_variable: true, sku: 'PLAYERA', name: 'Playera',
  variants: [{ variant_id: 10, label: 'CH', sku: 'PLAY-CH' }, { variant_id: 11, label: 'M', sku: 'PLAY-M' }],
}
const products = [simple, variable]

describe('findSkuMatch', () => {
  it('matches the SKU of a simple product', () => {
    expect(findSkuMatch(products, '7501000111')).toEqual({ kind: 'item', product: simple, variant: null })
  })

  it('matches the SKU of a variant', () => {
    expect(findSkuMatch(products, 'PLAY-M')).toEqual({ kind: 'item', product: variable, variant: variable.variants[1] })
  })

  it('matches the SKU of a variable product as a parent', () => {
    expect(findSkuMatch(products, 'playera')).toEqual({ kind: 'parent', product: variable, variant: null })
  })

  it('ignores case and surrounding spaces', () => {
    expect(findSkuMatch(products, '  play-ch ')?.variant?.variant_id).toBe(10)
  })

  it('returns null without an exact match', () => {
    expect(findSkuMatch(products, '7501')).toBeNull()
    expect(findSkuMatch(products, '')).toBeNull()
    expect(findSkuMatch(null, 'X')).toBeNull()
  })
})

describe('scan notices', () => {
  it('builds the not-found and added messages', () => {
    expect(scanNotFound('123')).toEqual({ message: 'No se encontró un producto con el código «123»', tone: 'error' })
    expect(scanAdded('Refresco')).toEqual({ message: 'Agregado: Refresco', tone: 'success' })
  })
})
