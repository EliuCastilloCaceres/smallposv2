// src/components/Purchases/PurchaseLines.jsx
// Líneas de una compra (specs/14-modulo-de-compras.md, requisito 33, y
// specs/18-notas-de-proveedor.md): el buscador de productos y la lista de
// líneas con piezas pagadas, de regalo, costo unitario y subtotal. Una sola
// lista que en móvil se ve como tarjetas. Si el producto ya está en la compra,
// se suma 1 a su cantidad.
//
// Las reglas del costo con impuestos están en purchaseForm.js. Una línea con
// solo piezas de regalo no pide costo, salvo que su producto no tenga.
import ProductSearch from './ProductSearch'
import { addLine, costMode, editCost, lineLabel, lineSubtotal, money, settleLine } from './purchaseForm'

const COST_NOTES = {
  shared:  () => 'Reparte el costo con las piezas pagadas de este producto.',
  current: (line) => `Regalo: entra a su costo actual, ${money(line.currentCost)}.`,
  missing: () => 'Regalo sin costo registrado: captura uno.',
}

const PurchaseLines = ({ branchId, lines, taxes, onChange }) => {
  const replaceLine = (key, next) => onChange(lines.map(l => (l.key === key ? next(l) : l)))
  const updateLine  = (key, field, value) => replaceLine(key, l => ({ ...l, [field]: value }))

  return (
    <div className="pur-lines">
      <ProductSearch branchId={branchId} onPick={(product, variant) => onChange(addLine(lines, product, variant))} />

      {lines.length === 0 ? (
        <div className="pur-lines__empty">
          <i className="bi bi-box-seam" />
          <span>Busca o escanea los productos que recibiste</span>
        </div>
      ) : (
        <ul className="pur-line-list" aria-label="Productos de la compra">
          {lines.map((line, i) => {
            const label    = lineLabel(line)
            const subtotal = lineSubtotal(line, lines, taxes)
            const mode     = costMode(line, lines)
            const hasCost  = mode === 'paid' || mode === 'missing'
            return (
              <li key={line.key} className="pur-line">
                <div className="pur-line__product">
                  <span className="pur-line__index">{i + 1}</span>
                  <div>
                    <span className="pur-line__name">{label}</span>
                    <span className="pur-td-muted">
                      {line.sku && <>SKU {line.sku} · </>}Costo actual {money(line.currentCost)}
                    </span>
                  </div>
                </div>
                <label className="pur-line__field">
                  <span>Pagadas ({line.uom})</span>
                  <input className="pur-field__input" type="number" inputMode="decimal" min="0" step="any"
                    aria-label={`Cantidad de ${label}`}
                    value={line.quantity} onChange={e => updateLine(line.key, 'quantity', e.target.value)} />
                </label>
                <label className="pur-line__field pur-line__field--end">
                  <span>Regalo</span>
                  <input className="pur-field__input" type="number" inputMode="decimal" min="0" step="any" placeholder="0"
                    aria-label={`Regalo de ${label}`}
                    value={line.gift} onChange={e => updateLine(line.key, 'gift', e.target.value)} />
                </label>
                <div className="pur-line__field pur-line__field--cost">
                  {hasCost && (
                    <label className="pur-line__field">
                      <span>Costo unitario</span>
                      <input className="pur-field__input" type="number" inputMode="decimal" min="0" step="any"
                        aria-label={`Costo unitario de ${label}`} placeholder="0.00"
                        value={line.unitCost}
                        onChange={e => replaceLine(line.key, l => editCost(l, e.target.value, taxes))}
                        onBlur={() => { if (line.pending) replaceLine(line.key, l => settleLine(l, taxes)) }} />
                    </label>
                  )}
                  {COST_NOTES[mode] && <span className="pur-line__note">{COST_NOTES[mode](line)}</span>}
                  {hasCost && line.manual && <span className="pur-line__note pur-line__note--manual">Ajustado a mano</span>}
                </div>
                <div className="pur-line__subtotal">
                  <span>Subtotal</span>
                  <strong aria-label={`Subtotal de ${label}`}>{subtotal === null ? '—' : money(subtotal)}</strong>
                </div>
                <button type="button" className="pur-btn pur-btn--ghost pur-btn--icon pur-line__remove"
                  aria-label={`Quitar ${label}`} onClick={() => onChange(lines.filter(l => l.key !== line.key))}>
                  <i className="bi bi-trash" />
                </button>
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}

export default PurchaseLines
