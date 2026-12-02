#!/usr/bin/env bash
# =============================================================
#  WiFiMap Bucaramanga — Respaldo de la base del contenedor "db" (pg_dump, formato custom)
#
#  Se guarda en data/export/ (no se sube a Git).
#  Uso:  bash docker/respaldar_bd_docker.sh                 respaldo completo
#        bash docker/respaldar_bd_docker.sh --sin-usuarios  sin filas de usuario ni reporte
# =============================================================
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/comun_docker.sh"

BD="$(env_docker POSTGRES_DB wifiBucaramanga)"
USUARIO="$(env_docker POSTGRES_USER postgres)"
extra=(); sufijo=""
if [[ "${1:-}" == "--sin-usuarios" ]]; then
  extra=(--exclude-table-data=public.usuario --exclude-table-data=public.reporte); sufijo="_sin_usuarios"
fi
mkdir -p "$RAIZ/data/export"
archivo="data/export/${BD}_docker_$(date +%Y%m%d_%H%M)${sufijo}.dump"

info "Respaldando \"$BD\" del contenedor db en $archivo"
docker compose exec -T db pg_dump -Fc --no-owner --no-privileges --username "$USUARIO" --dbname "$BD" "${extra[@]}" > "$archivo"
[[ -s "$archivo" ]] || { echo "ERROR: el respaldo quedó vacío" >&2; rm -f "$archivo"; exit 1; }
ok "Respaldo creado: $archivo ($(du -h "$archivo" | cut -f1))"
