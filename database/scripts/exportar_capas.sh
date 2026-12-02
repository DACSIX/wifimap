#!/usr/bin/env bash
# =============================================================
#  WiFiMap Bucaramanga — Exporta tablas y vistas de PostGIS a shapefile
#  (pgsql2shp). Útil para revisar en QGIS los resultados de las vistas.
#
#  Uso:  bash database/scripts/exportar_capas.sh [carpeta_salida]
#  Por defecto escribe en data/export/ (no se versiona: ver .gitignore)
# =============================================================
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/comun.sh"
requiere psql pgsql2shp

SALIDA="${1:-$RAIZ/data/export}"
mkdir -p "$SALIDA"

for objeto in v_zonas_wifi v_wifi_por_comuna v_barrios_acceso_wifi; do
  info "Exportando $objeto"
  pgsql2shp -f "$SALIDA/$objeto.shp" -h "$PGHOST" -p "$PGPORT" -u "$PGUSER" -g geom \
    "$PGDATABASE" "SELECT * FROM public.$objeto" >/dev/null
  printf 'UTF-8' > "$SALIDA/$objeto.cpg"
  ok "$SALIDA/$objeto.shp"
done
