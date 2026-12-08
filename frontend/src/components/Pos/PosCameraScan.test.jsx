// src/components/Pos/PosCameraScan.test.jsx
// Escáner con cámara en la venta del POS (spec 17, T2): modo continuo, con
// las mismas reglas que Enter. Si el producto está agotado o el SKU es de un
// producto variable, la vista se cierra y el POS sigue como con Enter.
import { act, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import api from '../../services/api'
import { scanCode, scanMode } from '../Common/scanner/CameraScanButton'
import POS from './Pos'

vi.mock('../../services/api', () => ({ default: { get: vi.fn(), post: vi.fn() } }))
vi.mock('../Common/scanner/CameraScanButton')
vi.mock('../Common/BranchGate', () => ({ default: ({ children }) => children }))
vi.mock('./UserMenu', () => ({ default: () => null }))

const addItem = vi.fn()
let cartItems = []
vi.mock('../../context/PosContext', () => ({
  PosContextProvider: ({ children }) => children,
  usePos: () => ({
    isRegisterOpen: true,
    activeRegister: { name: 'Caja 1' },
    branchId: 1,
    cart: { id: 1, label: 'Carrito 1', items: cartItems, customerId: 1, discount: { type: '$', amount: 0, applied: 0 }, note: '' },
    subtotal: 0,
    total: 0,
    visibleCategories: [],
    stockVersion: 0,
    suspendedCarts: [],
    addItem,
    removeItem: vi.fn(), updateQty: vi.fn(), updatePrice: vi.fn(), setNote: vi.fn(),
    setDiscount: vi.fn(), removeDiscount: vi.fn(), clearCart: vi.fn(),
    suspendCart: vi.fn(), resumeCart: vi.fn(), discardSuspended: vi.fn(),
  }),
}))

const SODA = {
  product_id: 20, name: 'Coca-Cola 600 ml', sku: 'COC-600', image: null,
  is_variable: false, total_stock: 30, variants: [],
}
const EMPTY = {
  product_id: 21, name: 'Agua mineral', sku: 'AGU-1', image: null,
  is_variable: false, total_stock: 0, variants: [],
}
const SHIRT = {
  product_id: 30, name: 'Playera básica', sku: 'PLY', image: null, is_variable: true, total_stock: 10,
  variants: [
    { variant_id: 301, label: 'CH', sku: 'PLY-CH', quantity: 4 },
    { variant_id: 302, label: 'M',  sku: 'PLY-M',  quantity: 6 },
  ],
}
const PRICES = [
  { product_id: 20, sale_price: 18 },
  { product_id: 21, sale_price: 10 },
  { product_id: 30, sale_price: 120 },
]

let mobile
const scan = async (code) => {
  let result
  await act(async () => { result = await scanCode(code) })
  return result
}

beforeEach(() => {
  mobile = true
  addItem.mockReset()
  cartItems = []
  window.matchMedia = vi.fn(() => ({ matches: mobile, addEventListener: vi.fn(), removeEventListener: vi.fn() }))
  api.get.mockReset()
  api.get.mockImplementation((url) => Promise.resolve({
    data: url === 'products'
      ? { data: PRICES }
      : { data: [SODA, EMPTY, SHIRT], pagination: { total: 3, page: 1, totalPages: 1 } },
  }))
})

const renderPos = async () => {
  render(<POS />)
  await act(async () => {})
}

describe('POS camera scan', () => {
  it('uses the continuous mode', async () => {
    await renderPos()
    expect(screen.getByRole('button', { name: 'Escanear con la cámara' })).toBeInTheDocument()
    expect(scanMode()).toBe(true)
  })

  it('adds a simple product with its price and keeps the camera open', async () => {
    await renderPos()
    expect(await scan('COC-600')).toEqual({ message: 'Agregado: Coca-Cola 600 ml', tone: 'success' })
    expect(addItem).toHaveBeenCalledWith(expect.objectContaining({
      product_id: 20, variant_id: null, unit_price: 18, stock: 30,
    }))
  })

  it('adds a variant by its SKU', async () => {
    await renderPos()
    expect(await scan('PLY-M')).toEqual({ message: 'Agregado: Playera básica — M', tone: 'success' })
    expect(addItem).toHaveBeenCalledWith(expect.objectContaining({
      product_id: 30, variant_id: 302, name: 'Playera básica — M', unit_price: 120,
    }))
  })

  it('warns without adding when the cart already has all the stock', async () => {
    cartItems = [{ product_id: 20, variant_id: null, name: 'Coca-Cola 600 ml', quantity: 30, stock: 30 }]
    await renderPos()
    expect(await scan('COC-600')).toEqual({ message: 'No hay más existencias de Coca-Cola 600 ml', tone: 'error' })
    expect(addItem).not.toHaveBeenCalled()
  })

  it('adds again while the cart has less than the stock', async () => {
    cartItems = [{ product_id: 20, variant_id: null, name: 'Coca-Cola 600 ml', quantity: 2, stock: 30 }]
    await renderPos()
    expect(await scan('COC-600')).toEqual({ message: 'Agregado: Coca-Cola 600 ml', tone: 'success' })
    expect(addItem).toHaveBeenCalledTimes(1)
  })

  it('warns and keeps reading when no SKU matches exactly', async () => {
    await renderPos()
    expect(await scan('999')).toEqual({ message: 'No se encontró un producto con el código «999»', tone: 'error' })
    expect(addItem).not.toHaveBeenCalled()
  })

  it('closes the camera and opens the out-of-stock modal for a product without stock', async () => {
    await renderPos()
    expect(await scan('AGU-1')).toEqual({ close: true })
    expect(addItem).not.toHaveBeenCalled()
    expect(document.body).toHaveTextContent('Agua mineral')
    expect(document.querySelector('.pos-overlay')).toBeInTheDocument()
  })

  it('closes the camera and lists the variants on mobile for the SKU of a variable product', async () => {
    await renderPos()
    expect(await scan('PLY')).toEqual({ close: true })
    expect(addItem).not.toHaveBeenCalled()
    expect(screen.getByPlaceholderText('Buscar o escanear código de barras...')).toHaveValue('PLY')
    const dropdown = document.querySelector('.pos-search-dropdown')
    expect(dropdown).toHaveTextContent('CH')
    expect(dropdown).toHaveTextContent('M')
  })
})
