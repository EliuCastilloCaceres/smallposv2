# 17 — Escáner de códigos con la cámara del celular

| Estado | Fecha de creación | Última actualización |
|---|---|---|
| **Terminada** | 2026-12-07 | 2026-12-07 |

## Objetivo

Hoy los códigos de barras solo se leen con un lector físico, que escribe el código en el buscador y manda Enter. En celular o tablet casi nunca hay lector, así que el usuario tiene que escribir el SKU a mano.

Esta spec agrega un **botón de cámara** en los buscadores de productos y en los campos SKU del formulario de producto, solo en vistas de celular y tablet. El botón abre un **escáner de precisión**: confirma cada código antes de aceptarlo, para evitar lecturas falsas. El código leído hace lo mismo que un lector físico en esa pantalla.

Es para cajeros, almacenistas, supervisores y administradores que trabajan desde el celular.

**Base que ya existe:**
- **Escaneo por Enter:** en el POS (`Pos.jsx`, `handleSearchKeyDown`), el ajuste masivo (`BulkAdjustModal.jsx`) y las compras (`PurchaseLines.jsx`), Enter busca de inmediato y resuelve por SKU exacto:
  - el SKU de un producto simple o de una variante lo agrega;
  - el SKU de un producto variable muestra sus variantes;
  - si no hay coincidencia exacta, queda como búsqueda normal.
- **Etiquetas propias:** se imprimen en **CODE128** con el SKU (`PrintBarcodesModal.jsx`).
- **Breakpoint móvil del POS:** `(max-width: 1024px)` (`Pos.jsx`). Abajo de ese ancho, el POS oculta la cuadrícula.
- **Producción ya usa HTTPS** (respuesta del usuario, 2026-12-07). El navegador solo da acceso a la cámara en un contexto seguro.
- **Escáneres en el frontend:** no hay ninguna librería para leer códigos. `jsbarcode` y `bwip-js` solo los generan.

## Historias de usuario

- Como **cajero**, quiero escanear productos con la cámara del celular para venderlos sin escribir el SKU.
- Como **almacenista**, quiero escanear con la cámara en el ajuste masivo, las compras y los traspasos para capturar rápido lo que cuento o recibo.
- Como **supervisor**, quiero buscar un producto en Productos, Inventario o Reportes escaneando su código.
- Como **administrador**, quiero llenar el SKU de un producto o de una variante escaneando su código, para no escribirlo a mano ni equivocarme.

## Alcance

**Incluye**
- Un componente compartido de escáner con cámara (botón y vista de cámara), en `components/Common/`.
- El botón de cámara en estas pantallas (decisión 1):
  - **POS:** venta y compra desde el POS.
  - **Ajuste masivo** (Inventario).
  - **Compras:** formulario de compra.
  - **Productos.**
  - **Inventario:** pestaña Stock y modal de Traspaso.
  - **Reportes:** Valuación de inventario y Rotación.
  - **Ventas:** pestaña Productos vendidos.
- El botón de cámara en los **campos SKU del formulario de producto** (`ProductModal.jsx`), al crear y al editar: el SKU del producto y el de cada variante (decisión 9). El formulario es el mismo en Productos y al editar desde Valuación y Rotación.
- La lectura de CODE128, EAN-13, UPC (A y E) y QR (decisión 3).
- Tests de todo lo anterior.
- **Documentación en `shared-features/`:** sí, como `feat-escaner-con-camara.md` (decisión 8 del usuario, 2026-12-07).

**No incluye**
- El escáner en escritorio, ni en pantallas de más de 1024 px.
- Cambios en el backend. La búsqueda por SKU ya existe.
- Buscar por un código distinto del SKU, como un campo nuevo para el código de fábrica. El código leído se busca como el SKU, igual que con el lector físico.
  - **Ojo:** un EAN de fábrica solo encuentra el producto si su SKU es ese mismo EAN.
- Escanear en buscadores que no son de productos, como clientes, ventas o devoluciones.
- Cambiar zoom o cámara (decisión 5).
- Configurar HTTPS en producción: ya lo tiene. En desarrollo sí se agrega, opcional (requisito 19).

## Requisitos

