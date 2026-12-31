# 20 — Despliegue a producción con un comando

| Estado | Fecha de creación | Última actualización |
|---|---|---|
| **Lista** | 2026-12-23 | 2026-12-31 |

## Objetivo

Hoy el despliegue a producción es manual: se compila el frontend, se comprimen `backend` y `frontend/dist`, se suben al servidor y se descomprimen. Producción está en un shared hosting de Namecheap, con cPanel y acceso SSH. Esto trae varios problemas:
- **No se sabe qué cambió**, así que se suben las carpetas completas por si acaso, y aun así se puede olvidar algo.
- **Reemplazar la carpeta del backend puede borrar o pisar lo que solo existe en el servidor:** las imágenes de productos y de tickets (`backend/public/images/`) y los comprobantes de gastos y compras (`backend/storage/`).
- **No hay respaldo de la base** antes de que el backend aplique las migraciones al arrancar, ni una forma rápida de regresar a la versión anterior.
- **No queda registro** de qué commit está en producción.

Esta spec agrega dos comandos que se corren desde la PC de desarrollo:
- `npm run deploy` despliega lo que está en `main`;
- `npm run rollback` regresa a la versión anterior.

Es para quien despliega.

**Base que ya existe:**
- **Migraciones:** el backend aplica las pendientes al arrancar y no arranca si una falla (`backend/index.js` y `docs/migraciones.md`). MariaDB confirma cada cambio de esquema por separado, así que una migración no se deshace sola.
- **Comprobación:** `GET /` del backend responde `{ status: 'ok' }`, pero no revisa la base.
- **Frontend:** se compila con `vite build` y llama a la API en la ruta relativa `/api/` (`VITE_URL_BASE`), así que se sirve en el mismo dominio que la API.
- **PC de desarrollo** (Windows 11): tiene `ssh`, `scp`, `tar`, Node y Git.
- **Producción:** MariaDB 11.4.

## Historias de usuario

- Como **quien despliega**, quiero desplegar con un solo comando para no elegir a mano qué archivos subir.
- Como **quien despliega**, quiero que antes de cada despliegue se respalden la base y el código para poder regresar si algo sale mal.
- Como **quien despliega**, quiero regresar a la versión anterior con un comando, sin volver a subir archivos.
- Como **dueño del negocio**, quiero que un despliegue nunca borre imágenes, comprobantes ni la configuración del servidor.

## Alcance

**Incluye**
- Los comandos `npm run deploy` y `npm run rollback`, en la raíz del repositorio. El código va en `deploy/`, solo con módulos de Node, sin dependencias nuevas.
- La ruta `GET /api/health` en el backend.
- Los respaldos de la base y del código en el servidor.
- La guía `docs/despliegue.md`.
- **Documentación en `shared-features/`:** no. Es solo para el hosting de smallposv2 (decisión del usuario, 2026-12-23).

**No incluye**
- Desplegar automáticamente desde GitHub (GitHub Actions). Puede venir después, con estos mismos comandos.
- Desplegar a un servidor de pruebas: solo producción.
- Respaldar las imágenes y los comprobantes: el despliegue no los toca, y cPanel tiene sus propios respaldos.
- Un modo de mantenimiento mientras se despliega.
- Cambiar la configuración del hosting (Apache o la app de Node de cPanel). Si los datos del servidor muestran que hace falta, primero se cambia esta spec.

**Datos privados:** el dominio, el usuario, el host y las rutas con el nombre de usuario no se escriben en esta spec ni en git. Solo van en `deploy/config.json`.

## Requisitos

### Configuración
1. **Datos del servidor** (host, puerto, usuario y rutas) en `deploy/config.json`, que git ignora. `deploy/config.example.json` documenta cada campo.
2. **Sin contraseñas guardadas:**
   - la conexión es por SSH con llave;
   - las credenciales de la base se leen en el servidor, de las variables de la app en cPanel (`cloudlinux-selector get`), y nunca salen de él. Son las mismas que usa la app.

