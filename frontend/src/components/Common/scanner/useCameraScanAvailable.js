// src/components/Common/scanner/useCameraScanAvailable.js
// Cuándo aparece el botón de cámara (specs/17-escaner-con-camara.md,
// requisitos 1 y 2): vista de celular o tablet, con el mismo breakpoint del
// POS, y una cámara que se pueda usar (contexto seguro, getUserMedia y al
// menos un dispositivo de video).
import { useEffect, useState } from 'react'

export const CAMERA_SCAN_QUERY = '(max-width: 1024px)'

const matchesMobile = () =>
  typeof window !== 'undefined' &&
  typeof window.matchMedia === 'function' &&
  window.matchMedia(CAMERA_SCAN_QUERY).matches

export const canUseCamera = () =>
  typeof window !== 'undefined' &&
  window.isSecureContext === true &&
  typeof navigator.mediaDevices?.getUserMedia === 'function'

// enumerateDevices dice si hay cámara sin pedir permiso. Si el navegador no
// lo tiene, se asume que sí: el error de "no se encontró una cámara" lo
// avisa al abrir la vista.
const hasVideoInput = async () => {
  if (typeof navigator.mediaDevices?.enumerateDevices !== 'function') return true
  try {
    const devices = await navigator.mediaDevices.enumerateDevices()
    return devices.some(d => d.kind === 'videoinput')
  } catch {
    return true
  }
}

export const useCameraScanAvailable = () => {
  const [isMobile, setIsMobile] = useState(matchesMobile)
  const [hasCamera, setHasCamera] = useState(false)

  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return undefined
    const mql = window.matchMedia(CAMERA_SCAN_QUERY)
    const onChange = (e) => setIsMobile(e.matches)
    mql.addEventListener?.('change', onChange)
    return () => mql.removeEventListener?.('change', onChange)
  }, [])

  useEffect(() => {
    if (!canUseCamera()) return undefined
    let alive = true
    hasVideoInput().then(ok => { if (alive) setHasCamera(ok) })
    return () => { alive = false }
  }, [])

  return isMobile && hasCamera
}
