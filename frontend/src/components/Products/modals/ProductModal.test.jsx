// src/components/Products/modals/ProductModal.test.jsx
// El margen en vivo del formulario usa la fórmula compartida (spec 06, T2).
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import api from '../../../services/api'
import { scanCode, scanMode } from '../../Common/scanner/CameraScanButton'
import ProductModal from './ProductModal'

// imageUrl.js lee api.defaults.baseURL al importarse
vi.mock('../../../services/api', () => ({ default: { get: vi.fn(), post: vi.fn(), put: vi.fn(), defaults: { baseURL: '/api' } } }))
vi.mock('../../Common/scanner/CameraScanButton')

const renderForm = (purchasePrice, salePrice) => {
  render(<ProductModal product={null} categories={[]} providers={[]} onSaved={() => {}} onClose={() => {}} />)
  fireEvent.change(screen.getByLabelText(/Precio de compra/), { target: { value: purchasePrice } })
  fireEvent.change(screen.getByLabelText(/Precio de venta/), { target: { value: salePrice } })
}

const marginBox = () => screen.queryByText(/^Margen:/)?.closest('.prd-margin') ?? null

describe('ProductModal live margin', () => {
  it('shows the shared margin, rounded without floating point drift, with its level', () => {
    renderForm('87.65', '100')

    expect(marginBox()).toHaveTextContent('Margen: 12.4%')
    expect(marginBox()).toHaveTextContent('Margen bajo')
  })

  it('keeps the loss warning for a negative margin', () => {
    renderForm('112.5', '100')

    expect(marginBox()).toHaveTextContent('Margen: -12.5%')
    expect(marginBox()).toHaveTextContent('Vendiendo a pérdida')
  })

  it('hides the margin without cost or without sale price', () => {
    renderForm('0', '100')
    expect(marginBox()).toBeNull()

    fireEvent.change(screen.getByLabelText(/Precio de compra/), { target: { value: '10' } })
    fireEvent.change(screen.getByLabelText(/Precio de venta/), { target: { value: '' } })
    expect(marginBox()).toBeNull()
  })
})

