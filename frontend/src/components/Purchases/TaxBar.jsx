// src/components/Purchases/TaxBar.jsx
// IEPS e IVA sobre los costos de la compra (specs/18-notas-de-proveedor.md,
// requisitos 1–4). Cada impuesto se enciende y se apaga, aplica a todas las
// líneas y su porcentaje se puede editar. Restablecer regresa cada costo al
// que se capturó. Si la nota ya incluye los impuestos, no se enciende nada.
const TAXES = [['ieps', 'IEPS'], ['iva', 'IVA']]

const TaxBar = ({ taxes, onChange, onReset }) => {
  const change = (key, patch) => onChange({ ...taxes, [key]: { ...taxes[key], ...patch } })

  return (
    <div className="pur-taxes" role="group" aria-label="Impuestos sobre los costos">
      {TAXES.map(([key, name]) => (
        <div key={key} className="pur-tax">
          <button type="button" className="pur-btn pur-btn--ghost pur-tax__toggle" aria-pressed={taxes[key].on}
            onClick={() => change(key, { on: !taxes[key].on })}>
            <i className={`bi ${taxes[key].on ? 'bi-check-lg' : 'bi-plus-lg'}`} aria-hidden="true" /> {name} %
          </button>
          <input className="pur-field__input" type="number" inputMode="decimal" min="0" max="100" step="any"
            aria-label={`Porcentaje de ${name}`}
            value={taxes[key].rate} onChange={e => change(key, { rate: e.target.value })} />
        </div>
      ))}
      <button type="button" className="pur-btn pur-btn--ghost" onClick={onReset}>
        <i className="bi bi-arrow-counterclockwise" aria-hidden="true" /> Restablecer
      </button>
      <span className="pur-taxes__hint">
        Súmalos solo si la nota trae los costos sin impuestos. Aplican a todos los productos.
      </span>
    </div>
  )
}

export default TaxBar