### Antes de subir (en la PC)
3. **No toca el servidor y explica por qué** si:
   - no está en `main`;
   - hay cambios sin commit;
   - `main` no es igual a `origin/main`, porque lo que se despliega debe estar en GitHub;
   - fallan los tests del backend o del frontend. Siempre se corren: no hay opción para saltarlos (decisión 4).
4. **Compila el frontend** con la configuración de producción.
5. **Arma el paquete con una lista cerrada** de lo que necesita producción, tomado del commit con `git archive`:
   - del backend: `index.js`, `app.js`, `migrate.js`, `package.json`, `package-lock.json`, `src/` y `migrations/`;
   - del frontend: el `dist` recién compilado.

   Lo demás nunca entra: `.env`, `node_modules`, imágenes, comprobantes, tests, `sql-init/`, respaldos y archivos comprimidos.
6. **Muestra un resumen y pide confirmación antes de subir:**
   - el commit que está en producción y el que se va a desplegar;
   - los commits y los archivos que cambian;
   - las migraciones que se aplicarán;
   - si cambian las dependencias del backend (`package-lock.json`);
   - el host y el nombre de la base que se va a respaldar, sin la contraseña.

### En el servidor
7. **Respalda antes de cambiar nada**, en `~/deploy/`. Esa carpeta está fuera de la raíz web y guarda todo lo del despliegue: paquetes, respaldos, listas de archivos e historial. Respalda:
   - un dump comprimido de la base, con `--single-transaction`;
   - una copia del código que está en producción, con su fecha y su commit.

   Si un respaldo falla, el despliegue se detiene sin cambiar nada.
8. **Nunca toca:**
   - en la carpeta de la app: `.env` (si existe), `public/` (imágenes), `storage/` (comprobantes), `node_modules`, `tmp/` y `stderr.log` (los errores de la app, que escribe el servidor);
   - en la raíz web: `.htaccess`, `api/`, `.well-known/` y `cgi-bin/`;
   - en las dos, ningún archivo que no haya puesto un despliegue.
9. **Solo borra los archivos que puso un despliegue anterior y que ya no vienen.** Cada despliegue guarda en el servidor la lista de archivos que puso.
   - En el primero no hay lista, así que no borra nada solo: muestra los archivos que el paquete no trae (por ejemplo, los `assets` de compilaciones anteriores o zips viejos) y pregunta si se borran.
   - Los comprimidos (zips) se preguntan aparte, con su tamaño, porque no entran en el respaldo del código: si se borran, no se recuperan. Se borran hasta que la comprobación sale bien.
   - Nunca ofrece borrar lo del requisito 8.
10. **Dependencias:** las instala solo si cambió `package-lock.json`, como el botón "Run NPM Install" de cPanel (`cloudlinux-selector install-modules`). Nunca crea `node_modules` a mano, porque es un enlace al entorno de Node de cPanel.
11. **Reinicia la app** como el botón "Restart" (`cloudlinux-selector restart`). Al arrancar, el backend aplica las migraciones, como hoy.
12. **Comprueba** que `GET /api/health` responda bien, con la base respondiendo y el commit desplegado. Espera hasta 60 segundos.
    - **Versiones sin `/api/health`** (las anteriores a esta spec): al regresar a una de ellas, basta con que la app responda su propio "Ruta no encontrada". Prueba que la app arrancó, pero no revisa la base.
13. **Si la comprobación falla:**
    - regresa el código a la versión anterior y reinicia la app;
    - avisa qué falló;
    - no restaura la base sola: muestra el comando para restaurarla, que pide confirmación (requisito 17 y decisión 3).
14. **Si termina bien:**
    - marca el commit con la etiqueta `prod-AAAAMMDD-HHMM` y la sube a GitHub;
    - agrega al historial del servidor la fecha, el commit y el resultado.
15. **Conserva** los últimos 5 respaldos de código y los últimos 10 de la base; los dos números se pueden cambiar en la configuración. Los viejos se borran solo después de un despliegue exitoso.

