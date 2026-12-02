#!/usr/bin/env bash
# =============================================================
#  WiFiMap Bucaramanga — Restaura un respaldo (.dump) en la base de datos de backend/.env
#  Pensado para el servidor de despliegue.
#
#  - Crea la base de datos si no existe y las extensiones postgis y pgrouting
#    (deben estar instaladas en el servidor: postgresql-XX-postgis-3 y postgresql-XX-pgrouting).
#  - Si la base ya tiene tablas, se detiene salvo que se indique --reemplazar
#    (borra y recrea los objetos del respaldo).
#
#  Uso:  bash database/scripts/restaurar_bd.sh data/export/wifiBucaramanga_AAAAMMDD_HHMM.dump [--reemplazar]
# =============================================================
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/comun.sh"
requiere psql pg_restore

archivo="${1:-}"
[[ -f "$archivo" ]] || { echo "Uso: bash database/scripts/restaurar_bd.sh <archivo.dump> [--reemplazar]" >&2; exit 1; }
reemplazar=false; [[ "${2:-}" == "--reemplazar" ]] && reemplazar=true

info "Destino: $PGDATABASE en $PGHOST:$PGPORT (usuario $PGUSER)"
if ! psql -XAtq -d postgres -c "SELECT 1 FROM pg_database WHERE datname = '$PGDATABASE'" | grep -q 1; then
  info "Creando la base de datos $PGDATABASE"
  psql -Xq -d postgres -c "CREATE DATABASE \"$PGDATABASE\" ENCODING 'UTF8' TEMPLATE template0"
fi
ejecutar_sql -c "CREATE EXTENSION IF NOT EXISTS postgis; CREATE EXTENSION IF NOT EXISTS pgrouting;"

tablas="$(psql -XAtq -c "SELECT count(*) FROM pg_tables WHERE schemaname = 'public' AND tablename NOT IN ('spatial_ref_sys')")"
if [[ "$tablas" != "0" && "$reemplazar" != true ]]; then
  echo "ERROR: $PGDATABASE ya tiene $tablas tablas. Use --reemplazar para sobrescribirlas con el respaldo." >&2
  exit 1
fi

info "Restaurando $(basename "$archivo")…"
opciones=(--no-owner --no-privileges --exit-on-error)
$reemplazar && opciones+=(--clean --if-exists)
# Las extensiones ya existen: se omiten sus entradas del respaldo para no chocar con la versión instalada
lista="$(mktemp)"
pg_restore -l "$archivo" | grep -vE ' EXTENSION | COMMENT - EXTENSION ' > "$lista"
# SRID propios del respaldo (p. ej. 9377 MAGNA-SIRGAS Origen Nacional) en spatial_ref_sys: se reemplazan
# para que la definición sea la del respaldo y no choque con una existente
srids="$(pg_restore -a -t spatial_ref_sys -f - "$archivo" | awk '/^COPY /{c=1;next} /^\\\.$/{c=0} c{print $1}' | grep -E '^[0-9]+$' | paste -sd, - || true)"
if [[ -n "$srids" ]]; then
  ejecutar_sql -c "DELETE FROM public.spatial_ref_sys WHERE srid IN ($srids)"
  info "SRID del respaldo: $srids"
fi
pg_restore "${opciones[@]}" -L "$lista" -d "$PGDATABASE" "$archivo"
rm -f "$lista"
ok "Respaldo restaurado"

psql -XAt -F ' | ' -c "
  SELECT 'PostGIS ' || postgis_lib_version() || ', pgRouting ' || (SELECT extversion FROM pg_extension WHERE extname = 'pgrouting')
  UNION ALL SELECT 'zonas WiFi: ' || count(*) FROM public.v_zonas_wifi
  UNION ALL SELECT 'tramos red_vial: ' || count(*) FROM public.red_vial
  UNION ALL SELECT 'usuarios: ' || count(*) FROM public.usuario
  UNION ALL SELECT 'eventos (reporte): ' || count(*) FROM public.reporte;"
info "Siguiente paso: cree el administrador con  cd backend && node scripts/crear_admin.js"