### Cuándo aparece el botón (decisión 4)
1. El botón de cámara (ícono `bi-upc-scan`, con título "Escanear con la cámara") aparece junto al buscador de cada pantalla del alcance solo si se cumplen las dos condiciones:
   - **vista de celular o tablet:** el ancho de la ventana coincide con `(max-width: 1024px)`, el mismo breakpoint del POS;
   - **la cámara se puede usar:** hay contexto seguro (HTTPS o `localhost`) y existe `navigator.mediaDevices.getUserMedia`.
2. Si la ventana cambia de ancho, el botón aparece o desaparece. Si la vista de cámara está abierta y la ventana pasa a escritorio, la vista sigue abierta hasta que el usuario la cierre.

### Vista de cámara
3. La vista de cámara ocupa toda la pantalla. Abre la **cámara trasera** (`facingMode: environment`) con la mayor resolución que el dispositivo dé hasta 1920×1080, y pide enfoque continuo donde el navegador lo permita.
4. Lleva un **recuadro guía** al centro, con el texto *"Centra el código dentro del recuadro"*. Solo se aceptan los códigos que estén dentro del recuadro.
5. La vista tiene estos botones:
   - **Cerrar** (×);
   - **Linterna**, solo si la cámara la soporta (decisión 5).
6. La cámara se apaga y se liberan sus recursos en cada uno de estos casos:
   - al cerrar la vista;
   - al salir de la pantalla;
   - cuando la pestaña pasa a segundo plano.

   Al volver a la pestaña con la vista abierta, la cámara se reanuda.
7. **Errores**, con un mensaje en español dentro de la vista y el botón Cerrar:
   - si el usuario niega el permiso: *"No se pudo usar la cámara. Revisa que el navegador tenga permiso para usarla."*;
   - si no hay cámara o está ocupada: *"No se encontró una cámara disponible."*

### Precisión (decisión 6)
8. Solo se leen CODE128, EAN-13, UPC-A, UPC-E y QR. Un EAN-13 que empieza con `0` y un UPC-A con los mismos dígitos se entregan como el código leído, tal cual, sin convertirlos.
9. **Lectura confirmada:** un código se acepta solo si sale **igual en 2 lecturas seguidas**. Si en medio sale otro código o una lectura vacía, la cuenta vuelve a empezar.
10. **Sin repeticiones:** después de aceptar un código, el mismo código se ignora durante **1.5 s**. Un código distinto se acepta de inmediato, siempre que también se confirme.
11. **Aviso de lectura** (decisión 5): al aceptar un código hay un bip corto y una vibración corta, donde el dispositivo lo permita. El recuadro se pone verde por un momento.

### Qué hace el código leído (decisión 2)
12. El código leído se trata igual que si un lector físico lo hubiera escrito en el buscador y mandado Enter. Cada pantalla conserva sus reglas actuales.
13. **Modo continuo** en **POS, Ajuste masivo, Compras y Traspaso:**
    - la vista sigue abierta después de cada lectura;
    - si el código es el SKU de un producto simple o de una variante, se agrega como hoy, y abajo de la vista aparece un aviso breve con el nombre de lo que se agregó;
    - si no hay coincidencia exacta, aparece en la vista el aviso *"No se encontró un producto con el código «…»"* y la cámara sigue leyendo;
    - si la pantalla necesita que el usuario elija o confirme algo (el SKU de un producto variable, producto agotado en el POS, etc.), la vista se cierra y la pantalla sigue como si el código hubiera llegado por Enter.
14. **Una lectura** en **Productos, Stock de Inventario, Valuación, Rotación y Productos vendidos:**
    - la vista se cierra al aceptar el primer código;
    - el código queda escrito en el buscador y se busca de inmediato, sin esperar el retraso de la búsqueda mientras se escribe.

### Campos SKU del formulario de producto (decisión 9)
15. El campo SKU del producto y el SKU de cada variante llevan el botón de cámara, con las mismas condiciones del requisito 1, al crear y al editar.
    - **Modo:** una lectura. La vista se cierra al aceptar el primer código.
    - **Resultado:** el código **reemplaza** lo que tuviera el campo, y el campo queda con el foco.
    - **Sin cambios al guardar:** el formulario no hace ninguna validación nueva. Al guardar se aplican las mismas reglas de hoy, incluida la de un SKU repetido.

### Librería (propuesta, la aprueba el usuario con la spec)
16. Se agrega la librería **`barcode-detector`**:
    - usa el `BarcodeDetector` nativo del navegador cuando existe (Chrome en Android);
    - si no existe, usa **ZXing-C++ compilado a WebAssembly** (Safari en iPhone y iPad, Firefox).

    Es el mismo motor en todos los dispositivos, y es de los más precisos.
