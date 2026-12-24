# feat: Escáner de códigos con la cámara del celular

| Estado | Tipo | Origen | Destino | Commit origen | Fecha |
|---|---|---|---|---|---|
| **Implementada** | feat | smallposv2 | smallpos-saas | Commit de la spec 17 | 2026-12-07 |

## Resumen

Agrega un **botón de cámara** a los buscadores de productos y a los campos SKU del formulario de producto, solo en vistas de celular y tablet. El botón abre un **escáner de precisión** a pantalla completa. El código leído hace lo mismo que un lector físico en esa pantalla, que escribe el código y manda Enter.

- **Cuándo aparece:** con ancho `(max-width: 1024px)`, el mismo breakpoint del POS, y una cámara usable: contexto seguro (HTTPS o `localhost`), `getUserMedia` y al menos un dispositivo de video. En escritorio no aparece.
- **Vista de cámara:**
  - abre la cámara trasera, hasta 1920×1080, con enfoque continuo donde se pueda;
  - muestra un recuadro guía 4:3 al centro (*"Centra el código dentro del recuadro"*). Solo se leen los códigos dentro del recuadro, porque cada cuadro se recorta a esa zona;
  - tiene botones de cerrar (también con Escape) y de linterna, este solo si la cámara la soporta;
  - la cámara se apaga al cerrar, al salir de la pantalla y en segundo plano, y se reanuda al volver;
  - avisa en español si se niega el permiso, si no hay cámara o si no carga el lector.
- **Precisión:**
  - lee solo CODE128, EAN-13, UPC-A, UPC-E y QR;
  - acepta un código solo si sale igual en **2 lecturas seguidas** (una lectura vacía, distinta o con dos códigos reinicia la cuenta);
  - ignora el mismo código durante **1.5 s**; uno distinto se acepta de inmediato, siempre que también se confirme;
  - al aceptar un código hay bip, vibración y el recuadro se pone verde.
- **Motor:** el `BarcodeDetector` nativo si lee los 5 formatos (Chrome en Android). Si no, la librería `barcode-detector` con ZXing-C++ en WebAssembly (Safari en iPhone y iPad, Firefox, Chrome en escritorio). La librería y el `.wasm` (unos 950 kB) se cargan solo la primera vez que se abre la cámara, y el `.wasm` se sirve desde la app, no desde un CDN.
- **Modo continuo**, en POS (venta), Ajuste masivo, Traspaso y Compras (módulo y compra desde el POS):
  - la cámara sigue abierta. El SKU de un producto simple o de una variante se agrega como con Enter, con el aviso *"Agregado: …"*;
  - sin coincidencia exacta: *"No se encontró un producto con el código «…»"*, y sigue leyendo;
  - si la pantalla pide elegir o confirmar algo (el SKU de un producto variable, o un producto agotado en el POS), la vista se cierra y la pantalla sigue como con Enter;
  - en el POS, si el carrito ya tiene todo el stock: *"No hay más existencias de …"*. En Ajuste masivo y Traspaso, un producto que ya está en la lista: *"Ya está en la lista: …"*.
- **Una lectura**, en Productos, Stock de Inventario, Valuación, Rotación y Productos vendidos: escribe el código en el buscador, busca de inmediato (sin el retraso de la búsqueda mientras se escribe) y cierra la vista.
- **Campos SKU del formulario de producto:** en el SKU del producto y en el de cada variante, al crear y al editar (también al editar desde Valuación y Rotación). Hace una lectura: el código reemplaza lo que tuviera el campo y el campo se queda con el foco. Al guardar no hay validaciones nuevas.
- **No incluye:** escritorio, buscadores que no son de productos, zoom, cambio de cámara, ni un campo aparte para el código de fábrica. El código se busca como SKU: un EAN de fábrica encuentra el producto solo si su SKU es ese EAN.

## Motivo

En celular o tablet casi nunca hay lector físico, así que había que escribir el SKU a mano. En la copia de producción de smallposv2, 1,345 de los 2,400 productos activos tienen como SKU un EAN-13 de fábrica, así que la cámara los encuentra directo.

## Historias de usuario

- Como **cajero**, quiero escanear productos con la cámara del celular para venderlos sin escribir el SKU.
- Como **almacenista**, quiero escanear con la cámara en el ajuste masivo, las compras y los traspasos para capturar rápido lo que cuento o recibo.
- Como **supervisor**, quiero buscar un producto en Productos, Inventario o Reportes escaneando su código.
- Como **administrador**, quiero llenar el SKU de un producto o de una variante escaneando su código, para no escribirlo a mano ni equivocarme.

## Archivos modificados

| Archivo | Cambio |
|---|---|
| `frontend/package.json` | Dependencias `barcode-detector` 3.2.5 y `zxing-wasm` 3.1.8, la del `.wasm` que se importa con `?url`; `@vitejs/plugin-basic-ssl` 1.2.0 de desarrollo. |
| `frontend/vite.config.js` | HTTPS opcional del servidor de desarrollo con `VITE_DEV_HTTPS=true`, para probar la cámara desde un celular por la IP de la PC. |
| `frontend/src/components/Pos/Pos.jsx` | Botón de cámara junto al buscador y `handleCameraScan` (modo continuo, con el aviso de stock). Con la vista abierta, el buscador no toma el foco. |
| `frontend/src/components/Inventory/modals/BulkAdjustModal.jsx`, `TransferModal.jsx` | Botón y `handleCameraScan` (modo continuo). |
| `frontend/src/components/Purchases/PurchaseLines.jsx` | Botón y `handleCameraScan` (modo continuo). Sirve para Compras y para la compra desde el POS. |
| `frontend/src/components/Products/Products.jsx`, `Inventory/tabs/StockTab.jsx`, `Orders/tabs/SoldProductsTab.jsx`, `Reports/tabs/InventoryTab.jsx`, `Reports/tabs/RotationTab.jsx` | Botón y `handleScan` (una lectura que busca de inmediato). |
| `frontend/src/components/Products/modals/ProductModal.jsx`, `products.css` | Botón en el SKU del producto y en el de cada variante. El SKU de la variante ocupa también la columna de 80 px. |

