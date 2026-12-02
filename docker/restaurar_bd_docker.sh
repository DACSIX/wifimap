#!/usr/bin/env bash
# =============================================================
#  WiFiMap Bucaramanga — Restaura un respaldo (.dump) en la base del contenedor "db"
#
#  Copia el archivo al contenedor y ejecuta wifimap-restaurar (incluido en la imagen).
#  Sin --reemplazar se niega si la base ya tiene tablas. Con --reemplazar pide
#  confirmación escrita, porque borra y recrea los objetos que trae el respaldo.
#
#  Uso:  bash docker/restaurar_bd_docker.sh <archivo.dump> [--reemplazar]
# =============================================================
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/comun_docker.sh"

archivo="${1:-}"
[[ -f "$archivo" ]] || { echo "Uso: bash docker/restaurar_bd_docker.sh <archivo.dump> [--reemplazar]" >&2; exit 1; }
extra=()
if [[ "${2:-}" == "--reemplazar" ]]; then
  aviso "Se REEMPLAZARÁN las tablas de la base del contenedor con el contenido de $(basename "$archivo")."
  read -r -p "Escriba REEMPLAZAR para continuar: " resp
  [[ "$resp" == "REEMPLAZAR" ]] || { echo "Cancelado."; exit 1; }
  extra=(--reemplazar)
fi

docker compose ps --status running --services | grep -qx db || { echo "ERROR: el servicio db no está en ejecución (docker compose up -d db)" >&2; exit 1; }
info "Copiando $(basename "$archivo") al contenedor…"
docker compose cp "$archivo" db:/tmp/wifimap_restaurar.dump
docker compose exec -T db wifimap-restaurar /tmp/wifimap_restaurar.dump "${extra[@]}"
docker compose exec -T db rm -f /tmp/wifimap_restaurar.dump
ok "Listo. Reinicie la API para refrescar su estado: docker compose restart backend"
