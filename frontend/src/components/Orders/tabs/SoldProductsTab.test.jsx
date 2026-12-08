// src/components/Orders/tabs/SoldProductsTab.test.jsx
// Escáner con cámara en el buscador de Productos vendidos (spec 17, T3): una
// lectura, y el código se busca de inmediato.
import { act, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import api from '../../../services/api'
import { scanCode, scanMode } from '../../Common/scanner/CameraScanButton'
import SoldProductsTab from './SoldProductsTab'

vi.mock('../../../services/api', () => ({ default: { get: vi.fn() } }))
vi.mock('../../../context/UserContext', () => ({ useUser: () => ({ isCentralAdmin: false }) }))
vi.mock('../../Common/scanner/CameraScanButton')

const soldParams = () => {
  const url = api.get.mock.calls.map(([u]) => u).filter(u => u.startsWith('orders/sold-products?')).at(-1)
  return new URLSearchParams(url.split('?')[1])
}

beforeEach(() => {
  api.get.mockReset()
  api.get.mockImplementation((url) => Promise.resolve({
    data: url.startsWith('orders/sold-products')
      ? { data: [], pagination: { total: 0, page: 1, totalPages: 1 }, totals: { total_items: 0, total_amount: 0 } }
      : { data: [] },
  }))
})

const renderTab = async () => {
  render(<SoldProductsTab />)
  await act(async () => {})
}

describe('SoldProductsTab camera scan', () => {
  it('uses the single-read mode', async () => {
    await renderTab()
    expect(screen.getByRole('button', { name: 'Escanear con la cámara' })).toBeInTheDocument()
    expect(scanMode()).toBe(false)
  })

  it('writes the code in the search box and searches right away', async () => {
    await renderTab()
    await act(async () => { await scanCode('7501055300') })
    expect(screen.getByPlaceholderText('Buscar por nombre o SKU...')).toHaveValue('7501055300')
    expect(soldParams().get('search')).toBe('7501055300')
    expect(soldParams().get('page')).toBe('1')
  })
})
