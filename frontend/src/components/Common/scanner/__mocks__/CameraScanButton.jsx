// Doble de CameraScanButton para los tests de las pantallas
// (specs/17-escaner-con-camara.md). Se activa con
// vi.mock('<ruta>/Common/scanner/CameraScanButton') sin fábrica.
//
// Pinta un botón con la misma etiqueta y guarda el onScan de cada botón por
// etiqueta, para que el test "lea" un código con scanCode().
const handlers = new Map()

export const scanCode = async (code, label = 'Escanear con la cámara') => {
  const entry = handlers.get(label)
  if (!entry) throw new Error(`No hay botón de cámara con la etiqueta "${label}"`)
  return entry.onScan(code)
}

export const scanMode = (label = 'Escanear con la cámara') => handlers.get(label)?.continuous

const CameraScanButton = ({ onScan, continuous = false, label = 'Escanear con la cámara', disabled = false }) => {
  handlers.set(label, { onScan, continuous })
  return <button type="button" aria-label={label} disabled={disabled} data-continuous={String(continuous)} />
}

export default CameraScanButton
