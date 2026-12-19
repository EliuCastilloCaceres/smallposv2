// src/components/Purchases/modals/PurchaseFormModal.notes.test.jsx
// La nota del proveedor en el formulario de compra, con la API simulada (spec
// 18, T4): impuestos, regalos, cambios, devoluciones, descuento y el total
// según la nota.
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import api from '../../../services/api'
import PurchaseFormModal from './PurchaseFormModal'

vi.mock('../../../services/api', () => ({ default: { get: vi.fn(), post: vi.fn() } }))

const money = (n) => n.toLocaleString('es-MX', { style: 'currency', currency: 'MXN' })

const OPTIONS = {
  payment_methods: [{ payment_method_id: 10, code: 'transfer', name: 'Transferencia' }],
  providers: [{ provider_id: 4, name: 'Pepsi' }],
  registers: [],
}
const product = (id, name, cost) => ({
  product_id: id, name, sku: `SKU-${id}`, uom: 'pza', purchase_price: cost, is_variable: false, stock: 30, variants: [],
})
const PRODUCTS = { coca: product(20, 'Coca', 18), fanta: product(22, 'Fanta', 15), agua: product(21, 'Agua', 0) }

const change = (label, value) => fireEvent.change(screen.getByLabelText(label), { target: { value } })
const click  = (name) => fireEvent.click(screen.getByRole('button', { name }))
const cost   = (name) => screen.getByLabelText(`Costo unitario de ${name}`)
const total  = () => screen.getByLabelText('Total a pagar')

const pick = async (key, searchLabel = 'Buscar producto') => {
  fireEvent.change(screen.getByLabelText(searchLabel), { target: { value: key } })
  fireEvent.click(await screen.findByRole('option', { name: new RegExp(PRODUCTS[key].name) }))
}

const addPaid = async (key, quantity, unitCost) => {
  await pick(key)
  change(`Cantidad de ${PRODUCTS[key].name}`, quantity)
  change(`Costo unitario de ${PRODUCTS[key].name}`, unitCost)
}

const submit = () => fireEvent.submit(screen.getByRole('dialog', { name: 'Nueva compra' }))

const sent = async () => {
  await waitFor(() => expect(api.post).toHaveBeenCalled())
  const fields = Object.fromEntries(api.post.mock.calls.at(-1)[1].entries())
  const parse = (key) => (fields[key] ? JSON.parse(fields[key]) : undefined)
  return { ...fields, items: parse('items'), exchanges: parse('exchanges'), returns: parse('returns') }
}

let onClose

beforeEach(() => {
  onClose = vi.fn()
  vi.clearAllMocks()
  api.post.mockResolvedValue({ data: { data: { purchase_id: 9 } } })
  api.get.mockImplementation((url, { params }) => Promise.resolve({ data: { data: [PRODUCTS[params.search]].filter(Boolean) } }))
  render(<PurchaseFormModal options={OPTIONS} isCentralAdmin={false} onSaved={vi.fn()} onClose={onClose} />)
  change(/Proveedor/, '4')
  change(/Método de pago/, '10')
})

describe('taxes', () => {
  it('adds and removes them on every line, and sends the rates with the captured cost', async () => {
    await addPaid('coca', '10', '20')
    await addPaid('fanta', '1', '10')

    click('IEPS %')
    expect([cost('Coca').value, cost('Fanta').value]).toEqual(['21.6', '10.8'])
    click('IVA %')
    expect(cost('Coca')).toHaveValue(25.056)
    click('IEPS %')
    expect(cost('Coca')).toHaveValue(23.2)
    click('IEPS %')

    submit()
    expect(await sent()).toMatchObject({
      ieps_rate: '8', iva_rate: '16',
      items: [
        { product_id: 20, quantity: 10, gift_quantity: 0, unit_cost: 25.056, captured_cost: 20 },
        { product_id: 22, unit_cost: 12.528, captured_cost: 10 },
      ],
    })
  })

  it('uses the edited percentage', async () => {
    await addPaid('coca', '1', '100')
    click('IEPS %')
    change('Porcentaje de IEPS', '26.5')
    expect(cost('Coca')).toHaveValue(126.5)
  })

  it('adds them to a line typed with the taxes on when leaving the field', async () => {
    click('IVA %')
    await addPaid('coca', '1', '20')
    expect(cost('Coca')).toHaveValue(20)
    fireEvent.blur(cost('Coca'))
    expect(cost('Coca')).toHaveValue(23.2)
    expect(screen.queryByText('Ajustado a mano')).not.toBeInTheDocument()
  })

  it('also adds them when it is saved without leaving the field', async () => {
    click('IVA %')
    await addPaid('coca', '1', '20')
    submit()
    expect((await sent()).items[0]).toMatchObject({ unit_cost: 23.2, captured_cost: 20 })
  })

  it('keeps a cost adjusted by hand until Restablecer', async () => {
    await addPaid('coca', '1', '20')
    click('IVA %')
    change('Costo unitario de Coca', '23')
    expect(screen.getByText('Ajustado a mano')).toBeInTheDocument()
    click('IEPS %')
    expect(cost('Coca')).toHaveValue(23)

    click('Restablecer')

    expect(cost('Coca')).toHaveValue(20)
    expect(screen.queryByText('Ajustado a mano')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'IVA %' })).toHaveAttribute('aria-pressed', 'false')
  })
})