### Regresar
16. **`npm run rollback`** regresa el código al despliegue anterior, o a uno que se indique, reinicia la app y la comprueba como en el requisito 12. Antes pide confirmación, con la versión que va a quedar.
17. **Restaurar la base** pide una confirmación aparte:
    - avisa que se pierde todo lo registrado desde el respaldo (ventas, compras, abonos) y muestra la fecha del respaldo;
    - antes de restaurar, respalda la base como está.
18. **Migraciones:** si la versión que se deshace trajo migraciones, lo avisa. El código anterior funciona con la base nueva si la migración solo agregó o amplió columnas. Si no, hay que restaurar la base.

### Comprobación
19. **`GET /api/health`**, sin sesión, responde `{ status, db, release }`:
    - **200** si la base responde y **503** si no;
    - `release` es el commit desplegado, que el despliegue escribe en un archivo del backend que git ignora. En desarrollo, `dev`;
    - no expone ningún otro dato.

### Mensajes y guía
20. **Mensajes en español:**
    - cada paso y su resultado;
    - ante un error, qué pasó, cómo quedó el servidor y qué hacer;
    - cada despliegue deja su registro en un archivo local.
21. **`docs/despliegue.md`** explica:
    - cómo configurar la llave SSH;
    - el primer despliegue;
    - cómo desplegar y cómo regresar;
    - cómo restaurar la base;
    - qué hacer si algo falla.

## Servidor

Datos del usuario, 2026-12-30, confirmados por SSH el 2026-12-31 con comandos de solo lectura. El dominio, el usuario y las rutas con el nombre de usuario solo van en `deploy/config.json`.

- **App de Node:** "Setup Node.js App" de cPanel (CloudLinux y Passenger):
  - Node 22 en modo Production, con `index.js` de inicio;
  - su URL es el dominio + `/api`;
  - su carpeta está en el home, fuera de la raíz web, y tiene el contenido de `backend/`.
- **Variables de cPanel:** `APP_UTC_OFFSET`, `DB_HOST`, `DB_NAME`, `DB_PASSWORD`, `DB_PORT`, `DB_USER` y `JWT_SECRET`. Las da `cloudlinux-selector get --json --interpreter nodejs`, por carpeta de app. En la carpeta de la app **no hay** `.env`.
- **Dependencias:** `node_modules` no se sube; se instala con "Run NPM Install". Es un enlace al entorno de Node de cPanel.
- **Reinicio:** con el botón "Restart".
- **Raíz web:** `public_html`, con el contenido de `dist` y un `.htaccess` que no está en git. Ese `.htaccess` deja pasar `/api/` a Node y manda lo demás a `index.html`. Su carpeta `api/` solo tiene el `.htaccess` que cPanel creó para la app.
- **Imágenes y comprobantes:** en la carpeta de la app, en `public/images/` y `storage/`.
- **Otros archivos en la carpeta de la app:** `stderr.log` y dos zips de más de 250 MB cada uno.
- **Permisos:** `public_html` es `750`, con grupo `nobody`. El despliegue no debe cambiar los permisos de las carpetas que ya existen, o el sitio deja de abrir.
- **Programas:** `cloudlinux-selector`, `tar`, `gzip`, `sha256sum`, `python3` y `mariadb-dump` 11.4. `node` no está en el `PATH`.
- **Versión en producción:** todavía no tiene `/api/health`.
- **Espacio:** 1.5 GB usados de 20 GB.

## Tareas

- [x] **T1. `GET /api/health`** (requisito 19).
  — tests: responde 200 con la base, el commit del archivo o `dev`, y 503 si la base no responde; no expone otros datos.
- [x] **T2. Preparación en la PC** (requisitos 1–6).
  — tests unitarios, en `backend/tests/unit/deploy/` para que corran con `npm test` del backend:
  - las validaciones de la configuración y del repositorio;
  - lo que entra y lo que nunca entra al paquete;
  - el resumen: las migraciones nuevas y el cambio de dependencias.
