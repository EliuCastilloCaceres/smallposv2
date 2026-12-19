# 18 — Notas de venta de proveedores en Compras

| Estado | Fecha de creación | Última actualización |
|---|---|---|
| **Terminada** | 2026-12-18 | 2026-12-19 |

## Objetivo

El formulario de compra (spec 14) captura por línea una cantidad y un costo unitario, y el total es la suma de las líneas. Las notas de los proveedores traen más cosas:
- unos dan el costo **con impuestos incluidos** y otros **antes de IEPS e IVA**;
- incluyen **piezas de regalo**, **cambios** de producto, **devoluciones** que descuentan dinero y **descuentos**;
- su total no siempre cuadra al centavo con la suma de las líneas.

Esta spec permite capturar la nota tal como viene o sumarle los impuestos con un botón, y que el total cuadre, sin romper el costo promedio ponderado. Es para quienes registran compras, en el módulo Compras y en el POS.

**Base que ya existe:**
- **Costo:** `purchaseService.computeNewCosts` calcula el promedio ponderado con la existencia de todas las sucursales antes de la compra, y lo redondea al centavo. `products.purchase_price` y los costos de `purchase_items` son `decimal(12,2)`.
- **Inventario:** `stockService.applyStockMovement` responde 409 si falta stock.
- **Caja:** una compra pagada desde caja crea su salida por el total, y al cancelarla con la sesión abierta, su reingreso.
- **Formulario:** `PurchaseFormModal.jsx`, `PurchaseLines.jsx` y `purchaseForm.js`, que también usa el POS. Hoy el costo unitario empieza con el costo actual del producto.
- **Reporte de compras (spec 16):** por proveedor y sucursal suma `purchases.total`; por producto suma `purchase_items.subtotal` y `quantity`.

## Historias de usuario

- Como **almacenista**, quiero sumar el IEPS y el IVA a todos los costos con un botón, y quitarlos, para capturar igual las notas con y sin impuestos incluidos.
- Como **almacenista**, quiero registrar las piezas de regalo, para que el inventario suba y el costo sea el real.
- Como **almacenista**, quiero registrar los cambios y las devoluciones en la misma nota, para que el inventario y lo pagado cuadren.
- Como **supervisor**, quiero capturar el descuento de la nota y su concepto, para saber por qué pagué menos.
- Como **almacenista**, quiero comparar el total con el de la nota, para detectar errores y absorber los centavos de redondeo.

## Alcance

**Incluye**
- Botones de IEPS e IVA con su porcentaje editable, y Restablecer.
- Piezas de regalo, cambios, devoluciones / notas de crédito y descuento con concepto.
- Total según la nota, con ajuste por redondeo automático.
- Costo con 6 decimales.
- Detalle, cancelación y reporte de compras con todo lo anterior.
- Tests de todo lo anterior.
- **Documentación en `shared-features/`:** sí, como `feat-notas-de-proveedor.md` (decisión 4).

**No incluye**
- Configuración fiscal por producto, IEPS por cuota, "IVA acreditable", pestaña "Negocio" y permisos nuevos (decisión 8).
- Impuestos distintos por línea: los botones aplican a todas (decisión 11). Una excepción se corrige editando su costo.
- Repartir el costo entre el producto comprado y otro producto de regalo.
- Cuentas por pagar (decisión 1): la compra se considera pagada al registrarla.
- Notas sin ninguna compra, solo con cambios o devoluciones.
- Más de 2 decimales en el costo congelado de ventas y apartados.
- Recalcular el costo al cancelar (spec 14, requisito 18) y convertir las compras ya registradas.

## Requisitos

