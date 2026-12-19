# 19 — Proteger lo capturado en los formularios

| Estado | Fecha de creación | Última actualización |
|---|---|---|
| **Terminada** | 2026-12-19 | 2026-12-19 |

## Objetivo

Dos descuidos con el ratón hacían perder o alterar lo capturado, en cualquier formulario de la app:
- un **clic afuera** de la ventana la cerraba, y se perdía todo lo escrito;
- girar la **rueda** sobre un campo numérico con el foco cambiaba su valor, así que desplazar un formulario podía modificar una cantidad o un costo sin que se notara.

Esta spec quita los dos. Es para todos los usuarios que capturan información.

## Historias de usuario

- Como **usuario que captura información**, quiero que un clic afuera no cierre la ventana, para no perder lo que llevo escrito.
- Como **usuario que captura cantidades o costos**, quiero que la rueda del ratón solo desplace el formulario, para no cambiar un número sin darme cuenta.

## Alcance

**Incluye**
- Las ventanas que capturan o guardan información, incluidos los detalles donde se abona, se cancela con motivo o se sube un comprobante.
- Todos los campos numéricos de la app, también los que no están en una ventana (apertura de caja y carrito del POS).
- **Documentación en `shared-features/`:** sí, como `feat-proteger-la-captura-en-formularios.md` (respuesta del usuario, 2026-12-19).

**No incluye**
- Las ventanas donde no se captura nada: siguen cerrándose con un clic afuera (requisito 3).
- La tecla Escape: sigue cerrando los formularios de cliente, producto, proveedor, usuario y cobro, como antes.
- Pedir confirmación al cerrar con la X o con Cancelar. Permisos y Categorías de la sucursal ya la pedían si había cambios sin guardar, y siguen igual.
- Cambios en el backend.

## Requisitos

### Clic afuera
1. Una ventana que captura o guarda información no se cierra con un clic afuera. Se cierra con la X, con su botón de cancelar o cerrar, o al guardar.
2. Aplica a:
   - **Compras y Gastos:** nueva compra, nuevo gasto y los dos detalles;
   - **POS:** cobro, crédito, apartado, movimientos de caja, cierre de caja y producto agotado;
   - **Inventario:** ajuste, ajuste masivo, traspaso e imprimir códigos;
   - **Créditos y Apartados:** los dos detalles y el límite de crédito;
   - **Productos y Devoluciones:** carga masiva y nueva devolución;
   - **Configuración y Usuarios:** sucursal, categorías de la sucursal, caja, categoría, categoría de gasto, método de pago, rol, permisos y cambio de contraseña.

   Los formularios de cliente, producto, proveedor y usuario ya funcionaban así.
3. Siguen cerrándose con un clic afuera las que solo consultan, buscan o confirman: los detalles de venta, cliente, producto, proveedor, usuario, devolución y sesión de caja; las del Dashboard; elegir variante o cliente en el POS, y los avisos de confirmación.

### Rueda del ratón
4. Al girar la rueda sobre un campo numérico con el foco, su valor no cambia: el campo pierde el foco y la ventana se desplaza. Para seguir escribiendo hay que volver a entrar al campo.
5. Los demás campos no pierden el foco, y tampoco un campo numérico si la rueda gira sobre otra parte.
6. Es un solo manejador para toda la app, instalado al arrancar, así que cubre también los formularios futuros.

## Tareas

- [x] **T1. Rueda del ratón** (requisitos 4–6): `utils/numberInputWheel.js`, instalado en `main.jsx`.
  — tests: el campo numérico con foco lo pierde y conserva su valor; la rueda sobre otro campo no se lo quita; un campo de texto lo conserva.
- [x] **T2. Clic afuera** (requisitos 1–3).
  — tests: nueva compra no se cierra con un clic afuera y sí con sus botones; una revisión del código de todas las ventanas falla si una que no está en la lista de solo consulta se cierra con un clic afuera.
- [x] **T3. Documentación en `shared-features/`.**
  — tests: no lleva tests de código.

## Criterios de aceptación

| # | Criterio | Evidencia |
|---|---|---|
| 1 | Un clic afuera de nueva compra no la cierra; la X y Cancelar, sí. | 2026-12-19, Edge sin ventana con el formulario real: el clic afuera no lo cerró. La X y Cancelar, en el test `PurchaseFormModal.notes`. |
| 2 | Ninguna otra ventana que captura información se cierra con un clic afuera. | Test `formOverlays`, que revisa el código de todas. No se probaron una por una en el navegador. |
| 3 | La rueda sobre un campo numérico con el foco no cambia su valor y desplaza el formulario. | 2026-12-19, Edge sin ventana con el formulario de compra: el total según la nota siguió en 540 y el formulario se desplazó de 639 a 519 px. Test `numberInputWheel`. |
| 4 | `shared-features/feat-proteger-la-captura-en-formularios.md` está en el índice. | En la tabla de `sf-index.md`. |
| 5 | Los tests del backend y del frontend pasan. | 2026-12-19: backend 519/519 (57 archivos) y frontend 444/444 (55 archivos). El frontend compila con `vite build`. |

## Dudas abiertas

- _Ninguna._

## Historial de cambios

| Fecha | Cambio | Aprobado por |
|---|---|---|
| 2026-12-19 | El usuario pide los dos cambios para nueva compra y después para todos los formularios con campos numéricos o que guarden información. Se implementan por petición directa, antes de tener spec. | Usuario |
| 2026-12-19 | El usuario pide documentarlos aquí y en `shared-features/`. Se crea la spec, con lo ya implementado y su evidencia. Queda en **Borrador** hasta que el usuario la apruebe. | Usuario |
| 2026-12-19 | El usuario aprueba la spec: pasa a **Terminada**. | Usuario |