- [x] **T3. Despliegue en el servidor** (requisitos 7–15).
  — tests unitarios:
  - la lista de archivos que se borran, también en el primer despliegue;
  - lo que se conserva;
  - qué respaldos se borran;
  - los pasos que se ejecutan y en qué orden.

  QA de punta a punta contra un contenedor local con SSH, con la misma estructura que el servidor, antes de tocar producción.
- [x] **T4. Regresar y restaurar la base** (requisitos 16–18).
  — tests unitarios: la elección de la versión y los avisos de migraciones. QA en el mismo contenedor.
- [ ] **T5. Guía y primer despliegue real, con el usuario presente** (requisitos 20 y 21).
  — tests: no lleva tests de código; la evidencia va en los criterios.

## Criterios de aceptación

| # | Criterio | Evidencia |
|---|---|---|
| 1 | Un despliegue con cambios en el backend, en el frontend y una migración deja producción en ese commit: la migración se aplica, `/api/health` responde con el commit, y la etiqueta está en GitHub. | _(se llena al cerrar)_ |
| 2 | Después de desplegar, las imágenes, los comprobantes y los archivos propios del servidor siguen idénticos (misma lista de archivos y sumas de verificación). | _(se llena al cerrar)_ |
| 3 | Un archivo que se borró en git desaparece del servidor; uno que el despliegue no puso, no. | _(se llena al cerrar)_ |
| 4 | Con cambios sin commit, con `main` distinta de `origin/main` o con un test fallando, el servidor no se toca. | _(se llena al cerrar)_ |
| 5 | Si `/api/health` falla después de desplegar, el código regresa solo a la versión anterior y la app responde (QA en el contenedor). | _(se llena al cerrar)_ |
| 6 | `npm run rollback` deja la versión anterior funcionando. | _(se llena al cerrar)_ |
| 7 | Restaurar la base pide confirmación, respalda la base actual y deja la base igual al respaldo (QA en el contenedor). | _(se llena al cerrar)_ |
| 8 | Los tests del backend y del frontend pasan. | _(se llena al cerrar)_ |

## Dudas abiertas

- _Ninguna._

## Historial de cambios