### Costo e impuestos
1. Arriba de las líneas van **IEPS %** (8 por defecto) e **IVA %** (16 por defecto). Cada uno es un botón que se enciende y se apaga, junto a su porcentaje editable: mayor a 0, hasta 100 y con hasta 4 decimales. Empiezan apagados: si la nota ya incluye los impuestos, se captura tal cual.
2. Cada línea recuerda su **costo capturado**, que es el que se escribe con los dos botones apagados. El costo de la línea es:

   `costo = capturado × (1 + IEPS) × (1 + IVA)`, solo con los impuestos encendidos. El IVA va sobre el precio más el IEPS (decisión 6).

   - Aplica a **todas las líneas**. Una línea que se agrega con un botón encendido captura su costo antes de impuestos y los recibe al salir del campo.
   - Apagar un botón o cambiar su porcentaje recalcula desde el costo capturado, sin dividir, así que se regresa exactamente al valor anterior.
   - Ejemplo: $20.00 con IEPS 8 % = $21.60; con IVA 16 % además = $25.056.
3. **El costo siempre se puede editar.** Si ya tenía impuestos aplicados, queda como costo final con la marca **"Ajustado a mano"**: los botones ya no lo cambian hasta restablecer.
4. **Restablecer** apaga los dos botones, quita las marcas y regresa cada costo al capturado. No cambia cantidades ni las demás secciones.
5. El costo de una línea nueva empieza **vacío**, con el costo actual a la vista como referencia (decisión 16).
6. La compra guarda los porcentajes aplicados, y cada línea su costo capturado y su costo final, con 6 decimales.

### Regalos
7. Cada línea tiene **cantidad pagada** y **regalo**, de 0 en adelante y con hasta 3 decimales; su suma es mayor a 0. Todas las piezas entran al inventario, y solo las pagadas suman al total.
8. **Regalo de un producto que está en la compra:** su costo se reparte entre todas las piezas. Ejemplo: 24 a $20.00 + 12 de regalo = $480 / 36 = **$13.33**. Vale igual si el regalo es de otra variante del mismo producto, porque el costo es del producto.
9. **Regalo de un producto que no está en la compra** (decisión 14): se agrega como una línea con 0 pagadas.
   - Entra al inventario a su **costo actual**, así que su costo no cambia, ni el de los productos comprados. Suma $0.00 al total.
   - Si no tiene costo (0), la línea pide uno, para que ningún producto quede en $0.

### Descuento
10. **Descuento:** un monto en pesos, con centavos, y su **concepto**, obligatorio si hay descuento, de hasta 100 caracteres. Se resta del total, con los impuestos ya sumados.
11. El descuento **baja el costo** de los productos pagados, repartido en proporción al importe de cada línea (decisión 15). Ejemplo: 10 a $20.00 y 5 a $40.00 con $40.00 de descuento quedan a $18.00 y $36.00.

### Costo promedio ponderado
12. Se conserva la fórmula de la spec 14 (requisito 9), una vez por producto:

    `costo nuevo = (E × C + valor de sus líneas) / (E + piezas recibidas)`

    - El valor de una línea es `pagadas × costo − su parte del descuento`; el de una línea del requisito 9, `regalo × costo actual`.
    - Si E ≤ 0 o C = 0, el costo nuevo es `valor / piezas recibidas`. Un producto que solo llega de regalo y tiene costo siempre lo conserva.
13. El costo se guarda con 6 decimales (`decimal(16,6)`) y solo se redondea al mostrarlo. El formulario de producto muestra el costo a 2 decimales y solo lo manda si se edita, para que guardar otro campo no lo redondee.

### Cambios
14. Sección **"Cambios"**: el producto que **sale** y la cantidad, sin costo. Por defecto **entra** el mismo producto; se puede elegir otro producto u otra variante (decisión 17). Sale y entra la misma cantidad, pieza por pieza, y nunca cambia el total.
15. Cada cambio registra una salida (`supplier_exchange_out`) y una entrada (`supplier_exchange_in`). Las piezas que salen deben estar en el stock; si no, responde 409 y no se registra nada.
    - **Mismo producto:** el stock y el costo no cambian. Si entra otra variante, el stock pasa de una a la otra.
    - **Otro producto** (decisión 17): el que entra toma el costo del que sale y se promedia con su existencia. Ejemplo: salen 2 cocas con costo de $18.00 y entran 2 Fantas, que tenían 4 piezas a $15.00: (4 × 15 + 2 × 18) / 6 = **$16.00**. El costo de la coca no cambia.
      - Se calcula después de las líneas de la compra, con las existencias y los costos que dejan.
      - Si el que entra no tiene existencia o costo, toma el del que sale. Si el que sale no tiene costo, el que entra conserva el suyo.
      - Un producto que sale en un cambio no puede entrar en otro cambio de la misma compra.
    - Si el proveedor cobra o descuenta una diferencia, o las cantidades no son iguales, no es un cambio: se captura como una **devolución** del que sale y una **línea de compra** del que entra.

