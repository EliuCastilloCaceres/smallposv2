import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import CameraScanButton from './CameraScanButton'
import { CAMERA_ERRORS } from './CameraScanner'
import { getBarcodeDetector } from './barcodeEngine'

vi.mock('./barcodeEngine', () => ({ getBarcodeDetector: vi.fn() }))

// ── Dobles del navegador: cámara, video, canvas y media queries ──
let reads          // cola de códigos que devuelve el detector, uno por cuadro
let track
let stream
let mobile

const defineProp = (obj, key, value) =>
  Object.defineProperty(obj, key, { configurable: true, writable: true, value })

beforeEach(() => {
  reads = []
  mobile = true
  track = {
    stop: vi.fn(),
    getCapabilities: vi.fn(() => ({ torch: true })),
    applyConstraints: vi.fn(() => Promise.resolve()),
  }
  stream = { getTracks: () => [track], getVideoTracks: () => [track] }

  defineProp(window, 'isSecureContext', true)
  defineProp(navigator, 'mediaDevices', {
    getUserMedia: vi.fn(() => Promise.resolve(stream)),
    enumerateDevices: vi.fn(() => Promise.resolve([{ kind: 'videoinput' }])),
  })
  defineProp(window, 'matchMedia', vi.fn(() => ({
    matches: mobile, addEventListener: vi.fn(), removeEventListener: vi.fn(),
  })))
  defineProp(navigator, 'vibrate', vi.fn())

  vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(() => Promise.resolve())
  vi.spyOn(HTMLMediaElement.prototype, 'readyState', 'get').mockReturnValue(4)
  vi.spyOn(HTMLVideoElement.prototype, 'videoWidth', 'get').mockReturnValue(1280)
  vi.spyOn(HTMLVideoElement.prototype, 'videoHeight', 'get').mockReturnValue(720)
  vi.spyOn(Element.prototype, 'getBoundingClientRect')
    .mockReturnValue({ left: 0, top: 0, width: 400, height: 300, right: 400, bottom: 300 })
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage: vi.fn() })

  getBarcodeDetector.mockResolvedValue({
    detect: vi.fn(async () => {
      const value = reads.length > 1 ? reads.shift() : reads[0]
      return value ? [{ rawValue: value }] : []
    }),
  })
})

afterEach(() => {
  vi.restoreAllMocks()
})

const openScanner = async (props) => {
  render(<CameraScanButton {...props} />)
  fireEvent.click(await screen.findByRole('button', { name: 'Escanear con la cámara' }))
  return screen.findByRole('dialog', { name: 'Escanear con la cámara' })
}

describe('CameraScanButton visibility', () => {
  it('shows the button on a mobile or tablet width with a camera', async () => {
    render(<CameraScanButton onScan={vi.fn()} />)
    expect(await screen.findByRole('button', { name: 'Escanear con la cámara' })).toBeInTheDocument()
    expect(window.matchMedia).toHaveBeenCalledWith('(max-width: 1024px)')
  })

  it('hides the button on a desktop width', async () => {
    mobile = false
    render(<CameraScanButton onScan={vi.fn()} />)
    await act(async () => {})
    expect(screen.queryByRole('button', { name: 'Escanear con la cámara' })).not.toBeInTheDocument()
  })

  it('hides the button without a secure context', async () => {
    defineProp(window, 'isSecureContext', false)
    render(<CameraScanButton onScan={vi.fn()} />)
    await act(async () => {})
    expect(screen.queryByRole('button', { name: 'Escanear con la cámara' })).not.toBeInTheDocument()
  })

  it('hides the button when the device has no camera', async () => {
    navigator.mediaDevices.enumerateDevices.mockResolvedValue([{ kind: 'audioinput' }])
    render(<CameraScanButton onScan={vi.fn()} />)
    await act(async () => {})
    expect(screen.queryByRole('button', { name: 'Escanear con la cámara' })).not.toBeInTheDocument()
  })
})

