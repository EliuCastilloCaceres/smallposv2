// src/components/Purchases/PurchaseLines.test.jsx
// Escáner con cámara en las líneas de una compra (spec 17, T2): modo
// continuo, con las mismas reglas que Enter. Sirve para Compras y para la
// compra desde el POS, que usan el mismo formulario.
import { act, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import api from '../../services/api'
import { scanCode, scanMode } from '../Common/scanner/CameraScanButton'
import PurchaseLines from './PurchaseLines'
import { INITIAL_TAXES } from './purchaseForm'

vi.mock('../../services/api', () => ({ default: { get: vi.fn() } }))
vi.mock('../Common/scanner/CameraScanButton')

const SODA = {
  product_id: 20, name: 'Coca-Cola 600 ml', sku: 'COC-600', uom: 'pza', purchase_price: 12.5,
  is_variable: false, stock: 30, variants: [],
}
const SHIRT = {
  product_id: 30, name: 'Playera básica', sku: 'PLY', uom: 'pza', purchase_price: 50, is_variable: true, stock: null,
  variants: [
    { variant_id: 301, label: 'CH', sku: 'PLY-CH', stock: 4 },
    { variant_id: 302, label: 'M',  sku: 'PLY-M',  stock: 6 },
  ],
}

const Harness = () => {
  const [lines, setLines] = useState([])
  return <PurchaseLines branchId={1} lines={lines} taxes={INITIAL_TAXES} onChange={setLines} />
}

const scan = async (code) => {
  let result
  await act(async () => { result = await scanCode(code) })
  return result
}

beforeEach(() => {
  api.get.mockReset()
  // La búsqueda devuelve los dos productos; la coincidencia exacta de SKU
  // la decide la pantalla
  api.get.mockResolvedValue({ data: { data: [SODA, SHIRT] } })
})

describe('PurchaseLines camera scan', () => {
  it('uses the continuous mode', () => {
    render(<Harness />)
    expect(screen.getByRole('button', { name: 'Escanear con la cámara' })).toBeInTheDocument()
    expect(scanMode()).toBe(true)
  })

  it('adds a simple product and keeps the camera open', async () => {
    render(<Harness />)
    const result = await scan('COC-600')
    expect(result).toEqual({ message: 'Agregado: Coca-Cola 600 ml', tone: 'success' })
    expect(screen.getByRole('list', { name: 'Productos de la compra' })).toHaveTextContent('Coca-Cola 600 ml')
  })

  it('adds 1 to the quantity when the product is scanned again', async () => {
    render(<Harness />)
    await scan('COC-600')
    await scan('COC-600')
    expect(screen.getAllByLabelText(/^Cantidad de/)).toHaveLength(1)
    expect(screen.getByLabelText('Cantidad de Coca-Cola 600 ml')).toHaveValue(2)
  })

  it('adds a variant by its SKU', async () => {
    render(<Harness />)
    const result = await scan('PLY-M')
    expect(result).toEqual({ message: 'Agregado: Playera básica · M', tone: 'success' })
    expect(screen.getByRole('list', { name: 'Productos de la compra' })).toHaveTextContent('Playera básica (M)')
  })

  it('warns and keeps reading when no SKU matches exactly', async () => {
    render(<Harness />)
    const result = await scan('999')
    expect(result).toEqual({ message: 'No se encontró un producto con el código «999»', tone: 'error' })
    expect(screen.queryByRole('list', { name: 'Productos de la compra' })).not.toBeInTheDocument()
  })

  it('closes the camera and shows the variants for the SKU of a variable product', async () => {
    render(<Harness />)
    const result = await scan('PLY')
    expect(result).toEqual({ close: true })
    expect(screen.getByLabelText('Buscar producto')).toHaveValue('PLY')
    const options = screen.getAllByRole('option')
    expect(options).toHaveLength(2)
    expect(options[0]).toHaveTextContent('CH')
    expect(options[1]).toHaveTextContent('M')
  })
})