### Devoluciones / notas de crédito
16. Sección **"Devoluciones / Notas de crédito"**: producto (y variante), cantidad y **monto acreditado**, editable y mayor a 0.
17. Las piezas salen del inventario (`purchase_return`) y el monto se resta del total. No cambia el costo de ningún producto. Si falta stock, responde 409 y no se registra nada.
18. Primero se aplican las entradas de la compra, después los cambios y al final las devoluciones. No se repite un producto en las devoluciones, ni el mismo par (sale, entra) en los cambios.

### Total
19. `total calculado = Σ pagadas × costo − descuento − devoluciones`, redondeado al centavo solo al final.
20. **"Total según la nota"**, opcional, es lo que se paga al final, ya con descuento y devoluciones. Se muestra la diferencia (`nota − calculado`):
    - hasta **$1.00**, se guarda sola como **"Ajuste por redondeo"**;
    - si es mayor, avisa *"La diferencia contra la nota es de $X. Revisa la captura."* y solo deja guardar al confirmar; queda como **"Diferencia contra la nota"** (decisión 3). El backend responde 400 sin la confirmación.

    Ninguna de las dos cambia el costo. El límite de $1.00 es una constante.
21. El **total de la compra** es el de la nota o, si no se capturó, el calculado. Debe ser mayor a 0. Es el que usan la salida de caja, el reingreso, la lista y el reporte.

### Cancelación
22. Igual que en la spec 14. Además:
    - salen las piezas pagadas y las de regalo;
    - las devueltas vuelven a entrar (`purchase_return_cancelled`);
    - un cambio por otro producto u otra variante se revierte: vuelve a entrar lo que salió y sale lo que entró, con el motivo "Cancelación del cambio de la compra #id". Un cambio por el mismo producto no genera movimientos, porque no movió el stock;
    - primero se aplican las entradas y después las salidas; si falta stock para alguna, responde 409 y no se cancela nada;
    - el reingreso de caja es por el total de la compra.

### Pantallas, API y reporte
23. **Formulario:** lo anterior, con un resumen de subtotal, descuento, devoluciones, total calculado, total según la nota, diferencia y **total a pagar**. Cambios, Devoluciones y Descuento empiezan plegados. En móvil, los renglones se ven como tarjetas.
24. **Detalle:** lo mismo, con los porcentajes aplicados, el regalo y el costo antes y después, también el del producto que entra en un cambio por otro. Las compras anteriores se ven como hoy.
25. **Movimientos de inventario**, con su filtro: "Devolución a proveedor", "Devolución a proveedor cancelada", "Cambio con proveedor (sale)" y "Cambio con proveedor (entra)".
26. `POST /api/purchases` agrega:
    - en cada línea: `gift_quantity` y `captured_cost`;
    - en la compra: `ieps_rate`, `iva_rate`, `discount_amount`, `discount_concept`, `exchanges`, `returns`, `supplier_total` y `confirm_difference`.

    El servidor vuelve a calcular el costo promedio y los totales; no confía en los del cliente. Los errores dicen el renglón.
27. **Reporte de compras por producto:** suma las piezas recibidas, con regalos, y lo pagado por línea, ya con su parte del descuento. Las devoluciones y los ajustes solo bajan los totales por proveedor y sucursal, así que las dos sumas pueden no coincidir; la pestaña lo avisa.

### Migraciones
28. Cada una con su test:
    1. costos a `decimal(16,6)` en `products` y `purchase_items`;
    2. campos nuevos de `purchases` y `purchase_items`, y las tablas `purchase_returns` y `purchase_exchanges`. Las compras existentes conservan su total y sus líneas.

