#!/usr/bin/env bash
# Funciones comunes de los scripts de docker/ (se incluye con "source").
# Lee la configuración del archivo .env de la RAÍZ (el de Docker Compose), nunca la muestra.

RAIZ="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ENV_DOCKER="$RAIZ/.env"
cd "$RAIZ"

# En Git Bash (Windows) evita que las rutas tipo /respaldo se conviertan en C:/Program Files/Git/respaldo
export MSYS_NO_PATHCONV=1

command -v docker >/dev/null || { echo "ERROR: no se encontró docker" >&2; exit 1; }
[[ -f "$ENV_DOCKER" ]] || { echo "ERROR: falta $ENV_DOCKER (copie .env.example como .env y complételo)" >&2; exit 1; }

# env_docker CLAVE [defecto] -> valor del .env de la raíz (sin comillas)
env_docker() {
  local v
  v="$(grep -E "^[[:space:]]*$1[[:space:]]*=" "$ENV_DOCKER" | tail -n1 | cut -d= -f2- | tr -d '\r' \
      | sed -e 's/^[[:space:]]*//' -e 's/[[:space:]]*$//' -e 's/^"\(.*\)"$/\1/' -e "s/^'\(.*\)'$/\1/")"
  [[ -z "$v" || "$v" == *"<"*">"* ]] && v="${2:-}"
  printf '%s' "$v"
}

info()  { printf '\033[1;34m==>\033[0m %s\n' "$*"; }
ok()    { printf '\033[1;32m OK\033[0m %s\n' "$*"; }
aviso() { printf '\033[1;33m !!\033[0m %s\n' "$*"; }
falla() { printf '\033[1;31m XX\033[0m %s\n' "$*"; }
