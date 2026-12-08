// src/components/Inventory/modals/cameraScan.test.jsx
// Escáner con cámara en el ajuste masivo y en el traspaso (spec 17, T2):
// modo continuo, con las mismas reglas que Enter.
import { act, fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import api from '../../../services/api'
import { scanCode, scanMode } from '../../Common/scanner/CameraScanButton'
import BulkAdjustModal from './BulkAdjustModal'
import TransferModal from './TransferModal'

vi.mock('../../../services/api', () => ({ default: { get: vi.fn(), post: vi.fn() } }))
vi.mock('../../../context/BranchContext', () => ({ useBranch: () => ({ selectedBranch: { branch_id: 1 } }) }))
vi.mock('../../../context/UserContext', () => ({ useUser: () => ({ user: { user_id: 1, branch_id: 1 } }) }))
vi.mock('../../Common/scanner/CameraScanButton')

const SODA = {
  product_id: 20, name: 'Coca-Cola 600 ml', sku: 'COC-600', image: null,
  is_variable: false, total_stock: 30, variants: [],
}
const SHIRT = {
  product_id: 30, name: 'Playera básica', sku: 'PLY', image: null, is_variable: true, total_stock: 10,
  variants: [
    { variant_id: 301, label: 'CH', sku: 'PLY-CH', quantity: 4 },
    { variant_id: 302, label: 'M',  sku: 'PLY-M',  quantity: 6 },
  ],
}

const scan = async (code) => {
  let result
  await act(async () => { result = await scanCode(code) })
  return result
}

beforeEach(() => {
  api.get.mockReset()
  api.get.mockImplementation((url) => Promise.resolve({
    data: url.startsWith('inventory/stock') ? { data: [SODA, SHIRT] } : { data: [] },
  }))
})

const SCREENS = [
  {
    name: 'BulkAdjustModal',
    open: () => {
      render(<BulkAdjustModal onDone={vi.fn()} onClose={vi.fn()} />)
      fireEvent.click(screen.getByRole('button', { name: /Tabla editable/ }))
    },
  },
  {
    name: 'TransferModal',
    open: () => render(<TransferModal onSaved={vi.fn()} onClose={vi.fn()} />),
  },
]

describe.each(SCREENS)('$name camera scan', ({ open }) => {
  it('uses the continuous mode', () => {
    open()
    expect(screen.getByRole('button', { name: 'Escanear con la cámara' })).toBeInTheDocument()
    expect(scanMode()).toBe(true)
  })

  it('adds a simple product and keeps the camera open', async () => {
    open()
    expect(await scan('COC-600')).toEqual({ message: 'Agregado: Coca-Cola 600 ml', tone: 'success' })
    expect(screen.getByText('Coca-Cola 600 ml')).toBeInTheDocument()
    expect(api.get).toHaveBeenCalledWith('inventory/stock', { params: { search: 'COC-600', branch_id: 1, limit: 8 } })
  })

  it('adds a variant by its SKU', async () => {
    open()
    expect(await scan('PLY-CH')).toEqual({ message: 'Agregado: Playera básica — CH', tone: 'success' })
    expect(document.body).toHaveTextContent('Playera básica')
    expect(document.body).toHaveTextContent('PLY-CH')
  })

  it('does not add the same product twice', async () => {
    open()
    await scan('COC-600')
    expect(await scan('COC-600')).toEqual({ message: 'Ya está en la lista: Coca-Cola 600 ml', tone: 'success' })
    expect(screen.getAllByText('Coca-Cola 600 ml')).toHaveLength(1)
  })

  it('warns and keeps reading when no SKU matches exactly', async () => {
    open()
    expect(await scan('999')).toEqual({ message: 'No se encontró un producto con el código «999»', tone: 'error' })
    expect(screen.queryByText('Coca-Cola 600 ml')).not.toBeInTheDocument()
  })

  it('closes the camera and shows the variants for the SKU of a variable product', async () => {
    open()
    expect(await scan('PLY')).toEqual({ close: true })
    expect(screen.getByPlaceholderText('Buscar por nombre o SKU...')).toHaveValue('PLY')
    expect(document.body).toHaveTextContent('PLY-CH')
    expect(document.body).toHaveTextContent('PLY-M')
  })
})