## Tareas

- [x] **T1. Migraciones** (requisitos 13 y 28).
  — tests: columnas, tablas y valores por defecto; los costos y las compras existentes no cambian.
- [x] **T2. Cálculo** (requisitos 2, 7–13 y 19–21), en el backend y en el frontend.
  — tests unitarios: los ejemplos de los requisitos, los criterios A–G y los redondeos.
- [x] **T3. API, cancelación y reporte** (requisitos 6–22, 26 y 27).
  — tests de integración: los criterios A–H contra la base, 409 por falta de stock sin registrar nada, validaciones, salida de caja y reingreso, y reporte por producto.
- [x] **T4. Formulario, detalle y producto** (requisitos 1–5, 13 y 23–25).
  — tests, con la API simulada: encender, apagar, editar y restablecer; las secciones; la confirmación; lo que se manda; el costo sin editar en Productos; las etiquetas.
- [x] **T5. QA y documentación:** copia de producción, capturas y `shared-features/`.
  — tests: no lleva tests de código.

## Criterios de aceptación

| # | Criterio | Evidencia |
|---|---|---|
| A | Limonada con existencia 8 a $15.12; se compra 1 a $20.00 → costo **$15.66** (guardado 15.662222). | 2026-12-19, clon de la copia de producción, por la API: costo de 15.12 a **15.662222**, existencia de 8 a 9. Tests `purchaseCalc` y `supplier-notes`. |
| B | 24 a $20.00 con 12 de regalo y existencia 0 → costo **$13.33** (guardado 13.333333); el stock sube 36 y el total es $480.00. | 2026-12-19, clon de la copia de producción, por la API: costo **13.333333**, existencia de 0 a 36, total de $480.00. Tests `purchaseCalc` y `supplier-notes`. |
| C | Total calculado $1,000.37 y nota de $1,000.00 → ajuste por redondeo de **$0.37** a favor, total $1,000.00, sin cambio en costos. | 2026-12-19, clon de la copia de producción, por la API: calculado 1000.37, ajuste **−0.37** (`rounding`), total de $1,000.00 y costo de 1000.37. Tests `supplier-notes` y `PurchaseFormModal.notes`. |
| D | 10 cocas a $20.00 con devolución de 2 por $40.00 → el stock sube 10 y baja 2, se pagan **$160.00** y el costo se calcula solo con las 10 recibidas. | 2026-12-19, clon de la copia de producción, por la API: de 10 piezas a $18.00, compra de 10 a $20.00 con devolución de 2: existencia de 18, total de **$160.00** y costo de 19.00 = (10×18 + 10×20) / 20. Tests `supplier-notes` y `purchaseForm`. |
| E | $20.00 con IEPS 8 % e IVA 16 % → $25.056. Apagarlos o restablecer regresa a $20.00 exactos. | 2026-12-19, clon: $20.00 capturado se guardó con costo de 25.056 (total de $25.06), y en pantalla los botones mostraron 25.056. El regreso a $20.00 exactos, al apagar y al restablecer, está en los tests `purchaseForm` y `PurchaseFormModal.notes`. |
| F | Un regalo que no está en la compra entra al inventario, suma $0.00 y conserva su costo. | 2026-12-19, desde el formulario, en el clon: 6 aguas de regalo fuera de la compra entraron, sumaron $0.00 y su costo siguió en $8.00. Tests `supplier-notes` y `PurchaseFormModal.notes`. |
| G | El descuento pide concepto, baja el total y reparte el costo como en el requisito 11. | 2026-12-19, clon de la copia de producción, por la API: 10 a $20.00 y 5 a $40.00 con descuento de $40.00 → total de $360.00 y costos de 18.00 y 36.00. Sin concepto, 400. |
| H | Un cambio por el mismo producto deja el stock, el costo y el total iguales, con sus dos movimientos. Uno por otro producto mueve el stock de los dos, deja el total igual y el costo del que entra como en el ejemplo del requisito 15 (**$16.00**). Cancelar la compra revierte las entradas, las devoluciones y los cambios. | 2026-12-19, clon de la copia de producción, por la API: 2 piezas de $18.00 por un producto con 4 a $15.00 → el que entra queda en **16.00** con 6 piezas, y el total no incluye el cambio. En la misma compra, un cambio por el mismo producto y una devolución de 3. Al cancelarla, las existencias volvieron a 10 y 4. Devolver más de lo que hay responde 409 y no guarda nada. Los dos movimientos del cambio por el mismo producto están en el test `supplier-notes`. |
| I | El formulario y el detalle se usan bien a 1366 y 390 px, también desde el POS. | 2026-12-19, Edge sin ventana a 1366 y 390 px, en el clon: compra con impuestos, regalo, cambio, devolución, descuento y diferencia confirmada, y su detalle, sin nada fuera del ancho. Desde el POS a 390 px, una compra con IEPS de $21.60 creó su salida de caja por $21.60. Sin errores en la consola. |
| J | `shared-features/feat-notas-de-proveedor.md` está en el índice, y los tests de los dos lados pasan. | En la tabla de `sf-index.md`. 2026-12-19: backend 519/519 (57 archivos) y frontend 439/439 (53 archivos). El frontend compila con `vite build`. |