| Fecha | Cambio | Aprobado por |
|---|---|---|
| 2026-12-23 | El usuario elige un script de despliegue de un comando, con respaldos y regreso a la versión anterior, y confirma que el hosting tiene acceso SSH. Creación de la spec, en **Borrador**, con 4 dudas abiertas. | — |
| 2026-12-23 | Se resuelven 3 dudas y cambia la 2:<br>1. No se documenta en `shared-features/`.<br>2. El usuario da los datos del servidor a mano, en lugar de que se revise por SSH. Se quita la tarea de revisión y queda como duda.<br>3. La base solo se restaura con confirmación del usuario.<br>4. Los tests siempre son obligatorios para desplegar. | Usuario |
| 2026-12-30 | El usuario da los datos del servidor. Se llena la sección "Servidor" y se ajustan los requisitos:<br>- 5: el paquete es una lista cerrada;<br>- 6: muestra la base que se respalda;<br>- 8: lo que nunca se toca en la carpeta de la app y en la raíz web;<br>- 9: el primer despliegue pregunta antes de borrar;<br>- 10 y 11: la instalación y el reinicio, como los botones de cPanel;<br>- 7: la carpeta `~/deploy/`.<br>Sin dudas abiertas. | — |
| 2026-12-30 | Se aprueba la spec: pasa a **Lista**. | Usuario |
| 2026-12-30 | T1 terminada: `GET /api/health` con sus tests (unitarios en `tests/unit/services/healthService.test.js` e integración en `tests/integration/health.test.js`). En desarrollo responde `{"status":"ok","db":"ok","release":"dev"}`. Backend 526/526 y frontend 444/444. | — |
| 2026-12-30 | T2 terminada: `npm run deploy` prepara el despliegue en la PC (código en `deploy/`, tests en `backend/tests/unit/deploy/`). `deploy/config.example.json` documenta cada campo con líneas de comentario `//`, que la configuración acepta. QA:<br>- en el repositorio del usuario, con cambios sin commit, se detuvo en "Repositorio" sin seguir;<br>- en un repositorio desechable con su propio "GitHub" local, pasó los tests (backend 572 y frontend 444), compiló y armó un paquete de 1.4 MB: 111 archivos del backend, sin saltos de línea de Windows, y 10 del frontend, sin `.env`, imágenes, comprobantes, tests ni `sql-init/`.<br>Backend 572/572 y frontend 444/444. | — |
| 2026-12-31 | T3 empieza con la llave SSH y la revisión del servidor. Cambios por lo que se encontró:<br>- 2 y 6: no hay `.env`; las credenciales de la base se leen de las variables de cPanel;<br>- 8: nunca toca `stderr.log`;<br>- 9: los zips se preguntan aparte y se borran al final;<br>- 12: cómo se comprueba una versión sin `/api/health`;<br>- sección "Servidor": datos confirmados.<br>Sigue en **Lista**. | Usuario |
| 2026-12-31 | T3 terminada: `npm run deploy` despliega en el servidor. Los pasos del servidor están en `deploy/server/server.sh`, que se manda por SSH en cada paso y no queda instalado allá. QA en un contenedor local con SSH, con las mismas versiones de bash, tar y Python que un hosting con CloudLinux 8, MariaDB 11.4, Node 22 y dobles de `cloudlinux-selector` y de Passenger:<br>- **cancelar**, o que falle el respaldo de la base: los archivos quedan idénticos;<br>- **primer despliegue** que no arranca: regresa a una versión sin `/api/health`, con los archivos idénticos;<br>- **primer despliegue** bien: borra lo aceptado, y las imágenes, los comprobantes, `.htaccess`, `api/` y los permisos quedan iguales;<br>- **segundo despliegue**, con migración, dependencias nuevas y un archivo borrado en git: todo se aplica, y los archivos que no puso un despliegue siguen ahí;<br>- **migración rota** y **conexión cortada** al instalar dependencias: regresa solo, con el código y las dependencias de antes;<br>- el respaldo de la base se restaura en otra base con las mismas sumas en todas las tablas.<br>El mensaje de falla ya menciona `npm run rollback -- --restore-db`, que llega con la T4. Falta probar los `cloudlinux-selector` `install-modules` y `restart` reales, en la T5.<br>Backend 629/629 y frontend 444/444. | — |
| 2026-12-31 | T4 terminada: `npm run rollback` regresa al despliegue anterior, `npm run rollback -- <respaldo>` a uno que se indique, y `npm run rollback -- --restore-db <respaldo>` restaura la base. Detalles que se decidieron al hacerla:<br>- "el anterior" es lo que había justo antes del despliegue que está en producción; el servidor guarda ese dato con la lista de archivos;<br>- antes de regresar se respalda el código que está en producción, para poder volver a él;<br>- si el regreso falla, no se deshace solo: dice cómo quedó y los comandos para seguir;<br>- después de restaurar la base se reinicia y se comprueba la app, que aplica las migraciones que le falten; si en producción hay otra versión, lo avisa antes.<br>QA en el mismo contenedor:<br>- cancelar no cambia nada;<br>- regresar una versión, con migración y dependencias distintas, y hasta la de antes del primer despliegue: el código queda idéntico al de esa versión;<br>- restaurar la base la deja igual a la de antes del despliegue, con las mismas sumas en todas las tablas, y sin la tabla que creó la migración;<br>- un respaldo de la base con SQL roto o cortado: la base queda como estaba;<br>- conexión cortada a la mitad: al repetir el comando, queda bien;<br>- volver a desplegar después de regresar.<br>Backend 662/662 y frontend 444/444. | — |
