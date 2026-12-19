// src/components/Common/formOverlays.test.js
// Una ventana que captura o guarda información no se cierra con un clic
// afuera, para no perder lo capturado. Se revisa el código de todas, así una
// ventana nueva también queda cubierta.
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const ROOT = join(process.cwd(), 'src', 'components')

// Se cierran con un clic afuera: solo consultan, buscan o confirman
const READ_ONLY = [
  'ConfirmDialog', 'CustomerDetailModal', 'OrderDetailModal', 'ProductDetailModal', 'ProviderDetailModal',
  'ReturnDetailModal', 'CashSessionDetailModal', 'UserDetailModal', 'VariantPickerModal',
  'Pos/modals/CustomerModal', // solo busca y elige un cliente
  'Dashboard',
]

const components = readdirSync(ROOT, { recursive: true })
  .map(f => f.replaceAll('\\', '/'))
  .filter(f => f.endsWith('.jsx') && !f.includes('.test.'))

const closesOnOutsideClick = (file) => {
  const tags = readFileSync(join(ROOT, file), 'utf8').match(/<div\s+className="[\w-]*overlay"[^]*?(?=\n\s*<|\/>)/g) ?? []
  return tags.some(tag => tag.includes('onClick'))
}

describe('form overlays', () => {
  it('only the windows that do not capture anything close on a click outside', () => {
    const closing = components.filter(closesOnOutsideClick)
    const isReadOnly = (file) => READ_ONLY.some(name => `/${file}`.endsWith(`/${name}.jsx`))

    expect(closing.length).toBeGreaterThan(0)
    expect(closing.filter(f => !isReadOnly(f))).toEqual([])
  })
})
