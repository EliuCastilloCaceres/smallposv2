// src/components/Common/scanner/CameraScanButton.jsx
// Botón de cámara junto a un buscador o a un campo SKU
// (specs/17-escaner-con-camara.md). Solo aparece en vista de celular o
// tablet con una cámara usable; si la vista ya está abierta y la ventana
// pasa a escritorio, sigue abierta hasta que el usuario la cierre
// (requisito 2).
import { useState } from 'react'
import CameraScanner from './CameraScanner'
import { useCameraScanAvailable } from './useCameraScanAvailable'
import './scanner.css'

const CameraScanButton = ({
  onScan,
  continuous = false,
  onClose,
  className = '',
  label = 'Escanear con la cámara',
  disabled = false,
}) => {
  const available = useCameraScanAvailable()
  const [open, setOpen] = useState(false)

  const handleClose = () => {
    setOpen(false)
    onClose?.()
  }

  return (
    <>
      {available && (
        <button type="button" className={`cam-scan-btn ${className}`.trim()}
          title={label} aria-label={label} disabled={disabled}
          onClick={() => setOpen(true)}>
          <i className="bi bi-upc-scan" aria-hidden="true" />
        </button>
      )}
      {open && <CameraScanner continuous={continuous} onScan={onScan} onClose={handleClose} />}
    </>
  )
}

export default CameraScanButton