## Archivos agregados

| Archivo | Qué es |
|---|---|
| `frontend/src/components/Common/scanner/CameraScanButton.jsx` | Botón que aparece solo en celular o tablet con cámara; abre la vista. Props: `onScan`, `continuous`, `label`, `className`, `disabled`, `onClose`. |
| `frontend/src/components/Common/scanner/CameraScanner.jsx` | Vista de cámara: recorte al recuadro, confirmación, linterna, avisos, errores y liberación de la cámara. `onScan(code)` puede devolver `{ close, message, tone }`. |
| `frontend/src/components/Common/scanner/scanConfirm.js` | Formatos, regla de 2 lecturas y los 1.5 s sin repetir. |
| `frontend/src/components/Common/scanner/barcodeEngine.js` | Detector nativo o ZXing-C++ en WebAssembly, cargado bajo demanda. |
| `frontend/src/components/Common/scanner/skuMatch.js` | Coincidencia exacta de SKU (simple, variante o producto variable) y los avisos. |
| `frontend/src/components/Common/scanner/useCameraScanAvailable.js` | Breakpoint y cámara disponible. |
| `frontend/src/components/Common/scanner/scanner.css` | Estilos `cam-`. |
| `frontend/src/components/Common/scanner/__mocks__/CameraScanButton.jsx` | Doble para los tests de las pantallas: `scanCode(code, label)` "lee" un código y `scanMode(label)` dice si es continuo. |
| Tests | `scanConfirm.test.js`, `skuMatch.test.js`, `CameraScanButton.test.jsx`, `PosCameraScan.test.jsx`, `Inventory/modals/cameraScan.test.jsx`, `PurchaseLines.test.jsx`, `StockTab.test.jsx`, `SoldProductsTab.test.jsx`, y casos nuevos en `Products`, `ProductModal`, `InventoryTab` y `RotationTab`. |

## Tareas realizadas

- [x] Componente de escáner con cámara.
- [x] Modo continuo en POS, Ajuste masivo, Traspaso y Compras.
- [x] Una lectura en Productos, Stock, Valuación, Rotación y Productos vendidos.
- [x] Campos SKU del formulario de producto.
- [x] Esta documentación.

## Criterios de aceptación

Implementada en smallpos-saas (hoy YoVendo) con la Spec 40 (`specs/40-scan-with-camera-payment-methods-csv.md`), terminada el 2026-12-10. La evidencia de cada punto está en esa spec.

- [x] En el celular, el POS, Compras, Existencias, Traspasos, el ajuste masivo y Productos tienen el botón de escanear, y en la computadora no.
- [x] Un código aceptado hace lo mismo que escribirlo y presionar Enter, sin repetirse.
- [x] Solo se acepta el código del recuadro, leído igual dos veces seguidas. También lee QR.
- [x] El SKU del producto y el de cada variante se llenan con la cámara.
- [x] La cámara funciona en el celular con HTTPS en local.
- [x] El usuario lo revisó en el celular, y los tests del backend y del frontend pasan.

**Diferencias con smallposv2:**
- **Dónde está:** no se agregó en Valuación, Rotación ni Productos vendidos. La Spec 40 dejó fuera los buscadores de Ventas, Devoluciones y Reportes.
- **Cuándo aparece:** en dispositivos táctiles (`pointer: coarse`) con cámara, no por el ancho de la pantalla.
- **Lectura:** el mismo código se ignora durante 2 s, no 1.5 s; también lee EAN-8, y hay zoom si el celular lo tiene.
- **UPC:** si no encuentra el código, prueba sus otras formas (con o sin el 0 inicial, y el UPC-E expandido).
- **Ajuste masivo y Traspaso:** leer un producto que ya está en la lista le suma 1, en lugar de avisar que ya está.

## Notas para portar a smallpos-saas

- **Solo frontend:** no hay cambios de backend ni de esquema, ni nada por tenant. Las búsquedas son las mismas que ya usa cada pantalla con el lector físico.
- **HTTPS:** el navegador solo da la cámara en un contexto seguro. Cada dominio de tenant tiene que servirse por HTTPS; en `localhost` funciona sin él. Para probar en desarrollo desde un celular, `VITE_DEV_HTTPS=true` sirve Vite por HTTPS con un certificado propio.
- **Nginx y el `.wasm`:** el build deja `assets/zxing_reader-*.wasm`. `nginx:alpine` ya lo sirve como `application/wasm`; si se usa otra imagen, hay que revisar el tipo MIME.
- **Dependencias en Docker:** después de agregar `barcode-detector` y `zxing-wasm`, hay que instalar en el contenedor del frontend (`npm install` o reconstruir), porque `node_modules` vive en su propio volumen.
- **Pantallas con `BranchContext`:** en saas, las búsquedas de cada pantalla mandan el alcance de sucursal; `handleCameraScan` usa la misma llamada que el Enter de esa pantalla, así que hereda el mismo alcance.
- **Escape:** la vista lo detiene (`stopPropagation`) para no cerrar también el modal que la abrió, porque `ProductModal` escucha Escape en `window`.
- **Mismo código enfrente:** con el mismo código frente a la cámara, el modo continuo lo vuelve a aceptar cada ~1.5 s. En el POS eso suma una unidad cada vez, hasta el stock.
