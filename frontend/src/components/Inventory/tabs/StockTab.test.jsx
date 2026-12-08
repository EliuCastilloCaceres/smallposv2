// src/components/Inventory/tabs/StockTab.test.jsx
// Escáner con cámara en el buscador de Stock (spec 17, T3): una lectura, y el
// código se busca de inmediato.
import { act, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import api from '../../../services/api'
import { scanCode, scanMode } from '../../Common/scanner/CameraScanButton'
import StockTab from './StockTab'

vi.mock('../../../services/api', () => ({ default: { get: vi.fn(), post: vi.fn() } }))
vi.mock('../../../context/UserContext', () => ({ useUser: () => ({ user: { user_id: 1 } }) }))
vi.mock('../../../context/BranchContext', () => ({ useBranch: () => ({ selectedBranch: { branch_id: 1 } }) }))
vi.mock('../../Common/scanner/CameraScanButton')

const stockParams = () => {
  const url = api.get.mock.calls.map(([u]) => u).filter(u => u.startsWith('inventory/stock?')).at(-1)
  return new URLSearchParams(url.split('?')[1])
}

beforeEach(() => {
  api.get.mockReset()
  api.get.mockImplementation((url) => Promise.resolve({
    data: url.startsWith('inventory/stock')
      ? { data: [], pagination: { total: 0, page: 1, totalPages: 1 } }
      : { data: [] },
  }))
})

const renderTab = async () => {
  render(<StockTab canAdjust isAdmin={false} branchId={1} />)
  await act(async () => {})
}

describe('StockTab camera scan', () => {
  it('uses the single-read mode', async () => {
    await renderTab()
    expect(screen.getByRole('button', { name: 'Escanear con la cámara' })).toBeInTheDocument()
    expect(scanMode()).toBe(false)
  })

  it('writes the code in the search box and searches right away', async () => {
    await renderTab()
    await act(async () => { await scanCode('7501055300') })
    expect(screen.getByPlaceholderText('Buscar por nombre o SKU...')).toHaveValue('7501055300')
    expect(stockParams().get('search')).toBe('7501055300')
    expect(stockParams().get('page')).toBe('1')
    expect(stockParams().get('branch_id')).toBe('1')
  })
})
