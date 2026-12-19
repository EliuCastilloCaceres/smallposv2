# feat: Proteger lo capturado en los formularios

| Estado | Tipo | Origen | Destino | Commit origen | Fecha |
|---|---|---|---|---|---|
| **Borrador** | feat | smallposv2 | smallpos-saas | Commit de la spec 19 | 2026-12-19 |

## Resumen

- **Clic afuera:** una ventana que captura o guarda información ya no se cierra con un clic afuera. Se cierra con la X, con su botón de cancelar o cerrar, o al guardar. Las que solo consultan, buscan o confirman siguen igual.
- **Rueda del ratón:** girarla sobre un campo numérico con el foco ya no cambia su valor. El campo pierde el foco y la ventana se desplaza. Es un solo manejador para toda la app.

Solo frontend. Spec completa: [`specs/19-proteger-la-captura-en-formularios.md`](../specs/19-proteger-la-captura-en-formularios.md).

## Motivo

- Un clic afuera por descuido borraba todo lo escrito, y en formularios largos, como el de compra, eso era volver a empezar.
- El navegador cambia el valor de un campo numérico con foco al girar la rueda, así que desplazar un formulario podía modificar una cantidad o un costo sin que se notara.

## Historias de usuario

- Como **usuario que captura información**, quiero que un clic afuera no cierre la ventana, para no perder lo que llevo escrito.
- Como **usuario que captura cantidades o costos**, quiero que la rueda del ratón solo desplace el formulario, para no cambiar un número sin darme cuenta.

## Archivos modificados

- `frontend/src/main.jsx`: instala el manejador de la rueda.
- En `frontend/src/components/`, se quita el `onClick` del fondo de:
  - `Credits/modals/`: `AdjustLimitModal` y `CreditDetailModal`;
  - `Expenses/modals/`: `ExpenseDetailModal` y `ExpenseFormModal`;
  - `Inventory/`: `drawers/AdjustDrawer`, `modals/BulkAdjustModal`, `modals/PrintBarcodesModal` y `modals/TransferModal`;
  - `Layaways/modals/LayawayDetailModal`;
  - `Pos/modals/`: `CashMovementsModal`, `CloseRegisterModal`, `CreditModal`, `LayawayModal`, `OutOfStockModal` y `PaymentModal`;
  - `Products/modals/BulkUploadModal`;
  - `Purchases/modals/`: `PurchaseDetailModal` y `PurchaseFormModal`, con su test `PurchaseFormModal.notes.test.jsx`;
  - `Returns/modals/CreateReturnModal`;
  - `Settings/modals/`: `BranchCategoriesModal`, `BranchModal`, `CashModal`, `CategoryModal`, `ExpenseCategoryModal`, `PaymentMethodModal`, `PermissionsModal` y `RoleModal`;
  - `Users/modals/ChangePasswordModal`.

## Archivos agregados

| Archivo | Qué es |
|---|---|
| `frontend/src/utils/numberInputWheel.js` | `protectNumberInputsFromWheel()`: un listener `wheel` pasivo en `document` que quita el foco al campo numérico que está bajo la rueda. |
| `frontend/src/utils/numberInputWheel.test.jsx` | El campo numérico pierde el foco y conserva su valor; los demás casos no cambian. |
| `frontend/src/components/Common/formOverlays.test.js` | Revisa el código de todas las ventanas: solo las de su lista `READ_ONLY` se pueden cerrar con un clic afuera. |

## Tareas realizadas

- [x] Manejador de la rueda para toda la app.
- [x] Quitar el cierre con clic afuera en las ventanas que capturan o guardan.
- [x] Tests de los dos cambios y prueba en el navegador con el formulario de compra.

## Criterios de aceptación

- [x] Un clic afuera no cierra nueva compra; la X y Cancelar, sí.
- [x] Ninguna otra ventana que captura información se cierra con un clic afuera (revisión del código con `formOverlays.test.js`).
- [x] La rueda sobre un campo numérico con el foco no cambia su valor y desplaza el formulario.
- [x] Los tests del frontend pasan.

## Notas para portar a smallpos-saas

- **No depende de otras features.** Las ventanas que saas todavía no tenga se omiten.
- **Rueda:** se copian `numberInputWheel.js` y su test, y se llama `protectNumberInputsFromWheel()` en el archivo de arranque.
- **Clic afuera:** conviene copiar primero `formOverlays.test.js` y correrlo, porque su error lista las ventanas por cambiar. `READ_ONLY` se ajusta a las ventanas de saas, incluidas las que solo existen ahí. El test busca fondos cuya clase termina en `overlay`.
- **Campos que guardan al perder el foco:** la rueda ahora les quita el foco, así que guardan lo escrito en ese momento, como la cantidad del carrito del POS.
- **Escape:** no se cambió; sigue cerrando los formularios que lo escuchan.
