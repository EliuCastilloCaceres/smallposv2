# deploy/server/server.sh
# Lo que el despliegue corre en el servidor (specs/20-despliegue-con-un-comando.md,
# requisitos 7 a 18). No se instala allá: lib/remote.js lo manda por SSH en cada
# paso, con las variables de la configuración antes y la función que toca al
# final. Qué archivos se ponen, se borran o se respaldan lo decide la PC
# (lib/serverFiles.js); aquí solo se vuelve a revisar que ninguno sea de los
# que nunca se tocan.
#
# Variables que recibe: APP_ROOT y WEB_ROOT (carpetas dentro del home) y
# PROTECTED_APP y PROTECTED_WEB (lo que nunca se toca en cada una).
set -euo pipefail
umask 022
export LC_ALL=C.UTF-8

APP="$HOME/$APP_ROOT"
WEB="$HOME/$WEB_ROOT"
DEPLOY_DIR="$HOME/deploy"
CURRENT="$DEPLOY_DIR/current.json"

fail() { echo "$*" >&2; exit 1; }

# ─── Base de datos ────────────────────────────────────────────────────────────

# Variables DB_* de la app en cPanel, las mismas que usa la app. Se quedan en
# este proceso: nunca se imprimen ni se guardan en un archivo.
load_db_vars() {
  local vars
  vars=$(cloudlinux-selector get --json --interpreter nodejs | python3 -c '
import json, shlex, sys
root, names = sys.argv[1], sys.argv[2:]
for version in json.load(sys.stdin).get("available_versions", {}).values():
    for user in (version.get("users") or {}).values():
        app = (user.get("applications") or {}).get(root)
        if app:
            env = app.get("env_vars") or {}
            for name in names:
                print("%s=%s" % (name, shlex.quote(str(env.get(name) or ""))))
            sys.exit(0)
' "$APP_ROOT" DB_HOST DB_PORT DB_NAME DB_USER DB_PASSWORD) || fail "No se pudieron leer las variables de la app en cPanel."
  [ -n "$vars" ] || fail "cPanel no tiene una app de Node en ~/$APP_ROOT."
  eval "$vars"
  [ -n "$DB_HOST" ] && [ -n "$DB_NAME" ] && [ -n "$DB_USER" ] \
    || fail "A la app le faltan variables en cPanel: se necesitan DB_HOST, DB_NAME y DB_USER."
}

# La contraseña va por el ambiente: en los argumentos se vería con "ps"
with_db() {
  local program="$1"; shift
  MYSQL_PWD="$DB_PASSWORD" "$program" -h "$DB_HOST" -P "${DB_PORT:-3306}" -u "$DB_USER" "$@"
}

# ─── Archivos ─────────────────────────────────────────────────────────────────

# assert_safe app|web <lista>: se detiene si alguna ruta sale de su carpeta o
# es de las que nunca se tocan
assert_safe() {
  local -n protected="PROTECTED_${1^^}"
  local file name
  while IFS= read -r file; do
    [ -n "$file" ] || continue
    case "/$file/" in //*|*/../*|*/./*) fail "Ruta no permitida: $file" ;; esac
    for name in "${protected[@]}"; do
      [ "${file%%/*}" != "$name" ] || fail "El despliegue nunca toca $name (venía $file)."
    done
  done <<< "$2"
}

# copy_files <origen> <destino> <lista>: solo archivos, sin las carpetas, para
# no cambiar los permisos de las que ya existen (public_html es 750, con grupo
# nobody)
copy_files() {
  [ -n "$3" ] || return 0
  printf '%s\n' "$3" \
    | tar -C "$1" --no-recursion --verbatim-files-from -cf - -T - \
    | tar -C "$2" --no-same-owner --no-same-permissions -xf -
}

# delete_files <carpeta> <lista>: y las carpetas que se queden vacías
delete_files() {
  local file dir
  while IFS= read -r file; do
    [ -n "$file" ] || continue
    rm -f -- "$1/$file"
    dir=$(dirname -- "$file")
    while [ "$dir" != . ]; do
      rmdir -- "$1/$dir" 2>/dev/null || break
      dir=$(dirname -- "$dir")
    done
  done <<< "$2"
}

# write_current <contenido>: la lista de lo que puso el despliegue. Vacío: no hay.
write_current() {
  if [ -z "$1" ]; then rm -f -- "$CURRENT"; return 0; fi
  printf '%s\n' "$1" > "$CURRENT.tmp"
  mv -f -- "$CURRENT.tmp" "$CURRENT"
}

# list_side app|web <carpeta>: "app<TAB>tamaño<TAB>ruta" de cada archivo, sin
# entrar a lo que nunca se toca. Los enlaces no salen, así que no se tocan.
list_side() {
  local -n protected="PROTECTED_${1^^}"
  local name skip=()
  for name in "${protected[@]}"; do skip+=(-path "$2/$name" -o); done
  find "$2" -mindepth 1 \( "${skip[@]}" -false \) -prune -o -type f -printf "$1\t%s\t%P\n"
}

# ─── cPanel ───────────────────────────────────────────────────────────────────

# Como los botones de "Setup Node.js App". Responde un JSON con "result".
selector() {
  local out
  out=$(cloudlinux-selector "$@" --json --interpreter nodejs --app-root "$APP_ROOT") || true
  printf '%s' "$out" | python3 -c '
import json, sys
text = sys.stdin.read()
try:
    result = json.loads(text)
except ValueError:
    sys.exit("cPanel dio una respuesta inesperada: " + text[-1500:])
if result.get("result") != "success":
    sys.exit("cPanel respondio: " + json.dumps(result)[:1500])
'
}

# ─── Pasos ────────────────────────────────────────────────────────────────────

# Solo lee: lo que hace falta para el resumen y para decidir qué se toca
inspect() {
  local program
  [ -d "$APP" ] || fail "No existe la carpeta de la app: ~/$APP_ROOT (\"appDir\" en deploy/config.json)."
  [ -d "$WEB" ] || fail "No existe la raíz web: ~/$WEB_ROOT (\"webDir\" en deploy/config.json)."
  for program in cloudlinux-selector python3 tar gzip sha256sum base64 mariadb mariadb-dump; do
    command -v "$program" > /dev/null || fail "El servidor no tiene el programa $program."
  done
  load_db_vars
  with_db mariadb -N -e 'SELECT 1' "$DB_NAME" > /dev/null || fail "No se pudo entrar a la base $DB_NAME en $DB_HOST."
  printf 'db\t%s\t%s\n' "$DB_HOST" "$DB_NAME"
  if [ -f "$APP/package-lock.json" ]; then printf 'lock\t%s\n' "$(sha256sum < "$APP/package-lock.json" | cut -d' ' -f1)"; fi
  if [ -f "$APP/RELEASE" ]; then printf 'release\t%s\n' "$(head -n 1 "$APP/RELEASE")"; fi
  if [ -f "$CURRENT" ]; then printf 'current\t%s\n' "$(base64 -w0 "$CURRENT")"; fi
  list_side app "$APP"
  list_side web "$WEB"
}

prepare_dirs() {
  mkdir -p "$DEPLOY_DIR"/{packages,backups/code,backups/db}
  chmod 700 "$DEPLOY_DIR"
}

# receive_package <id> <sha256>: revisa lo que se subió y lo descomprime aparte
receive_package() {
  local package="$DEPLOY_DIR/packages/$1.tgz" incoming="$DEPLOY_DIR/incoming/$1"
  [ "$(sha256sum < "$package.part" | cut -d' ' -f1)" = "$2" ] || fail "El paquete llegó incompleto o dañado."
  mv -f -- "$package.part" "$package"
  # También lo que dejó un despliegue que falló
  rm -rf -- "$DEPLOY_DIR/incoming"
  mkdir -p "$incoming"
  tar -xzf "$package" -C "$incoming" --no-same-owner
  find "$incoming" -type d -exec chmod 755 {} +
  find "$incoming" -type f -exec chmod 644 {} +
}

# backup_code <id> <lista app> <lista web> <meta.json>
backup_code() {
  local final="$DEPLOY_DIR/backups/code/$1" part="$DEPLOY_DIR/backups/code/$1.part"
  [ ! -e "$final" ] || fail "Ya existe un respaldo del código con el nombre $1. Espera un minuto y vuelve a intentarlo."
  rm -rf -- "$part"
  mkdir "$part"
  printf '%s\n' "$2" | sed '/^$/d' | tar -C "$APP" --no-recursion --verbatim-files-from -czf "$part/app.tgz" -T -
  printf '%s\n' "$3" | sed '/^$/d' | tar -C "$WEB" --no-recursion --verbatim-files-from -czf "$part/web.tgz" -T -
  gzip -t "$part/app.tgz" "$part/web.tgz"
  printf '%s\n' "$4" > "$part/meta.json"
  mv -- "$part" "$final"
  du -sh "$final" | cut -f1
}

# mariadb-dump escribe esta línea solo si llegó al final
complete_dump() { gzip -dc "$1" | tail -n 1 | grep -q '^-- Dump completed'; }

# backup_db <id>
backup_db() {
  local final="$DEPLOY_DIR/backups/db/$1.sql.gz"
  local part="$final.part"
  [ ! -e "$final" ] || fail "Ya existe un respaldo de la base con el nombre $1. Espera un minuto y vuelve a intentarlo."
  load_db_vars
  # El respaldo tiene los datos del negocio: solo lo lee el dueño de la cuenta
  if ! (umask 077; with_db mariadb-dump --single-transaction --quick --no-tablespaces --hex-blob \
        --default-character-set=utf8mb4 "$DB_NAME" | gzip > "$part"); then
    rm -f -- "$part"
    fail "Falló el respaldo de la base $DB_NAME."
  fi
  if ! complete_dump "$part"; then
    rm -f -- "$part"
    fail "El respaldo de la base $DB_NAME quedó incompleto."
  fi
  mv -- "$part" "$final"
  du -h "$final" | cut -f1
}

# install_files <id> <poner app> <poner web> <borrar app> <borrar web> <current.json>
install_files() {
  local incoming="$DEPLOY_DIR/incoming/$1"
  assert_safe app "$2"; assert_safe web "$3"; assert_safe app "$4"; assert_safe web "$5"
  # Primero la lista: si esto se corta a la mitad, se sabe qué se pudo poner
  write_current "$6"
  copy_files "$incoming/app" "$APP" "$2"
  # index.html al final, cuando ya están los archivos que pide
  copy_files "$incoming/web" "$WEB" "$(printf '%s\n' "$3" | sed '/^index\.html$/d')"
  copy_files "$incoming/web" "$WEB" index.html
  delete_files "$APP" "$4"
  delete_files "$WEB" "$5"
}

# restore_code <id> <borrar app> <borrar web> <current.json mientras se regresa>
restore_code() {
  local backup="$DEPLOY_DIR/backups/code/$1"
  [ -f "$backup/meta.json" ] || fail "No existe el respaldo del código $1."
  assert_safe app "$2"; assert_safe web "$3"
  write_current "$4"
  tar -xpzf "$backup/app.tgz" -C "$APP"
  tar -xpzf "$backup/web.tgz" -C "$WEB"
  delete_files "$APP" "$2"
  delete_files "$WEB" "$3"
}

# load_dump <archivo>: deja la base igual al respaldo. Borra antes todas las
# tablas, porque el respaldo no quita las que se crearon después de él.
load_dump() {
  local drops
  drops=$(with_db mariadb -N -e "
    SELECT CONCAT('DROP ', IF(table_type = 'VIEW', 'VIEW', 'TABLE'), ' IF EXISTS \`', table_name, '\`;')
    FROM information_schema.tables WHERE table_schema = DATABASE()" "$DB_NAME") || return 1
  { echo 'SET FOREIGN_KEY_CHECKS = 0;'; printf '%s\n' "$drops"; gzip -dc "$1"; } \
    | with_db mariadb --default-character-set=utf8mb4 "$DB_NAME"
}

# restore_db <id> <id del respaldo de la base como está>
restore_db() {
  local dump="$DEPLOY_DIR/backups/db/$1.sql.gz" before="$DEPLOY_DIR/backups/db/$2.sql.gz"
  { [ -f "$dump" ] && complete_dump "$dump"; } || fail "El respaldo de la base $1 no existe o está dañado. La base no cambió."
  { [ -f "$before" ] && complete_dump "$before"; } || fail "No está el respaldo de la base como está. La base no cambió."
  load_db_vars
  if load_dump "$dump"; then return 0; fi
  if load_dump "$before"; then fail "No se pudo restaurar el respaldo $1. La base quedó como estaba."; fi
  fail "No se pudo restaurar el respaldo $1, y la base quedó a medias."
}

install_modules() { selector install-modules --skip-web-check; }
restart_app()     { selector restart; }

# delete_extras <lista app> <lista web>: los comprimidos del primer despliegue
delete_extras() {
  assert_safe app "$1"; assert_safe web "$2"
  delete_files "$APP" "$1"
  delete_files "$WEB" "$2"
}

# finish <current.json>: vacío si queda la versión de antes del primer despliegue
finish() {
  write_current "$1"
  rm -rf -- "$DEPLOY_DIR/incoming"
}

add_history() { printf '%s\n' "$1" >> "$DEPLOY_DIR/history.log"; }

# "code<TAB>id", "db<TAB>id" y "package<TAB>id" de lo que hay guardado
list_saved() {
  find "$DEPLOY_DIR/backups/code" -mindepth 1 -maxdepth 1 -type d ! -name '*.part' -printf 'code\t%f\n'
  find "$DEPLOY_DIR/backups/db" -maxdepth 1 -type f -name '*.sql.gz' -printf 'db\t%f\n' | sed 's/\.sql\.gz$//'
  find "$DEPLOY_DIR/packages" -maxdepth 1 -type f -name '*.tgz' -printf 'package\t%f\n' | sed 's/\.tgz$//'
}

# Para "npm run rollback": "code<TAB>id<TAB>suma de package-lock.json<TAB>meta.json
# en base64" y "db<TAB>id<TAB>tamaño"
list_backups() {
  local dir
  [ -d "$DEPLOY_DIR/backups" ] || return 0
  for dir in "$DEPLOY_DIR"/backups/code/*; do
    if [[ "$dir" == *.part ]] || [ ! -f "$dir/meta.json" ]; then continue; fi
    printf 'code\t%s\t%s\t%s\n' "$(basename "$dir")" \
      "$(tar -xOzf "$dir/app.tgz" package-lock.json | sha256sum | cut -d' ' -f1)" "$(base64 -w0 "$dir/meta.json")"
  done
  find "$DEPLOY_DIR/backups/db" -maxdepth 1 -type f -name '*.sql.gz' -printf '%f\t%s\n' | sed 's/\.sql\.gz\t/\t/; s/^/db\t/'
}

# prune <code> <db> <package>: borra esos respaldos y paquetes, por su nombre
prune() {
  local id
  while IFS= read -r id; do
    [ -z "$id" ] || [[ "$id" =~ ^[0-9]{8}-[0-9]{4}-[a-z0-9]+$ ]] || fail "Nombre de respaldo no permitido: $id"
  done <<< "$1"$'\n'"$2"$'\n'"$3"
  while IFS= read -r id; do [ -z "$id" ] || rm -rf -- "$DEPLOY_DIR/backups/code/$id"; done <<< "$1"
  while IFS= read -r id; do [ -z "$id" ] || rm -f -- "$DEPLOY_DIR/backups/db/$id.sql.gz"; done <<< "$2"
  while IFS= read -r id; do [ -z "$id" ] || rm -f -- "$DEPLOY_DIR/packages/$id.tgz"; done <<< "$3"
}
