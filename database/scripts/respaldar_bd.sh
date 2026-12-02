#!/usr/bin/env bash
# =============================================================
#  WiFiMap Bucaramanga — Respaldo completo de la base de datos (pg_dump, formato custom)
#
#  Incluye las capas de QGIS, las vistas, el grafo de rutas (red_vial) y las tablas
#  usuario y reporte. Se guarda en data/export/ (no se sube a Git: *.dump en .gitignore).
#  El único respaldo versionado es database/respaldo/wifimap_sin_usuarios.dump (copia manual de uno --sin-usuarios).
#
#  Uso:  bash database/scripts/respaldar_bd.sh                 respaldo completo
#        bash database/scripts/respaldar_bd.sh --sin-usuarios   para desplegar: conserva la
#              estructura de usuario y reporte pero NO sus filas (ni cuentas de prueba ni eventos locales)
# =============================================================
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/comun.sh"
requiere pg_dump

DESTINO="$RAIZ/data/export"
mkdir -p "$DESTINO"
sufijo=""
extra=()
if [[ "${1:-}" == "--sin-usuarios" ]]; then
  extra=(--exclude-table-data=public.usuario --exclude-table-data=public.reporte)
  sufijo="_sin_usuarios"
fi
archivo="$DESTINO/${PGDATABASE}_$(date +%Y%m%d_%H%M)${sufijo}.dump"

info "Respaldando $PGDATABASE ($PGHOST:$PGPORT) en $archivo"
pg_dump -Fc --no-owner --no-privileges "${extra[@]}" -f "$archivo"
ok "Respaldo creado: $(basename "$archivo") ($(du -h "$archivo" | cut -f1))"
info "Contenido principal:"
pg_restore -l "$archivo" | grep -E 'TABLE DATA|EXTENSION ' | sed -E 's/^[0-9]+; [0-9]+ [0-9]+ //' | head -20
