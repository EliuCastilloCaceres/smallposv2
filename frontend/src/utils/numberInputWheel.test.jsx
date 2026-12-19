// src/utils/numberInputWheel.test.jsx
// La rueda del ratón no cambia los campos numéricos de ningún formulario.
import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { protectNumberInputsFromWheel } from './numberInputWheel'

let stop
beforeEach(() => {
  stop = protectNumberInputsFromWheel()
  render(
    <>
      <input type="number" aria-label="Cantidad" defaultValue="24" />
      <input type="number" aria-label="Costo" defaultValue="20" />
      <input type="text" aria-label="Notas" defaultValue="Faltó una caja" />
    </>
  )
})
afterEach(() => stop())

const turnWheel = (focused, over = focused) => {
  screen.getByLabelText(focused).focus()
  fireEvent.wheel(screen.getByLabelText(over), { deltaY: 100 })
}

describe('protectNumberInputsFromWheel', () => {
  it('releases the focused number field under the wheel and keeps its value', () => {
    turnWheel('Cantidad')
    expect(screen.getByLabelText('Cantidad')).not.toHaveFocus()
    expect(screen.getByLabelText('Cantidad')).toHaveValue(24)
  })

  it('keeps the focus when the wheel turns over another field', () => {
    turnWheel('Cantidad', 'Costo')
    expect(screen.getByLabelText('Cantidad')).toHaveFocus()
  })

  it('keeps the focus of a text field', () => {
    turnWheel('Notas')
    expect(screen.getByLabelText('Notas')).toHaveFocus()
  })
})