## Dudas abiertas

- _Ninguna._

## Historial de cambios

| Fecha | Cambio | Aprobado por |
|---|---|---|
| 2026-12-18 | Antes de redactar se resolvieron 7 dudas:<br>1. Sin cuentas por pagar: las notas de crédito restan del total de la compra.<br>2. En el regalo de otro producto, el precio de lista se captura de la nota.<br>3. Si la diferencia contra la nota supera el límite y el usuario confirma, el total es el de la nota, sin tocar el costo.<br>4. Se documenta en `shared-features/`.<br>5. Los productos arrancan con IVA 16 % y sin IEPS.<br>6. El IVA se calcula sobre el precio más el IEPS.<br>7. "El IVA es acreditable" arranca en No; el límite del redondeo, en $1.00. | Usuario |
| 2026-12-18 | Creación de la spec, en **Borrador**. | — |
| 2026-12-19 | El usuario simplifica el alcance:<br>8. Los impuestos se suman con botones de IEPS e IVA en el formulario, con Restablecer, en lugar de configurarse por producto. Quedan sin efecto las decisiones 2 y 5, y de la 7 solo queda el límite de $1.00.<br>9. El regalo de un producto que está en la compra reparte su costo entre todas las piezas.<br>10. Los cambios van sin costo, pieza por pieza.<br>11. Los botones aplican a todas las líneas.<br>12. El ajuste por redondeo es automático.<br>13. Se agrega un descuento a la nota, con su concepto. | Usuario |
| 2026-12-19 | Se reescribe la spec con ese alcance. Cambia de la spec 14 el costo inicial de la línea, el total y el redondeo del costo, y de la spec 16 el desglose por producto. Quedan 3 dudas abiertas. | — |
| 2026-12-19 | Se resuelven las 3 dudas:<br>14. Un regalo que no está en la compra entra a su costo actual.<br>15. El descuento baja el costo de los productos, en proporción al importe de cada línea.<br>16. El costo de una línea nueva empieza vacío, con el costo actual a la vista. | Usuario |
| 2026-12-19 | Se agrega la duda del cambio por un producto diferente, con su propuesta en los requisitos 14, 15, 18, 22 y 24 y en el criterio H. | — |
| 2026-12-19 | Se resuelve la duda:<br>17. Un cambio puede ser por otro producto, y el que entra toma el costo del que sale.<br>Se aprueba la spec: pasa a **Lista**. | Usuario |
| 2026-12-19 | Se implementan T1–T5 y se llena la evidencia. La QA se hizo en un clon de la copia de producción, en lugar de la copia misma, para no dejar compras de prueba. Falta la aprobación del usuario para pasar a **Terminada**. | — |
| 2026-12-19 | El usuario aprueba la spec: pasa a **Terminada**. | Usuario |
