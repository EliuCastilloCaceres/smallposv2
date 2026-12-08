import { describe, expect, it } from 'vitest'
import { createScanConfirmer, frameValue, SCAN_FORMATS } from './scanConfirm'

describe('SCAN_FORMATS', () => {
  it('reads only CODE128, EAN-13, UPC-A, UPC-E and QR', () => {
    expect(SCAN_FORMATS).toEqual(['code_128', 'ean_13', 'upc_a', 'upc_e', 'qr_code'])
  })
})

describe('frameValue', () => {
  it('returns the code when the frame has exactly one', () => {
    expect(frameValue([{ rawValue: '7501000' }])).toBe('7501000')
    expect(frameValue([{ rawValue: '7501000' }, { rawValue: '7501000' }])).toBe('7501000')
  })

  it('returns null for an empty or ambiguous frame', () => {
    expect(frameValue([])).toBeNull()
    expect(frameValue(undefined)).toBeNull()
    expect(frameValue([{ rawValue: '' }])).toBeNull()
    expect(frameValue([{ rawValue: 'A' }, { rawValue: 'B' }])).toBeNull()
  })
})

describe('createScanConfirmer', () => {
  it('accepts a code only after 2 equal reads in a row', () => {
    const c = createScanConfirmer()
    expect(c.push('A', 0)).toBeNull()
    expect(c.push('A', 100)).toBe('A')
  })

  it('restarts the count on a different or empty read', () => {
    const c = createScanConfirmer()
    expect(c.push('A', 0)).toBeNull()
    expect(c.push('B', 100)).toBeNull()
    expect(c.push('A', 200)).toBeNull()
    expect(c.push(null, 300)).toBeNull()
    expect(c.push('A', 400)).toBeNull()
    expect(c.push('A', 500)).toBe('A')
  })

  it('ignores the same code for 1.5 s after accepting it', () => {
    const c = createScanConfirmer()
    c.push('A', 0)
    expect(c.push('A', 100)).toBe('A')
    expect(c.push('A', 200)).toBeNull()
    expect(c.push('A', 300)).toBeNull()
    expect(c.push('A', 1500)).toBeNull()
    expect(c.push('A', 1601)).toBe('A')
  })

  it('accepts a different code right away, once confirmed', () => {
    const c = createScanConfirmer()
    c.push('A', 0)
    expect(c.push('A', 100)).toBe('A')
    expect(c.push('B', 200)).toBeNull()
    expect(c.push('B', 300)).toBe('B')
  })

  it('reset() drops a pending read', () => {
    const c = createScanConfirmer()
    c.push('A', 0)
    c.reset()
    expect(c.push('A', 100)).toBeNull()
    expect(c.push('A', 200)).toBe('A')
  })
})