describe('gifts', () => {
  it('sends the free pieces without adding them to the total', async () => {
    await addPaid('coca', '24', '20')
    change('Regalo de Coca', '12')

    expect(total()).toHaveTextContent(money(480))
    submit()
    expect((await sent()).items[0]).toMatchObject({ quantity: 24, gift_quantity: 12, unit_cost: 20 })
  })

  it('asks for no cost for another product that has one, and asks for it when it has none', async () => {
    await addPaid('coca', '1', '20')
    for (const key of ['fanta', 'agua']) {
      await pick(key)
      change(`Cantidad de ${PRODUCTS[key].name}`, '0')
      change(`Regalo de ${PRODUCTS[key].name}`, '6')
    }

    expect(screen.queryByLabelText('Costo unitario de Fanta')).not.toBeInTheDocument()
    expect(screen.getByText(`Regalo: entra a su costo actual, ${money(15)}.`)).toBeInTheDocument()
    submit()
    expect(await screen.findByRole('alert')).toHaveTextContent('Línea 3: el costo unitario debe ser mayor a 0')

    change('Costo unitario de Agua', '7')
    expect(total()).toHaveTextContent(money(20))
    submit()
    const { items } = await sent()
    expect(items[1]).toEqual({ product_id: 22, variant_id: null, quantity: 0, gift_quantity: 6 })
    expect(items[2]).toMatchObject({ quantity: 0, gift_quantity: 6, unit_cost: 7 })
  })
})

describe('exchanges, returns and discount', () => {
  it('sends an exchange for the same product and one for another', async () => {
    await addPaid('agua', '1', '20')
    await pick('coca', 'Buscar producto a cambiar')
    change('Cantidad a cambiar de Coca', '2')
    submit()
    expect((await sent()).exchanges).toEqual([{ product_id: 20, variant_id: null, quantity: 2 }])

    click('Entra otro producto')
    await pick('fanta', 'Producto que entra por Coca')
    expect(within(screen.getByRole('list', { name: 'Cambios de la compra' })).getByText(/Fanta/)).toBeInTheDocument()
    api.post.mockClear()
    submit()
    expect(await sent()).toMatchObject({
      exchanges: [{ product_id: 20, variant_id: null, quantity: 2, received_product_id: 22, received_variant_id: null }],
    })
    expect(total()).toHaveTextContent(money(20))
  })

  it('subtracts a return and a discount, and sends them', async () => {
    await addPaid('coca', '10', '20')
    await pick('coca', 'Buscar producto a devolver')
    change('Cantidad a devolver de Coca', '2')
    submit()
    expect(await screen.findByRole('alert')).toHaveTextContent('Devolución 1: el monto acreditado debe ser mayor a 0')

    change('Monto acreditado de Coca', '40')
    expect(total()).toHaveTextContent(money(160))
    change('Monto del descuento', '10')
    expect(total()).toHaveTextContent(money(150))
    submit()
    expect(await screen.findByRole('alert')).toHaveTextContent('Escribe el concepto del descuento')
    expect(api.post).not.toHaveBeenCalled()

    change('Concepto del descuento', ' Pronto pago ')
    submit()
    expect(await sent()).toMatchObject({
      discount_amount: '10', discount_concept: 'Pronto pago',
      returns: [{ product_id: 20, variant_id: null, quantity: 2, credited_amount: 40 }],
    })
  })
})

describe('total of the note', () => {
  it('adjusts up to $1.00 by itself', async () => {
    await addPaid('coca', '1', '1000.37')
    change(/Total según la nota/, '1000')

    expect(screen.getByText('Ajuste por redondeo')).toBeInTheDocument()
    expect(total()).toHaveTextContent(money(1000))
    submit()
    const fields = await sent()
    expect(fields.supplier_total).toBe('1000')
    expect(fields).not.toHaveProperty('confirm_difference')
  })

  it('asks to confirm a larger difference, and asks again when it changes', async () => {
    await addPaid('coca', '10', '20')
    change(/Total según la nota/, '190')
    expect(screen.getByText(/La diferencia contra la nota es de/)).toHaveTextContent(money(10))

    submit()
    expect(await screen.findByRole('alert')).toHaveTextContent('Revisa la diferencia contra la nota')

    fireEvent.click(screen.getByRole('checkbox', { name: /Revisé la captura/ }))
    change(/Total según la nota/, '180')
    expect(screen.getByRole('checkbox', { name: /Revisé la captura/ })).not.toBeChecked()
    expect(api.post).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('checkbox', { name: /Revisé la captura/ }))
    submit()
    expect(await sent()).toMatchObject({ supplier_total: '180', confirm_difference: 'true' })
  })
})

describe('protecting what was captured', () => {
  it('stays open on a click outside, and closes with its buttons', () => {
    fireEvent.click(document.querySelector('.pur-overlay'))
    expect(onClose).not.toHaveBeenCalled()

    click('Cerrar')
    click('Cancelar')
    expect(onClose).toHaveBeenCalledTimes(2)
  })
})
