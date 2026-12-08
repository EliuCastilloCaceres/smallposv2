// src/components/Common/scanner/barcodeEngine.js
// Motor de lectura (specs/17-escaner-con-camara.md, requisitos 16 y 17):
//  - el BarcodeDetector nativo del navegador si lee todos los formatos
//    (Chrome en Android);
//  - si no, la librería `barcode-detector` con ZXing-C++ en WebAssembly
//    (Safari en iPhone y iPad, Firefox).
// La librería y el .wasm se cargan bajo demanda, la primera vez que se abre
// la cámara, y el .wasm se sirve desde la propia app (no desde un CDN).
import { SCAN_FORMATS } from './scanConfirm'

let detectorPromise = null

const createNativeDetector = async () => {
  const Native = globalThis.BarcodeDetector
  if (typeof Native?.getSupportedFormats !== 'function') return null
  try {
    const supported = await Native.getSupportedFormats()
    if (!SCAN_FORMATS.every(f => supported.includes(f))) return null
    return new Native({ formats: SCAN_FORMATS })
  } catch {
    return null
  }
}

const createWasmDetector = async () => {
  const [{ BarcodeDetector, prepareZXingModule }, { default: wasmUrl }] = await Promise.all([
    import('barcode-detector/ponyfill'),
    import('zxing-wasm/reader/zxing_reader.wasm?url'),
  ])
  prepareZXingModule({
    overrides: {
      locateFile: (path, prefix) => (path.endsWith('.wasm') ? wasmUrl : prefix + path),
    },
  })
  return new BarcodeDetector({ formats: SCAN_FORMATS })
}

// Un solo detector para toda la app; si falla al cargar, se reintenta la
// siguiente vez que se abra la cámara.
export const getBarcodeDetector = () => {
  if (!detectorPromise) {
    detectorPromise = (async () => (await createNativeDetector()) ?? createWasmDetector())()
      .catch((err) => { detectorPromise = null; throw err })
  }
  return detectorPromise
}
