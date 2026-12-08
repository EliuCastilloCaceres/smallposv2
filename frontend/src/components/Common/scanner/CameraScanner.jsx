// src/components/Common/scanner/CameraScanner.jsx
// Vista de cámara a pantalla completa (specs/17-escaner-con-camara.md,
// requisitos 3–14).
//
// Props:
//  - onScan(code): recibe cada código aceptado. Puede devolver (o resolver a)
//    { close, message, tone }:
//      · close: true  → la vista se cierra (la pantalla pide elegir o confirmar algo);
//      · message      → aviso breve abajo de la vista (tone 'success' o 'error').
//  - continuous: si es false, la vista se cierra después del primer código.
//  - onClose(): el usuario cerró la vista, o la vista se cerró sola.
//
// Solo se leen los códigos dentro del recuadro guía: cada cuadro se recorta a
// esa zona antes de pasarlo al detector.
import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { getBarcodeDetector } from './barcodeEngine'
import { createScanConfirmer, frameValue } from './scanConfirm'
import './scanner.css'

const SCAN_INTERVAL_MS = 100
const NOTICE_MS = 2200
const FLASH_MS = 350

export const CAMERA_ERRORS = {
  permission: 'No se pudo usar la cámara. Revisa que el navegador tenga permiso para usarla.',
  noCamera:   'No se encontró una cámara disponible.',
  engine:     'No se pudo iniciar el lector de códigos. Cierra y vuelve a intentarlo.',
}

const VIDEO_CONSTRAINTS = {
  audio: false,
  video: {
    facingMode: { ideal: 'environment' },
    width:      { ideal: 1920 },
    height:     { ideal: 1080 },
  },
}

// Bip corto y vibración corta, donde el dispositivo lo permita (requisito 11)
const playBeep = (audioCtxRef) => {
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext
    if (!Ctx) return
    if (!audioCtxRef.current) audioCtxRef.current = new Ctx()
    const ctx = audioCtxRef.current
    ctx.resume?.()
    const osc = ctx.createOscillator()
    const gain = ctx.createGain()
    osc.type = 'sine'
    osc.frequency.value = 1760
    gain.gain.value = 0.15
    osc.connect(gain)
    gain.connect(ctx.destination)
    osc.start()
    osc.stop(ctx.currentTime + 0.08)
  } catch { /* sin sonido */ }
}

const vibrate = () => {
  try { navigator.vibrate?.(60) } catch { /* sin vibración */ }
}

// Rectángulo del video (en píxeles de la cámara) que corresponde al recuadro
// guía en pantalla. El video se pinta con object-fit: cover, así que hay que
// deshacer la escala y el recorte.
const guideSourceRect = (video, guide) => {
  const vw = video.videoWidth
  const vh = video.videoHeight
  if (!vw || !vh) return null
  const vr = video.getBoundingClientRect()
  const gr = guide.getBoundingClientRect()
  if (!vr.width || !vr.height || !gr.width || !gr.height) return null
  const scale = Math.max(vr.width / vw, vr.height / vh)
  const offX = (vr.width - vw * scale) / 2
  const offY = (vr.height - vh * scale) / 2
  const sx = Math.max(0, (gr.left - vr.left - offX) / scale)
  const sy = Math.max(0, (gr.top - vr.top - offY) / scale)
  const sw = Math.min(vw - sx, gr.width / scale)
  const sh = Math.min(vh - sy, gr.height / scale)
  if (sw <= 0 || sh <= 0) return null
  return { sx, sy, sw, sh }
}

