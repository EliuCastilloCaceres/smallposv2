// src/components/Common/scanner/scanConfirm.js
// Reglas de precisión del escáner con cámara (specs/17-escaner-con-camara.md,
// requisitos 8–10):
//  - solo se leen CODE128, EAN-13, UPC-A, UPC-E y QR;
//  - un código se acepta solo si sale igual en 2 lecturas seguidas (una
//    lectura vacía, ambigua o distinta reinicia la cuenta);
//  - después de aceptarlo, el mismo código se ignora durante 1.5 s.

export const SCAN_FORMATS = ['code_128', 'ean_13', 'upc_a', 'upc_e', 'qr_code']
export const CONFIRM_READS = 2
export const REPEAT_COOLDOWN_MS = 1500

// Valor de un cuadro: el código leído si hay exactamente uno, o null si no
// hay ninguno o hay varios distintos (ambiguo: no se adivina cuál).
export const frameValue = (detections) => {
  const values = [...new Set((detections ?? []).map(d => d?.rawValue).filter(Boolean))]
  return values.length === 1 ? values[0] : null
}

export const createScanConfirmer = ({
  required = CONFIRM_READS,
  cooldownMs = REPEAT_COOLDOWN_MS,
} = {}) => {
  let candidate = null
  let count = 0
  let lastAccepted = null
  let lastAcceptedAt = -Infinity

  return {
    // Recibe el valor de un cuadro (o null) y la hora en ms; devuelve el
    // código si quedó aceptado en este cuadro, o null.
    push(value, now) {
      if (!value) { candidate = null; count = 0; return null }
      if (value === candidate) count += 1
      else { candidate = value; count = 1 }
      if (count < required) return null

      candidate = null
      count = 0
      if (value === lastAccepted && now - lastAcceptedAt < cooldownMs) return null
      lastAccepted = value
      lastAcceptedAt = now
      return value
    },
    reset() { candidate = null; count = 0 },
  }
}
