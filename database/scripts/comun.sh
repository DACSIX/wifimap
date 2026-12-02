#!/usr/bin/env bash
# Funciones comunes de los scripts de base de datos (se incluye con "source").
# Lee la conexión desde backend/.env: nunca escriba credenciales en los scripts.

RAIZ="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
ENV_FILE="${ENV_FILE:-$RAIZ/backend/.env}"

# leer_env CLAVE [defecto] -> valor de backend/.env (sin comillas ni espacios).
# Una variable de entorno con el mismo nombre tiene prioridad (la usan los scripts de docker/).
leer_env() {
  local valor="${!1:-}"
  if [[ -n "$valor" ]]; then printf '%s' "$valor"; return; fi
  if [[ -f "$ENV_FILE" ]]; then
    valor="$(grep -E "^[[:space:]]*$1[[:space:]]*=" "$ENV_FILE" | tail -n1 | cut -d= -f2- | tr -d '\r' \
            | sed -e 's/^[[:space:]]*//' -e 's/[[:space:]]*$//' -e 's/^"\(.*\)"$/\1/' -e "s/^'\(.*\)'$/\1/")"
  fi
  [[ -z "$valor" || "$valor" == *"<"*">"* ]] && valor="${2:-}"
  printf '%s' "$valor"
}

# Las variables ya definidas en el entorno tienen prioridad sobre backend/.env
export PGHOST="${PGHOST:-$(leer_env DB_HOST localhost)}"
export PGPORT="${PGPORT:-$(leer_env DB_PORT 5432)}"
export PGDATABASE="${PGDATABASE:-$(leer_env DB_NAME wifiBucaramanga)}"
export PGUSER="${PGUSER:-$(leer_env DB_USER postgres)}"
if [[ -z "${PGPASSWORD:-}" ]]; then
  PGPASSWORD="$(leer_env DB_PASSWORD)"
  [[ -n "$PGPASSWORD" ]] && export PGPASSWORD
fi
export PGCLIENTENCODING=UTF8

# Herramientas de PostgreSQL: PATH, PG_BIN o instalación típica de Windows
if ! command -v psql >/dev/null 2>&1; then
  for d in "${PG_BIN:-}" /c/Program\ Files/PostgreSQL/*/bin /usr/lib/postgresql/*/bin; do
    if [[ -n "$d" && -x "$d/psql" || -x "$d/psql.exe" ]]; then export PATH="$d:$PATH"; break; fi
  done
fi

requiere() {
  for h in "$@"; do
    command -v "$h" >/dev/null 2>&1 || { echo "ERROR: no se encontró '$h'. Agregue la carpeta bin de PostgreSQL al PATH o defina PG_BIN." >&2; exit 1; }
  done
}

ejecutar_sql() { psql -X -q -v ON_ERROR_STOP=1 "$@"; }

info()  { printf '\033[1;34m==>\033[0m %s\n' "$*"; }
ok()    { printf '\033[1;32m OK\033[0m %s\n' "$*"; }
aviso() { printf '\033[1;33m !!\033[0m %s\n' "$*"; }
