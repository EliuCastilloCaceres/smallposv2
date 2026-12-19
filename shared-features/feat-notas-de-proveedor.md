# feat: Notas de venta de proveedores en Compras

| Estado | Tipo | Origen | Destino | Commit origen | Fecha |
|---|---|---|---|---|---|
| **Borrador** | feat | smallposv2 | smallpos-saas | Commit de la spec 18 | 2026-12-19 |

## Resumen

El formulario de compra captura la nota del proveedor tal como viene, en el módulo Compras y en el POS, y su total cuadra con el de la nota.

- **Impuestos:** botones **IEPS %** (8) e **IVA %** (16), con el porcentaje editable, que suman el impuesto al costo de todas las líneas: `costo = capturado × (1 + IEPS) × (1 + IVA)`.
  - Apagarlos regresa al costo capturado exacto.
  - Un costo editado con los impuestos ya sumados queda "Ajustado a mano" y los botones no lo cambian hasta **Restablecer**.
  - El costo de una línea nueva empieza vacío, con el actual a la vista.
- **Regalos:** cada línea lleva piezas pagadas y de regalo.
  - Si el producto (o una variante suya) se paga en la compra, el costo se reparte entre todas las piezas: 24 a $20.00 con 12 de regalo → $13.33.
  - Si no, entra a su costo actual y suma $0.00. Si no tiene costo, la línea lo pide.
- **Descuento** en pesos con su concepto, obligatorio: baja el costo de los productos en proporción al importe de cada línea.
- **Cambios:** sale un producto y entra la misma cantidad, del mismo o de otro, sin costo ni efecto en el total. El que entra por otro toma el costo del que sale, promediado con su existencia.
- **Devoluciones / notas de crédito:** las piezas salen del inventario y el monto acreditado se resta del total. No cambian costos.
- **Total según la nota** (opcional): si se captura, es el total de la compra.
  - Una diferencia de hasta $1.00 se guarda sola como "Ajuste por redondeo".
  - Una mayor pide confirmación y se guarda como "Diferencia contra la nota". Sin `confirm_difference`, el backend responde 400.
- **Costo promedio ponderado con 6 decimales:** se redondea solo al mostrarlo. El formulario de producto lo muestra con 2 y lo manda solo si se edita.
- **Orden al guardar:** entradas → cambios → devoluciones, en una transacción. Si falta stock, 409 y no se guarda nada.
- **Cancelación:** revierte también regalos, devoluciones y cambios, todo o nada. El costo no se recalcula.
- **Movimientos de inventario nuevos:** `purchase_return`, `purchase_return_cancelled`, `supplier_exchange_out` y `supplier_exchange_in`.
- **Reporte de compras por producto:** suma las piezas con regalos y lo pagado con su parte del descuento. `outsideLines` trae las devoluciones y los ajustes, que no son de ningún producto, y la pestaña lo avisa.

Spec completa: [`specs/18-notas-de-proveedor.md`](../specs/18-notas-de-proveedor.md).

## Motivo

- Unos proveedores dan el costo con impuestos y otros sin ellos, y la suma se hacía aparte.
- Los regalos, cambios y devoluciones de la nota no se podían capturar, así que el inventario y el costo no reflejaban lo que se recibió y se pagó.
- El total no siempre cuadraba al centavo con la nota, y redondear el costo en cada compra acumulaba error en el promedio.

## Historias de usuario

- Como usuario que registra compras, quiero sumar IEPS e IVA con un botón para capturar el costo como viene en la nota.
- Como usuario que registra compras, quiero capturar regalos, cambios, devoluciones y descuentos para que el inventario y el total queden como la nota.
- Como administrador, quiero que el costo promedio considere lo que de verdad se pagó por pieza para conocer mi utilidad.

## Archivos modificados

- **Backend:** `src/services/purchaseService.js`, `src/services/reportService.js` y `src/services/inventoryService.js`.
- **Frontend:**
  - `Purchases/`: `purchaseForm.js`, `PurchaseLines.jsx`, `purchases.css`, `modals/PurchaseFormModal.jsx` y `modals/PurchaseDetailModal.jsx`;
  - `Inventory/tabs/MovementsTab.jsx`, `Reports/tabs/PurchasesTab.jsx` y `Products/modals/ProductModal.jsx`.
- Los tests de esos archivos, y `Pos/modals/CashMovementsModal.test.jsx`.

## Archivos agregados

- **Backend:** `migrations/019-widen-cost-precision.sql`, `migrations/020-add-supplier-notes.sql` y `src/helpers/purchaseCalc.js`, con sus tests y `tests/integration/purchases/supplier-notes.test.js`.
- **Frontend** (`Purchases/`): `ProductSearch.jsx` (el buscador que estaba en `PurchaseLines`), `TaxBar.jsx`, `PurchaseExtras.jsx`, `PurchaseSummary.jsx`, y los tests `purchaseForm.test.js` y `modals/PurchaseFormModal.notes.test.jsx`.

## Tareas realizadas

- [x] Costos a `decimal(16,6)`, campos de la nota y tablas `purchase_returns` y `purchase_exchanges`.
- [x] Cálculo en un helper puro, con tests unitarios.
- [x] Registro, cancelación, detalle y reporte por producto.
- [x] Formulario, detalle, movimientos de inventario, aviso del reporte y costo en Productos.
- [x] QA sobre un clon de la copia de producción.

## Criterios de aceptación

- [x] Existencia 8 a $15.12 y compra de 1 a $20.00 → costo 15.662222 ($15.66).
- [x] 24 a $20.00 con 12 de regalo, sin existencia → costo 13.333333 ($13.33), 36 piezas y total de $480.00.
- [x] Total calculado de $1,000.37 con nota de $1,000.00 → ajuste de −$0.37, total de $1,000.00 y costo sin cambio.
- [x] 10 a $20.00 con devolución de 2 por $40.00 → total de $160.00, existencia +10 −2.
- [x] $20.00 con IEPS 8 % e IVA 16 % → 25.056; al apagarlos, $20.00.
- [x] Un cambio de 2 piezas de $18.00 por otro producto con 4 a $15.00 → el que entra queda en $16.00.
- [x] Cancelar revierte entradas, cambios y devoluciones.

## Notas para portar a smallpos-saas

- **Depende de** [`feat-modulo-de-compras.md`](feat-modulo-de-compras.md) (spec 14) y [`feat-reporte-de-compras.md`](feat-reporte-de-compras.md) (spec 16). El buscador extraído usa el botón de cámara de [`feat-escaner-con-camara.md`](feat-escaner-con-camara.md) (spec 17); si todavía no está, se porta sin él.
- **Migraciones:** van en la base de cada tenant. La 019 cambia el tipo de `products.purchase_price`: conviene revisar el tiempo en el tenant con más productos.
- **Costo con 6 decimales:** todo lo que muestre `purchase_price` debe redondear solo al mostrar, y ningún formulario debe regresarlo redondeado si no se editó.
- **Permisos:** sin cambios; usa los de Compras.
- **Regla duplicada:** el límite de $1.00 está en `backend/src/helpers/purchaseCalc.js` y en `frontend/src/components/Purchases/purchaseForm.js`. Si cambia, cambia en los dos.