17. El archivo `.wasm` se sirve desde la propia app, no desde un CDN. Solo se descarga cuando se abre la vista de cámara la primera vez, así que no hace más lenta la carga de las pantallas.

### Documentación
18. `shared-features/feat-escaner-con-camara.md` documenta la spec con la estructura de `sf-index.md` y se agrega al índice.

### HTTPS en desarrollo (cambio del 2026-12-07)
19. Para probar la cámara desde un celular contra el entorno de desarrollo, el servidor de Vite se puede servir por **HTTPS** con un certificado propio (`@vitejs/plugin-basic-ssl`):
    - solo si la variable `VITE_DEV_HTTPS` vale `true`. Sin ella, todo sigue por HTTP, como hoy;
    - el celular avisa una vez que el certificado no es de confianza; al aceptarlo, la app abre por `https://<IP de la PC>:<puerto>` y el botón de cámara aparece;
    - no cambia el build de producción ni los tests.

## Tareas

- [x] **T1. Componente de escáner** (requisitos 1–11, 16 y 17): botón, vista de cámara, confirmación de lectura, sin repeticiones, linterna, aviso de lectura, errores y liberación de la cámara.
  — tests, con la cámara y el detector simulados:
  - el botón solo aparece con ancho móvil y la cámara disponible;
  - un código se acepta solo tras 2 lecturas iguales seguidas;
  - el mismo código se ignora durante 1.5 s y otro distinto se acepta;
  - la linterna aparece solo si la cámara la soporta;
  - los mensajes de permiso negado y de cámara no encontrada;
  - la cámara se apaga al cerrar la vista y al desmontar el componente.
- [x] **T2. Modo continuo** en POS (venta y compra), Ajuste masivo, Compras y Traspaso (requisitos 12 y 13).
  — tests, con el escáner simulado:
  - un SKU simple y uno de variante se agregan y la vista sigue abierta;
  - un código sin coincidencia muestra el aviso y la vista sigue abierta;
  - el SKU de un producto variable cierra la vista y muestra las variantes;
  - en el POS, un producto agotado cierra la vista y abre su modal.
- [x] **T3. Una lectura** en Productos, Stock, Valuación, Rotación y Productos vendidos (requisitos 12 y 14).
  — tests, con el escáner simulado: el código queda en el buscador, se busca de inmediato y la vista se cierra.
- [x] **T4. Campos SKU del formulario de producto** (requisito 15).
  — tests, con el escáner simulado:
  - el botón aparece en el SKU del producto y en el de cada variante, al crear y al editar;
  - el código reemplaza lo que tenía el campo y la vista se cierra;
  - al guardar se envía el SKU escaneado.
- [x] **T5. Documentación** (requisito 18).
  — tests: no lleva tests de código.
- [x] **T6. HTTPS en desarrollo** (requisito 19).
  — tests: es configuración del servidor de desarrollo, sin tests de código; los del frontend y `vite build` siguen en verde. Se comprueba levantando el contenedor con y sin `VITE_DEV_HTTPS`.

## Criterios de aceptación

