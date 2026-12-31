# Despliegue a producción

Cómo desplegar smallposv2 al hosting (cPanel de Namecheap), cómo regresar a una versión anterior y cómo restaurar la base. El mecanismo se definió en [`specs/20-despliegue-con-un-comando.md`](../specs/20-despliegue-con-un-comando.md).

| Qué | Comando |
|---|---|
| Desplegar lo que está en `main` | `npm run deploy` |
| Regresar al despliegue anterior | `npm run rollback` |
| Regresar a un respaldo del código | `npm run rollback -- <respaldo>` |
| Restaurar la base | `npm run rollback -- --restore-db <respaldo>` |

Se corren en la raíz del repositorio. Todos muestran qué va a cambiar y piden confirmación: solo `si` continúa, y cualquier otra respuesta cancela.

## 1. Preparar la PC (una sola vez por PC)

### Programas y archivos

1. Instala Node, Git y Docker Desktop. En Windows 10 y 11, `ssh` y `tar` ya vienen con el sistema.
2. Instala las dependencias con `npm install` en `backend/` y en `frontend/`. Repítelo cuando cambien.
3. Copia `deploy/config.example.json` a `deploy/config.json` y llena los datos de tu servidor. Git lo ignora, así que hay que crearlo en cada PC. Nunca lleva contraseñas.

### Llave SSH

La conexión es con una llave, sin contraseña del hosting. Cada PC usa la suya, y puede haber varias autorizadas.

1. **Activa el acceso SSH** en cPanel, en **Manage Shell**. Viene apagado.
2. **Crea la llave**, si la PC no tiene una:

   ```bash
   ssh-keygen -t ed25519 -C "smallpos-deploy"
   ```

   Acepta la ruta que propone (`~/.ssh/id_ed25519`) y deja vacía la contraseña: el despliegue se conecta varias veces y no puede preguntarla. Por eso, no compartas ni copies ese archivo. Si usas otra ruta, ponla en `identityFile`, en `deploy/config.json`.
3. **Impórtala en cPanel:** **SSH Access → Manage SSH Keys → Import Key**. Pega el contenido de `id_ed25519.pub` en el campo de la llave **pública** y deja vacíos la privada y la contraseña.
4. **Autorízala:** en la lista de llaves, **Manage → Authorize**.
5. **Conéctate una vez a mano** para aceptar el servidor, con los datos de tu `deploy/config.json`:

   ```bash
   ssh -p <port> <user>@<host>
   ```

   Responde `yes` y sal con `exit`.

Si pierdes la PC o dejas de usarla, quita su llave en **Manage SSH Keys**.

## 2. Desplegar

1. **Pasa los cambios a `main`** y súbelos a GitHub. Solo se despliega `main`, sin cambios pendientes e igual a `origin/main`.

   ```bash
   git checkout main
   git pull
   git merge testing
   git push
   ```

2. **Abre Docker Desktop**, porque los tests usan la base de pruebas.
3. **Corre `npm run deploy`.** Tarda varios minutos: primero corre todos los tests, compila el frontend y arma el paquete. El frontend se compila siempre con los valores de producción, que están en `deploy/lib/webBuild.js`; tu `frontend/.env` no cuenta.
4. **Lee el resumen** antes de responder: la versión que está en producción y la nueva, los archivos y las migraciones, si cambian las dependencias y qué base se respalda.
5. **Responde `si`.** El despliegue:
   1. sube el paquete;
   2. respalda el código y la base;
   3. instala los archivos y, si cambiaron, las dependencias;
   4. reinicia la app, que aplica las migraciones al arrancar;
   5. comprueba hasta por 60 segundos que `/api/health` responda con la versión nueva;
   6. borra los respaldos viejos y sube a GitHub la etiqueta `prod-AAAAMMDD-HHMM`.

Conviene hacerlo con poca actividad en las cajas: mientras se reinicia, la app no responde por unos segundos. **No cierres la ventana** hasta que diga `Listo`.

### El primer despliegue

El servidor todavía no tiene la lista de lo que puso un despliegue, así que el comando muestra los archivos que el paquete no trae y hace dos preguntas:

- **Archivos sueltos o de versiones anteriores:** quedan en el respaldo del código, así que se pueden recuperar.
- **Comprimidos** (`.zip` y similares): **no entran en el respaldo**. Si los borras, no se recuperan; descárgalos antes si los necesitas. Se borran al final, cuando la versión nueva ya funciona.

Si respondes que no, esos archivos se quedan y no se vuelve a preguntar por ellos.

### Lo que nunca se toca

- **En la carpeta de la app:** `.env`, `public/` (imágenes), `storage/` (comprobantes), `node_modules`, `tmp/` y `stderr.log`. Las dependencias se instalan con la herramienta de cPanel.
- **En la raíz web:** `.htaccess`, `api/`, `.well-known/` y `cgi-bin/`.
- **En las dos:** los archivos que no puso un despliegue, salvo que el paquete traiga uno con el mismo nombre. En ese caso, el anterior queda en el respaldo.

## 3. Regresar a una versión anterior

```bash
npm run rollback
```

Regresa a lo que había justo antes del despliegue que está en producción. No pide estar en `main` ni corre los tests. Antes de cambiar nada respalda el código actual, y al final da el comando para volver a él.

