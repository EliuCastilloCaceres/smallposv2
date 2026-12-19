// Al guardar, el backend desactiva las variantes que no van en la lista: si no
// se cargaron las del producto, el formulario no deja guardar.
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import api from '../../../services/api'
import ProductModal from './ProductModal'

// imageUrl.js lee api.defaults.baseURL al importarse
vi.mock('../../../services/api', () => ({ default: { get: vi.fn(), put: vi.fn(), defaults: { baseURL: '/api' } } }))

const PRODUCT = {
  product_id: 12, name: 'Playera', sku: '', description: '', category_id: 1, provider_id: 1,
  purchase_price: '50', sale_price: '100', uom: 'pza', color: '', is_variable: 1, image: null,
}

const renderForm = () => render(
  <ProductModal product={PRODUCT} categories={[]} providers={[]} onSaved={() => {}} onClose={() => {}} />,
)
const label = (n) => screen.getAllByPlaceholderText(/Talla S/)[n - 1]
const type = (input, value) => fireEvent.change(input, { target: { value } })
const submit = () => fireEvent.submit(screen.getByRole('button', { name: 'Guardar cambios' }).closest('form'))

beforeEach(() => {
  Element.prototype.scrollTo = vi.fn()
  api.get.mockReset()
  api.put.mockReset()
  api.put.mockResolvedValue({ data: { data: PRODUCT } })
})

describe('ProductModal: saving variants', () => {
  it('sends the loaded variants with their id and the new one without it', async () => {
    api.get.mockResolvedValue({ data: { data: [{ variant_id: 1, label: 'S', sku: null }] } })
    renderForm()
    await waitFor(() => expect(label(1)).toHaveValue('S'))

    fireEvent.click(screen.getByRole('button', { name: 'Agregar variante' }))
    type(label(2), 'L')
    submit()

    await waitFor(() => expect(api.put).toHaveBeenCalledTimes(1))
    expect(JSON.parse(api.put.mock.calls[0][1].get('variants'))).toEqual([
      { variant_id: 1, label: 'S', sku: null, stock: 0 },
      { label: 'L', sku: null, stock: 0 },
    ])
  })

  it('if the variants could not be loaded, it says so and does not save', async () => {
    api.get.mockRejectedValue(new Error('network'))
    renderForm()
    expect(await screen.findByText(/No se pudieron cargar las variantes/)).toBeInTheDocument()

    type(label(1), 'L')
    submit()

    expect(await screen.findByText(/No se pudieron cargar las variantes/)).toBeInTheDocument()
    expect(api.put).not.toHaveBeenCalled()
  })

  it('while the variants are loading it does not save', async () => {
    api.get.mockReturnValue(new Promise(() => {}))
    renderForm()

    type(label(1), 'L')
    submit()

    expect(await screen.findByText(/aún se están cargando/)).toBeInTheDocument()
    expect(api.put).not.toHaveBeenCalled()
  })
})