| # | Criterio | Evidencia |
|---|---|---|
| 1 | En un celular Android (Chrome) y en un iPhone (Safari), por HTTPS, la vista de cámara lee una etiqueta CODE128 impresa por el sistema, un EAN-13 de fábrica y un QR. | **Parcial, falta probar en los celulares.** 2026-12-07, copia de producción con un supervisor temporal, ya borrado: Edge sin ventana a 390 px, con una cámara falsa que muestra un código de barras (1920×1080). Edge en Windows no tiene `BarcodeDetector` nativo, así que leyó con ZXing-C++ en WebAssembly, el mismo motor que usa Safari en iPhone:<br>- **CODE128** `SANWICH` → SANDWICH POLLO;<br>- **EAN-13** `7500810032985` → pan bco bmb ch;<br>- **QR** `SOPA FRIA` → SOPA FRIA.<br>Falta que el usuario lo pruebe en un Android y en un iPhone reales, por HTTPS. |
| 2 | En el POS, escanear 3 productos seguidos los agrega al carrito sin cerrar la vista; repetir el mismo código antes de 1.5 s no lo agrega dos veces. | 2026-12-07, misma prueba con la cámara falsa, en una caja temporal ya borrada:<br>- el EAN-13 de pan bco bmb ch lo agregó con *"Agregado: pan bco bmb ch"* y la vista siguió abierta;<br>- con sabritas ori. papas (26 en existencia), el mismo código enfrente durante ~7 s dejó 3 unidades: una cada 1.5 s o más, nunca dos dentro de 1.5 s;<br>- el pan tiene 1 en existencia, así que no subió de 1 (ver el historial).<br>Cada prueba usa un solo video, así que los 3 productos distintos seguidos están en los tests `PosCameraScan` (simple, variante y repetido) y `CameraScanButton` (un código distinto se acepta de inmediato). Falta en un celular real. |
| 3 | En Ajuste masivo, Compras y Traspaso, el escaneo continuo agrega los productos igual que el lector físico. | Tests `Inventory/modals/cameraScan` (Ajuste masivo y Traspaso: simple, variante, repetido, sin coincidencia y producto variable) y `PurchaseLines` (lo mismo, y repetir suma 1 a la cantidad). 2026-12-07, capturas a 390 px: el botón aparece junto al buscador del Ajuste masivo, del Traspaso y de Nueva compra, sin scroll horizontal. |
| 4 | En Productos, Stock, Valuación, Rotación y Productos vendidos, escanear deja el código en el buscador, muestra el resultado y cierra la vista. | 2026-12-07, Productos con la cámara falsa a 390 px: con cada uno de los 3 formatos, la vista se cerró sola, el código quedó en el buscador y la lista mostró solo ese producto (*"1 producto encontrado"*). Las otras cuatro pantallas, en los tests `StockTab`, `InventoryTab`, `RotationTab` y `SoldProductsTab`: el código queda en el buscador y la consulta sale de inmediato con `search` y la página 1. |
| 4b | Al crear un producto con variantes y al editar uno, escanear llena el SKU del producto y el de una variante, y el producto se guarda con esos SKU. | 2026-12-07, Nuevo producto con la cámara falsa a 390 px: el EAN-13 reemplazó "ESCRITO" en el SKU, el campo se quedó con el foco y el formulario siguió abierto. No se guardó, para no crear un producto en la copia. Guardar se prueba en `ProductModal`: al crear, el SKU y el de la variante van en el POST; al editar, los dos reemplazan a los anteriores y van en el PUT. |
| 5 | El botón no aparece en escritorio (más de 1024 px), sí en celular y tablet, y no aparece si no hay cámara o no hay HTTPS. | 2026-12-07, capturas de las 8 pantallas (Stock, Ajuste masivo, Traspaso, Nueva compra, Nuevo producto, Productos vendidos, Valuación y Rotación):<br>- a 1366 px, 0 botones de cámara;<br>- a 390 px, uno por buscador y 3 en Nuevo producto con una variante;<br>- sin scroll horizontal en ninguna.<br>Sin cámara o sin contexto seguro, tests `CameraScanButton`. |
| 6 | Al cerrar la vista o salir de la pantalla, la cámara se apaga: el indicador de cámara del celular desaparece. | Tests `CameraScanButton`: el track se detiene al cerrar, con Escape, al desmontar la pantalla y en segundo plano, y la cámara vuelve a pedirse al regresar. 2026-12-07, en Edge: después de leer, no queda ningún `<video>` en la página. Falta ver el indicador de cámara en un celular real. |
| 7 | `shared-features/feat-escaner-con-camara.md` existe y está en el índice. | `shared-features/feat-escaner-con-camara.md`, en **Borrador**, en la tabla de `sf-index.md`. |
| 8 | Los tests del backend y del frontend pasan, y el frontend compila con `vite build`. | 2026-12-07: backend 459/459 (52 archivos) y frontend 406/406 (50 archivos). `vite build` compila y separa `zxing_reader-*.wasm` (946 kB) y `ponyfill-*.js` (45 kB), que solo se cargan al abrir la cámara. |
| 9 | Con `VITE_DEV_HTTPS=true`, la app de desarrollo abre por HTTPS desde el celular y muestra el botón de cámara; sin la variable, sigue por HTTP. | **Parcial, falta abrirla desde el celular.** 2026-12-07, con `VITE_DEV_HTTPS=true` en el override local `docker-compose.alt.yml`: Vite arranca en `https://`, y `https://localhost:5372/login` y `https://192.168.1.83:5372/login` responden 200. La API pasa por el proxy (`POST /api/auth/login` responde 401 con credenciales falsas) y `http://` ya no responde en ese puerto. Sin la variable, la config no carga el plugin: los tests (406/406) y `vite build` no cambian. |

