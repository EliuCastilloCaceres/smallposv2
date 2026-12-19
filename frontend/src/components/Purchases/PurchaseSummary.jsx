// src/components/Purchases/PurchaseSummary.jsx
// Resumen de la compra contra la nota del proveedor
// (specs/18-notas-de-proveedor.md, requisitos 19–21). Una diferencia de hasta
// $1.00 se ajusta sola; una mayor se confirma antes de guardar.
import { money } from './purchaseForm'

const PurchaseSummary = ({ summary, supplierTotal, onSupplierTotal, confirmed, onConfirm }) => (
  <div className="pur-section pur-note">
    <span className="pur-section__title">Total de la nota</span>

    <dl className="pur-note-summary" aria-label="Resumen de la compra">
      <div><dt>Subtotal</dt><dd>{money(summary.subtotal)}</dd></div>
      {summary.discount > 0 && <div><dt>Descuento</dt><dd>{money(-summary.discount)}</dd></div>}
      {summary.credits > 0 && <div><dt>Devoluciones</dt><dd>{money(-summary.credits)}</dd></div>}
      <div><dt>Total calculado</dt><dd>{money(summary.calculated)}</dd></div>
      {summary.adjustmentType === 'rounding' && (
        <div><dt>Ajuste por redondeo</dt><dd>{money(summary.difference)}</dd></div>
      )}
    </dl>

    <div className="pur-field">
      <label className="pur-field__label" htmlFor="pur-supplier-total">Total según la nota (opcional)</label>
      <input id="pur-supplier-total" className="pur-field__input" type="number" inputMode="decimal" min="0" step="0.01"
        placeholder="0.00" value={supplierTotal} onChange={e => onSupplierTotal(e.target.value)} />
      <span className="pur-field__hint">Lo que pagas al final, ya con descuento y devoluciones.</span>
    </div>

    {summary.hasNote && summary.adjustmentType === null && (
      <div className="pur-alert pur-alert--ok" role="status">
        <i className="bi bi-check-circle" /><span>El total cuadra con la nota.</span>
      </div>
    )}
    {summary.adjustmentType === 'difference' && (
      <>
        <div className="pur-alert pur-alert--warn" role="status">
          <i className="bi bi-exclamation-triangle" />
          <span>
            La diferencia contra la nota es de {money(Math.abs(summary.difference))} ({summary.difference > 0
              ? 'la nota cobra más' : 'la nota cobra menos'}). Revisa la captura.
          </span>
        </div>
        <label className="pur-check">
          <input type="checkbox" checked={confirmed} onChange={e => onConfirm(e.target.checked)} />
          <span><strong>Revisé la captura y quiero guardar con el total de la nota</strong></span>
        </label>
      </>
    )}
  </div>
)

export default PurchaseSummary