const CameraScanner = ({ onScan, onClose, continuous = false }) => {
  const [status,      setStatus]      = useState('starting') // starting | ready | error
  const [errorText,   setErrorText]   = useState('')
  const [torchOk,     setTorchOk]     = useState(false)
  const [torchOn,     setTorchOn]     = useState(false)
  const [notice,      setNotice]      = useState(null)        // { message, tone }
  const [flash,       setFlash]       = useState(false)

  const videoRef     = useRef(null)
  const guideRef     = useRef(null)
  const canvasRef    = useRef(null)
  const streamRef    = useRef(null)
  const timerRef     = useRef(null)
  const noticeTimer  = useRef(null)
  const flashTimer   = useRef(null)
  const busyRef      = useRef(false)
  const closedRef    = useRef(false)
  const confirmerRef = useRef(createScanConfirmer())
  const audioCtxRef  = useRef(null)
  const onScanRef    = useRef(onScan)
  const onCloseRef   = useRef(onClose)
  onScanRef.current  = onScan
  onCloseRef.current = onClose

  // Generación de la cámara: cada stopCamera la cambia, así un arranque que
  // todavía esperaba el permiso o el detector se descarta (y apaga su stream)
  // en vez de dejar la cámara prendida.
  const genRef      = useRef(0)
  const startingRef = useRef(-1)

  const stopCamera = useCallback(() => {
    genRef.current += 1
    clearTimeout(timerRef.current)
    timerRef.current = null
    streamRef.current?.getTracks().forEach(t => t.stop())
    streamRef.current = null
    if (videoRef.current) videoRef.current.srcObject = null
    setTorchOn(false)
  }, [])

  const close = useCallback(() => {
    if (closedRef.current) return
    closedRef.current = true
    stopCamera()
    onCloseRef.current?.()
  }, [stopCamera])

  const showNotice = (n) => {
    clearTimeout(noticeTimer.current)
    setNotice(n)
    noticeTimer.current = setTimeout(() => setNotice(null), NOTICE_MS)
  }

  const handleAccepted = async (code) => {
    busyRef.current = true
    playBeep(audioCtxRef)
    vibrate()
    clearTimeout(flashTimer.current)
    setFlash(true)
    flashTimer.current = setTimeout(() => setFlash(false), FLASH_MS)

    let result
    try {
      result = await onScanRef.current?.(code)
    } catch {
      result = { message: 'No se pudo buscar el producto. Intenta de nuevo.', tone: 'error' }
    }
    if (closedRef.current) return
    if (!continuous || result?.close) { close(); return }
    if (result?.message) showNotice({ message: result.message, tone: result.tone ?? 'success' })
    confirmerRef.current.reset()
    busyRef.current = false
  }

  const scanFrame = async (detector) => {
    const video = videoRef.current
    const guide = guideRef.current
    if (busyRef.current || !video || !guide || video.readyState < 2) return
    const rect = guideSourceRect(video, guide)
    if (!rect) return

    const canvas = canvasRef.current ?? (canvasRef.current = document.createElement('canvas'))
    canvas.width = Math.round(rect.sw)
    canvas.height = Math.round(rect.sh)
    const ctx = canvas.getContext('2d', { willReadFrequently: true })
    ctx.drawImage(video, rect.sx, rect.sy, rect.sw, rect.sh, 0, 0, canvas.width, canvas.height)

    let detections = []
    try { detections = await detector.detect(canvas) } catch { detections = [] }
    if (closedRef.current || busyRef.current) return

    const accepted = confirmerRef.current.push(frameValue(detections), performance.now())
    if (accepted) await handleAccepted(accepted)
  }

  const startCamera = useCallback(async () => {
    const gen = genRef.current
    if (closedRef.current || streamRef.current || startingRef.current === gen) return
    startingRef.current = gen
    const stale = () => closedRef.current || gen !== genRef.current
    setStatus('starting')

    let stream
    try {
      stream = await navigator.mediaDevices.getUserMedia(VIDEO_CONSTRAINTS)
    } catch (err) {
      if (stale()) return
      const denied = err?.name === 'NotAllowedError' || err?.name === 'SecurityError'
      setErrorText(denied ? CAMERA_ERRORS.permission : CAMERA_ERRORS.noCamera)
      setStatus('error')
      return
    }
    if (stale() || document.hidden) { stream.getTracks().forEach(t => t.stop()); return }
    streamRef.current = stream

    const track = stream.getVideoTracks()[0]
    const caps = track?.getCapabilities?.() ?? {}
    if (Array.isArray(caps.focusMode) && caps.focusMode.includes('continuous')) {
      track.applyConstraints({ advanced: [{ focusMode: 'continuous' }] }).catch(() => {})
    }
    setTorchOk(!!caps.torch)

    const video = videoRef.current
    if (video) {
      video.srcObject = stream
      try { await video.play() } catch { /* autoplay con muted no debería fallar */ }
    }

    let detector
    try {
      detector = await getBarcodeDetector()
    } catch {
      if (stale()) return
      stopCamera()
      setErrorText(CAMERA_ERRORS.engine)
      setStatus('error')
      return
    }
    if (closedRef.current || streamRef.current !== stream) return
    setStatus('ready')

    const loop = async () => {
      if (closedRef.current || streamRef.current !== stream) return
      await scanFrame(detector)
      if (closedRef.current || streamRef.current !== stream) return
      timerRef.current = setTimeout(loop, SCAN_INTERVAL_MS)
    }
    loop()
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stopCamera])

  // Arranque, segundo plano y limpieza (requisito 6)
  useEffect(() => {
    closedRef.current = false
    // Quita el foco del campo que lo tuviera, para que no se abra el teclado
    document.activeElement?.blur?.()
    startCamera()

    const onVisibility = () => {
      if (document.hidden) stopCamera()
      else startCamera()
    }
    // Escape cierra solo la cámara, no el modal que la abrió (ProductModal,
    // por ejemplo, escucha Escape en window)
    const onKey = (e) => {
      if (e.key !== 'Escape') return
      e.stopPropagation()
      close()
    }
    document.addEventListener('visibilitychange', onVisibility)
    document.addEventListener('keydown', onKey)

    return () => {
      closedRef.current = true
      document.removeEventListener('visibilitychange', onVisibility)
      document.removeEventListener('keydown', onKey)
      stopCamera()
      clearTimeout(noticeTimer.current)
      clearTimeout(flashTimer.current)
      audioCtxRef.current?.close?.().catch?.(() => {})
    }
  }, [startCamera, stopCamera, close])

  const toggleTorch = async () => {
    const track = streamRef.current?.getVideoTracks()[0]
    if (!track) return
    const next = !torchOn
    try {
      await track.applyConstraints({ advanced: [{ torch: next }] })
      setTorchOn(next)
    } catch {
      setTorchOk(false)
    }
  }

  return createPortal(
    <div className="cam-scanner" role="dialog" aria-modal="true" aria-label="Escanear con la cámara">
      <video ref={videoRef} className="cam-scanner__video" playsInline muted autoPlay />

      <div className="cam-scanner__top">
        {torchOk && status === 'ready' && (
          <button type="button" className={`cam-scanner__btn${torchOn ? ' cam-scanner__btn--on' : ''}`}
            onClick={toggleTorch} aria-pressed={torchOn}
            aria-label={torchOn ? 'Apagar linterna' : 'Encender linterna'}>
            <i className={`bi ${torchOn ? 'bi-lightbulb-fill' : 'bi-lightbulb'}`} aria-hidden="true" />
          </button>
        )}
        <button type="button" className="cam-scanner__btn" onClick={close} aria-label="Cerrar">
          <i className="bi bi-x-lg" aria-hidden="true" />
        </button>
      </div>

      {status === 'error' ? (
        <div className="cam-scanner__error" role="alert">
          <i className="bi bi-camera-video-off" aria-hidden="true" />
          <p>{errorText}</p>
          <button type="button" className="cam-scanner__error-close" onClick={close}>Cerrar</button>
        </div>
      ) : (
        <div className="cam-scanner__frame">
          <div ref={guideRef} className={`cam-scanner__guide${flash ? ' cam-scanner__guide--ok' : ''}`}
            data-testid="cam-guide">
            <p className="cam-scanner__hint">
              {status === 'starting' ? 'Iniciando cámara…' : 'Centra el código dentro del recuadro'}
            </p>
          </div>
        </div>
      )}

      {notice && (
        <div className={`cam-scanner__notice cam-scanner__notice--${notice.tone}`} role="status">
          {notice.message}
        </div>
      )}
    </div>,
    document.body,
  )
}

export default CameraScanner