// Escáner con cámara en los campos SKU (spec 17, T4): una lectura; el código
// reemplaza lo que tuviera el campo, que se queda con el foco, y se guarda.
describe('ProductModal camera scan of SKU fields', () => {
  const PRODUCT_LABEL = 'Escanear el SKU con la cámara'
  const variantLabel = (n) => `Escanear el SKU de la variante ${n} con la cámara`

  const scan = async (code, label) => {
    await act(async () => { await scanCode(code, label) })
  }

  const sentForm = (call) => Object.fromEntries(call[1].entries())

  beforeEach(() => {
    api.get.mockReset()
    api.post.mockReset()
    api.put.mockReset()
    api.post.mockResolvedValue({ data: { data: { product_id: 9 } } })
    api.put.mockResolvedValue({ data: { data: { product_id: 9 } } })
  })

  it('shows a single-read button on the product SKU and on each variant SKU', () => {
    render(<ProductModal product={null} categories={[]} providers={[]} branchId={1} onSaved={vi.fn()} onClose={vi.fn()} />)
    expect(screen.getByRole('button', { name: PRODUCT_LABEL })).toBeInTheDocument()
    expect(scanMode(PRODUCT_LABEL)).toBe(false)

    fireEvent.click(screen.getByRole('checkbox'))
    expect(screen.getByRole('button', { name: variantLabel(1) })).toBeInTheDocument()
    expect(scanMode(variantLabel(1))).toBe(false)
  })

  it('creates a product with the scanned SKUs, replacing what the fields had', async () => {
    const onSaved = vi.fn()
    render(<ProductModal product={null} categories={[]} providers={[]} branchId={1} onSaved={onSaved} onClose={vi.fn()} />)
    fireEvent.change(screen.getByLabelText(/Nombre/), { target: { value: 'Playera' } })
    fireEvent.change(screen.getByLabelText('SKU'), { target: { value: 'escrito' } })
    fireEvent.change(screen.getByLabelText(/Precio de compra/), { target: { value: '50' } })
    fireEvent.change(screen.getByLabelText(/Precio de venta/), { target: { value: '100' } })

    await scan('7501000111', PRODUCT_LABEL)
    expect(screen.getByLabelText('SKU')).toHaveValue('7501000111')
    await waitFor(() => expect(screen.getByLabelText('SKU')).toHaveFocus())

    fireEvent.click(screen.getByRole('checkbox'))
    fireEvent.change(screen.getByPlaceholderText('Talla S, Color Rojo...'), { target: { value: 'CH' } })
    await scan('7501000222', variantLabel(1))
    expect(screen.getByPlaceholderText('SKU-S')).toHaveValue('7501000222')
    await waitFor(() => expect(screen.getByPlaceholderText('SKU-S')).toHaveFocus())

    fireEvent.click(screen.getByRole('button', { name: /Crear producto/ }))
    await waitFor(() => expect(api.post).toHaveBeenCalled())
    const sent = sentForm(api.post.mock.calls[0])
    expect(sent.sku).toBe('7501000111')
    expect(JSON.parse(sent.variants)).toEqual([{ label: 'CH', sku: '7501000222', stock: 0 }])
    expect(onSaved).toHaveBeenCalled()
  })

  it('replaces the SKUs when editing a product', async () => {
    api.get.mockResolvedValue({ data: { data: [{ variant_id: 41, label: 'M', sku: 'VIEJO-M', stock: 3 }] } })
    const product = {
      product_id: 9, name: 'Playera', sku: 'VIEJO', is_variable: 1, purchase_price: 50, sale_price: 100, uom: 'pza',
    }
    render(<ProductModal product={product} categories={[]} providers={[]} branchId={1} onSaved={vi.fn()} onClose={vi.fn()} />)
    await screen.findByDisplayValue('VIEJO-M')

    await scan('7501000333', PRODUCT_LABEL)
    await scan('7501000444', variantLabel(1))
    expect(screen.getByLabelText('SKU')).toHaveValue('7501000333')
    expect(screen.getByDisplayValue('7501000444')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /Guardar cambios/ }))
    await waitFor(() => expect(api.put).toHaveBeenCalled())
    const sent = sentForm(api.put.mock.calls[0])
    expect(sent.sku).toBe('7501000333')
    expect(JSON.parse(sent.variants)).toEqual([{ variant_id: 41, label: 'M', sku: '7501000444', stock: 3 }])
  })
})

// El costo se guarda con 6 decimales (spec 18, requisito 13)
describe('ProductModal cost with decimals', () => {
  const PRODUCT = { product_id: 9, name: 'Limonada', sku: 'LIM', purchase_price: 15.662222, sale_price: 25, uom: 'pza', is_variable: false }
  const sent = () => Object.fromEntries(api.put.mock.calls.at(-1)[1].entries())

  beforeEach(() => {
    api.put.mockReset()
    api.put.mockResolvedValue({ data: { data: PRODUCT } })
    render(<ProductModal product={PRODUCT} categories={[]} providers={[]} branchId={1} onSaved={vi.fn()} onClose={vi.fn()} />)
  })

  const save = async () => {
    fireEvent.click(screen.getByRole('button', { name: /Guardar/ }))
    await waitFor(() => expect(api.put).toHaveBeenCalled())
  }

  it('shows it with 2 decimals and does not send it when only another field changes', async () => {
    expect(screen.getByLabelText(/Precio de compra/)).toHaveValue(15.66)
    fireEvent.change(screen.getByLabelText(/Precio de venta/), { target: { value: '30' } })
    await save()

    expect(sent()).toMatchObject({ sale_price: '30' })
    expect(sent()).not.toHaveProperty('purchase_price')
  })

  it('sends it when it is edited', async () => {
    fireEvent.change(screen.getByLabelText(/Precio de compra/), { target: { value: '16' } })
    await save()

    expect(sent()).toMatchObject({ purchase_price: '16' })
  })
})
