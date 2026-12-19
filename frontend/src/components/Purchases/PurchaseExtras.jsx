// src/components/Purchases/PurchaseExtras.jsx
// Secciones plegadas de la compra (specs/18-notas-de-proveedor.md):
//  - Cambios (requisitos 14 y 15): sale un producto y entra la misma cantidad
//    del mismo o de otro, sin costo ni efecto en el total;
//  - Devoluciones / Notas de crédito (requisitos 16 y 17): las piezas salen
//    del inventario y el monto acreditado se resta del total;
//  - Descuento de la nota (requisito 10), con su concepto.
import { useState } from 'react'
import ProductSearch from './ProductSearch'
import { addExchange, addReturn, lineLabel, receivedProduct } from './purchaseForm'

const Section = ({ icon, title, count = 0, children }) => (
  <details className="pur-extra">
    <summary>
      <i className={`bi ${icon}`} aria-hidden="true" /> {title}
      {count > 0 && <span className="pur-badge">{count}</span>}
      <i className="bi bi-chevron-down" aria-hidden="true" />
    </summary>
    <div className="pur-extra__body">{children}</div>
  </details>
)

const RowProduct = ({ row, index }) => (
  <div className="pur-line__product">
    <span className="pur-line__index">{index + 1}</span>
    <div>
      <span className="pur-line__name">{lineLabel(row)}</span>
      {row.sku && <span className="pur-td-muted">SKU {row.sku}</span>}
    </div>
  </div>
)

const QuantityField = ({ row, label, onChange }) => (
  <label className="pur-line__field">
    <span>Cantidad ({row.uom})</span>
    <input className="pur-field__input" type="number" inputMode="decimal" min="0" step="any" aria-label={label}
      value={row.quantity} onChange={e => onChange(e.target.value)} />
  </label>
)

const RemoveButton = ({ label, onClick }) => (
  <button type="button" className="pur-btn pur-btn--ghost pur-btn--icon pur-line__remove" aria-label={label} onClick={onClick}>
    <i className="bi bi-trash" />
  </button>
)

// ─── Cambios ─────────────────────────────────────────────────────────────────

const ExchangeRow = ({ row, index, branchId, onChange, onRemove }) => {
  const [choosing, setChoosing] = useState(false)
  const label = lineLabel(row)

  const pickReceived = (product, variant) => {
    const received = receivedProduct(product, variant)
    onChange({ ...row, received: received.key === row.key ? null : received })
    setChoosing(false)
  }

  return (
    <li className="pur-line">
      <RowProduct row={row} index={index} />
      <QuantityField row={row} label={`Cantidad a cambiar de ${label}`} onChange={quantity => onChange({ ...row, quantity })} />
      <RemoveButton label={`Quitar el cambio de ${label}`} onClick={onRemove} />
      <div className="pur-exchange__received">
        <span><span className="pur-td-muted">Entra:</span> {row.received ? lineLabel(row.received) : 'el mismo producto'}</span>
        {row.received ? (
          <button type="button" className="pur-btn pur-btn--ghost" onClick={() => onChange({ ...row, received: null })}>
            Entra el mismo
          </button>
        ) : (
          <button type="button" className="pur-btn pur-btn--ghost" aria-expanded={choosing} onClick={() => setChoosing(c => !c)}>
            Entra otro producto
          </button>
        )}
      </div>
      {choosing && (
        <div className="pur-exchange__search">
          <ProductSearch branchId={branchId} onPick={pickReceived}
            label={`Producto que entra por ${label}`} scanLabel="Escanear el producto que entra"
            placeholder="Busca el producto o la variante que entra" />
        </div>
      )}
    </li>
  )
}

export const PurchaseExchanges = ({ branchId, exchanges, onChange }) => (
  <Section icon="bi-arrow-left-right" title="Cambios" count={exchanges.length}>
    <span className="pur-field__hint">
      Sale y entra la misma cantidad, sin costo. Si el proveedor cobra o descuenta una diferencia, captúralo como
      una devolución y una compra.
    </span>
    <ProductSearch branchId={branchId} onPick={(product, variant) => onChange(addExchange(exchanges, product, variant))}
      label="Buscar producto a cambiar" scanLabel="Escanear producto a cambiar" placeholder="Busca el producto que sale" />
    {exchanges.length > 0 && (
      <ul className="pur-line-list" aria-label="Cambios de la compra">
        {exchanges.map((row, i) => (
          <ExchangeRow key={row.id} row={row} index={i} branchId={branchId}
            onChange={next => onChange(exchanges.map(e => (e.id === row.id ? next : e)))}
            onRemove={() => onChange(exchanges.filter(e => e.id !== row.id))} />
        ))}
      </ul>
    )}
  </Section>
)

// ─── Devoluciones ────────────────────────────────────────────────────────────

export const PurchaseReturns = ({ branchId, returns, onChange }) => {
  const update = (key, patch) => onChange(returns.map(r => (r.key === key ? { ...r, ...patch } : r)))

  return (
    <Section icon="bi-arrow-return-left" title="Devoluciones / Notas de crédito" count={returns.length}>
      <span className="pur-field__hint">
        Las piezas salen del inventario y el monto se resta del total. El costo de los productos no cambia.
      </span>
      <ProductSearch branchId={branchId} onPick={(product, variant) => onChange(addReturn(returns, product, variant))}
        label="Buscar producto a devolver" scanLabel="Escanear producto a devolver" placeholder="Busca el producto que devuelves" />
      {returns.length > 0 && (
        <ul className="pur-line-list" aria-label="Devoluciones de la compra">
          {returns.map((row, i) => {
            const label = lineLabel(row)
            return (
              <li key={row.key} className="pur-line">
                <RowProduct row={row} index={i} />
                <QuantityField row={row} label={`Cantidad a devolver de ${label}`} onChange={quantity => update(row.key, { quantity })} />
                <label className="pur-line__field pur-line__field--end">
                  <span>Monto acreditado</span>
                  <input className="pur-field__input" type="number" inputMode="decimal" min="0" step="0.01" placeholder="0.00"
                    aria-label={`Monto acreditado de ${label}`}
                    value={row.amount} onChange={e => update(row.key, { amount: e.target.value })} />
                </label>
                <RemoveButton label={`Quitar la devolución de ${label}`} onClick={() => onChange(returns.filter(r => r.key !== row.key))} />
              </li>
            )
          })}
        </ul>
      )}
    </Section>
  )
}

// ─── Descuento ───────────────────────────────────────────────────────────────

export const PurchaseDiscount = ({ discount, onChange }) => (
  <Section icon="bi-tag" title="Descuento" count={Number(discount.amount) > 0 ? 1 : 0}>
    <span className="pur-field__hint">
      Se resta del total, con los impuestos ya sumados, y baja el costo de los productos en proporción a su importe.
    </span>
    <div className="pur-form-grid">
      <div className="pur-field">
        <label className="pur-field__label" htmlFor="pur-discount">Monto del descuento</label>
        <input id="pur-discount" className="pur-field__input" type="number" inputMode="decimal" min="0" step="0.01"
          placeholder="0.00"
          value={discount.amount} onChange={e => onChange({ ...discount, amount: e.target.value })} />
      </div>
      <div className="pur-field">
        <label className="pur-field__label" htmlFor="pur-discount-concept">Concepto del descuento</label>
        <input id="pur-discount-concept" className="pur-field__input" maxLength={100} placeholder="Ej. Pronto pago"
          value={discount.concept} onChange={e => onChange({ ...discount, concept: e.target.value })} />
      </div>
    </div>
  </Section>
)