describe('CameraScanner', () => {
  it('opens the back camera and shows the guide', async () => {
    await openScanner({ onScan: vi.fn() })
    expect(navigator.mediaDevices.getUserMedia).toHaveBeenCalledWith(expect.objectContaining({
      video: expect.objectContaining({ facingMode: { ideal: 'environment' } }),
    }))
    expect(await screen.findByText('Centra el código dentro del recuadro')).toBeInTheDocument()
  })

  it('accepts a code only after 2 equal reads in a row', async () => {
    reads = ['A', 'B', 'A', 'C', 'C', null]
    const onScan = vi.fn()
    await openScanner({ onScan, continuous: true })
    await waitFor(() => expect(onScan).toHaveBeenCalledWith('C'))
    expect(onScan).toHaveBeenCalledTimes(1)
  })

  it('ignores the same code for 1.5 s and accepts a different one', async () => {
    reads = ['A']
    const onScan = vi.fn()
    await openScanner({ onScan, continuous: true })
    await waitFor(() => expect(onScan).toHaveBeenCalledWith('A'))
    await new Promise(r => setTimeout(r, 600))
    expect(onScan).toHaveBeenCalledTimes(1)

    reads = ['B']
    await waitFor(() => expect(onScan).toHaveBeenCalledWith('B'))
    expect(onScan).toHaveBeenCalledTimes(2)
  })

  it('beeps or vibrates when it accepts a code', async () => {
    reads = ['A']
    const onScan = vi.fn()
    await openScanner({ onScan, continuous: true })
    await waitFor(() => expect(onScan).toHaveBeenCalled())
    expect(navigator.vibrate).toHaveBeenCalled()
  })

  it('in single mode closes after the first code', async () => {
    reads = ['A']
    const onScan = vi.fn()
    await openScanner({ onScan })
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(onScan).toHaveBeenCalledWith('A')
    expect(track.stop).toHaveBeenCalled()
  })

  it('in continuous mode shows the notice and keeps reading', async () => {
    reads = ['A']
    const onScan = vi.fn(() => ({ message: 'Agregado: Refresco', tone: 'success' }))
    await openScanner({ onScan, continuous: true })
    expect(await screen.findByText('Agregado: Refresco')).toBeInTheDocument()
    expect(screen.getByRole('dialog')).toBeInTheDocument()
  })

  it('in continuous mode closes when the screen asks for it', async () => {
    reads = ['A']
    const onClose = vi.fn()
    await openScanner({ onScan: () => ({ close: true }), continuous: true, onClose })
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(onClose).toHaveBeenCalled()
  })

  it('shows the torch button only when the camera supports it', async () => {
    await openScanner({ onScan: vi.fn() })
    const torch = await screen.findByRole('button', { name: 'Encender linterna' })
    fireEvent.click(torch)
    await waitFor(() => expect(track.applyConstraints).toHaveBeenCalledWith({ advanced: [{ torch: true }] }))
    expect(await screen.findByRole('button', { name: 'Apagar linterna' })).toBeInTheDocument()
  })

  it('has no torch button when the camera does not support it', async () => {
    track.getCapabilities.mockReturnValue({})
    await openScanner({ onScan: vi.fn() })
    await screen.findByText('Centra el código dentro del recuadro')
    expect(screen.queryByRole('button', { name: /linterna/ })).not.toBeInTheDocument()
  })

  it('explains a denied permission', async () => {
    navigator.mediaDevices.getUserMedia.mockRejectedValue(Object.assign(new Error('x'), { name: 'NotAllowedError' }))
    await openScanner({ onScan: vi.fn() })
    expect(await screen.findByRole('alert')).toHaveTextContent(CAMERA_ERRORS.permission)
  })

  it('explains a missing or busy camera', async () => {
    navigator.mediaDevices.getUserMedia.mockRejectedValue(Object.assign(new Error('x'), { name: 'NotReadableError' }))
    await openScanner({ onScan: vi.fn() })
    expect(await screen.findByRole('alert')).toHaveTextContent('No se encontró una cámara disponible.')
  })

  it('turns the camera off when closed', async () => {
    await openScanner({ onScan: vi.fn() })
    await screen.findByText('Centra el código dentro del recuadro')
    fireEvent.click(screen.getByRole('button', { name: 'Cerrar' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(track.stop).toHaveBeenCalled()
  })

  it('closes only the camera with Escape, not the modal that opened it', async () => {
    const windowEscape = vi.fn()
    window.addEventListener('keydown', windowEscape)
    await openScanner({ onScan: vi.fn() })
    fireEvent.keyDown(document.body, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(windowEscape).not.toHaveBeenCalled()
    window.removeEventListener('keydown', windowEscape)
  })

  it('turns the camera off when the screen unmounts', async () => {
    const { unmount } = render(<CameraScanButton onScan={vi.fn()} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Escanear con la cámara' }))
    await screen.findByText('Centra el código dentro del recuadro')
    unmount() // como al salir de la pantalla
    expect(track.stop).toHaveBeenCalled()
  })

  it('stops the camera in the background and resumes it on return', async () => {
    await openScanner({ onScan: vi.fn() })
    await screen.findByText('Centra el código dentro del recuadro')

    defineProp(document, 'hidden', true)
    act(() => { document.dispatchEvent(new Event('visibilitychange')) })
    expect(track.stop).toHaveBeenCalled()

    defineProp(document, 'hidden', false)
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')) })
    await waitFor(() => expect(navigator.mediaDevices.getUserMedia).toHaveBeenCalledTimes(2))
    delete document.hidden
  })
})