El resumen también muestra los otros respaldos guardados. Para usar uno, escribe su nombre:

```bash
npm run rollback -- 20261231-1405-28ba343
```

El nombre es la fecha y la hora en que se hizo el respaldo, y el commit que estaba en producción en ese momento (`inicial` es la versión de antes del primer despliegue).

**La base no cambia.** Si lo que se deshace trajo migraciones, el resumen las muestra:

- **Si solo agregaron o ampliaron** columnas o tablas, la versión anterior funciona con la base como está.
- **Si borraron, renombraron o cambiaron** datos, puede hacer falta restaurar también la base.

Para volver a la versión más nueva cuando ya esté corregida, despliega otra vez con `npm run deploy`.

## 4. Restaurar la base

> **Se pierde todo lo registrado desde el respaldo:** ventas, compras, abonos, gastos, cortes y cambios de inventario. Úsalo solo si regresar el código no basta.

1. **Detén las cajas.** Lo que se registre mientras se restaura también se pierde.
2. **Si también vas a deshacer la versión, regresa primero el código** (sección 3). Si no, al reiniciar, la app vuelve a aplicar las migraciones de la versión nueva.
3. **Restaura**, con el nombre que dio el despliegue o el regreso:

   ```bash
   npm run rollback -- --restore-db 20261231-1405-28ba343
   ```

Antes de restaurar se respalda la base como está, con un nombre que termina en `antesderestaurar`. Al final aparece el comando para volver a ella.

Si no recuerdas el nombre, escribe cualquier otro: el comando no encuentra el respaldo, muestra los que hay y no cambia nada.

## 5. Si algo falla

El mensaje dice qué pasó, cómo quedó el servidor y qué hacer. Cada corrida deja su registro en `deploy/logs/`.

| Mensaje | Qué hacer |
|---|---|
| `Estás en la rama …`, `Hay cambios sin commit`, `main no es igual a origin/main` | Deja `main` limpia e igual a GitHub (sección 2). |
| `No se pudo levantar mysql_test.` | Abre Docker Desktop y espera a que termine de iniciar. |
| `Fallaron los tests …` | Corrígelos. No hay forma de saltarlos. Si el error es de tiempo o de conexión (`Exceeded timeout`, `ETIMEDOUT`), la PC está muy cargada: cierra otros programas y contenedores, y vuelve a intentar. |
| `Falló la compilación del frontend.` | Corre `npm install` en `frontend/`. Si sigue, el error de Vite dice en qué archivo está. |
| `El servidor no aceptó la llave SSH` | Revisa que la llave esté autorizada en cPanel (sección 1). |
| `Activa el acceso SSH en cPanel` | Actívalo en **Manage Shell**. |
| `Conéctate una vez a mano para aceptar el servidor` | Corre el `ssh` que muestra el mensaje y responde `yes`. |
| `Ya existe un respaldo …` | Hubo otro intento en el mismo minuto. Espera un minuto. |
| `Producción no cambió` | Falló la subida o un respaldo. El sitio sigue igual: corrige la causa y vuelve a desplegar. |
| `Producción regresó a la versión anterior y funciona.` | La versión nueva falló y se deshizo sola. Busca la causa en `stderr.log`, en la carpeta de la app. Si aplicó migraciones, siguen en la base (sección 3). |
| `Producción pudo quedar a medias` | Revisa el sitio y corre el comando que muestra el mensaje. |
| `No se pudo subir la etiqueta …` | El despliegue sí quedó. Súbela con `git push origin <etiqueta>`. |

### Si no hay conexión desde la PC

El código se puede restaurar desde la **Terminal** de cPanel. Cambia `<respaldo>` por el nombre y `<appDir>` y `<webDir>` por las carpetas de tu `deploy/config.json`:

```bash
ls ~/deploy/backups/code
tar -xpzf ~/deploy/backups/code/<respaldo>/app.tgz -C ~/<appDir>
tar -xpzf ~/deploy/backups/code/<respaldo>/web.tgz -C ~/<webDir>
```

Después, en **Setup Node.js App**, usa **Run NPM Install** si cambiaron las dependencias, y luego **Restart**. Cuando vuelva la conexión, corre `npm run rollback -- <respaldo>` con el mismo nombre, para que también se borren los archivos que sobran y el servidor quede con la lista correcta.

## 6. Lo que se guarda en el servidor

En `~/deploy/`, fuera de la raíz web:

| Ruta | Qué es |
|---|---|
| `backups/code/<respaldo>/` | El código: `app.tgz`, `web.tgz` y `meta.json`. Se conservan los últimos 5. |
| `backups/db/<respaldo>.sql.gz` | La base. Se conservan los últimos 10. |
| `packages/` | Los últimos paquetes subidos. |
| `current.json` | La versión en producción y los archivos que puso. **No lo borres:** con él se sabe qué se puede borrar y a dónde regresar. |
| `history.log` | Fecha, despliegue, commit y resultado. |

Cuántos respaldos se conservan se cambia en `keep`, en `deploy/config.json`. Los viejos se borran solo después de un despliegue que terminó bien.

**Las imágenes y los comprobantes no se respaldan aquí.** Para eso están los respaldos de cPanel.

Para saber qué versión está en producción, abre `/api/health` en el sitio: `release` es el commit.