## Dudas abiertas

- _Ninguna._ La librería (requisitos 16 y 17) y el comportamiento al tener que elegir variante o confirmar algo (requisito 13) son propuestas: se aprueban con la spec.

## Historial de cambios

| Fecha | Cambio | Aprobado por |
|---|---|---|
| 2026-12-07 | Antes de redactar se resolvieron 8 dudas:<br>1. Pantallas: POS (venta y compra), Ajuste masivo, Compras, Productos, Inventario (Stock y Traspaso), Reportes (Valuación y Rotación) y Productos vendidos.<br>2. Modo según la pantalla: continuo donde se agregan varios productos y una lectura en los buscadores.<br>3. Formatos: CODE128, EAN-13/UPC y QR.<br>4. Vista móvil: celular y tablet (hasta 1024 px).<br>5. Ayudas: sonido y vibración, y linterna. Sin zoom ni cambio de cámara.<br>6. Precisión: 2 lecturas iguales seguidas, recuadro guía y 1.5 s sin repetir el mismo código.<br>7. Producción ya usa HTTPS.<br>8. Se documenta en `shared-features/`. | Usuario |
| 2026-12-07 | Creación de la spec, en **Borrador**. | — |
| 2026-12-07 | Cambio pedido por el usuario: el botón de cámara también va en los campos SKU del formulario de producto (decisión 9: el del producto y el de cada variante, al crear y al editar). Se agregan el requisito 15, la T4 y el criterio 4b, y se renumeran los requisitos 15–17 (ahora 16–18) y la tarea de documentación (ahora T5). | Usuario |
| 2026-12-07 | Pasa a **Lista**, con la librería `barcode-detector` y el cierre de la vista cuando la pantalla pide elegir o confirmar algo (requisitos 13, 16 y 17). | Usuario |
| 2026-12-07 | Implementación de T1–T5, con la evidencia de los criterios. Se agregan `barcode-detector` 3.2.5 y `zxing-wasm` 3.1.8 (la segunda, para servir el `.wasm` desde la app). Detalles que surgieron al probar, **pendientes de aprobación del usuario**:<br>1. **Recuadro 4:3, al centro exacto del video** (requisito 4). Con 5:3, y empujado hacia arriba por el texto de ayuda, un QR no cabía completo y se rechazaba.<br>2. **Tercer mensaje de error** (requisito 7): *"No se pudo iniciar el lector de códigos. Cierra y vuelve a intentarlo."*, si no carga el motor.<br>3. **Avisos cuando no se agrega nada** (requisito 13). En el POS, si el carrito ya tiene todo el stock: *"No hay más existencias de …"*; antes decía "Agregado" aunque la cantidad no subía, porque el carrito no pasa del stock, igual que con Enter. En Ajuste masivo y Traspaso, un producto que ya está en la lista: *"Ya está en la lista: …"*.<br>4. **Escape** cierra solo la cámara, no el formulario de producto que la abrió.<br>5. **SKU de la variante:** con el botón ocupa también la columna vacía de 80 px de la fila, para no quedar angosto; en escritorio, el campo queda un poco más ancho.<br>6. En las barras de filtros que se desplazan a lo ancho, el buscador conserva sus 180 px y el botón va aparte.<br>La prueba con la cámara falsa usó un supervisor y una caja temporales en `marksexpressv2`, ya borrados junto con su sesión y sus tokens. | — |
| 2026-12-07 | Cambio pedido por el usuario: desde el celular la app de desarrollo solo abre por HTTP, así que el navegador no da la cámara y el botón no aparece. Se agrega HTTPS opcional en el servidor de desarrollo (requisito 19, T6 y criterio 9). | Usuario |
| 2026-12-07 | Implementación de la T6: `@vitejs/plugin-basic-ssl` 1.2.0 como dependencia de desarrollo y `VITE_DEV_HTTPS` en `vite.config.js`. Con HTTPS, la app de desarrollo ya no responde por `http://` en ese puerto. | — |
