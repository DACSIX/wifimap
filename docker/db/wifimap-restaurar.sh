#!/usr/bin/env bash
# =============================================================
#  WiFiMap Bucaramanga — Restaura un respaldo (.dump) DENTRO del contenedor de la base
#  (instalado en la imagen como /usr/local/bin/wifimap-restaurar).
#
#  Lo usan:
#    - docker-entrypoint-initdb.d/20_wifimap.sh (primer arranque, volumen vacío)
#    - docker/restaurar_bd_docker.sh            (restauración manual desde el equipo)
#
#  Uso:  wifimap-restaurar <archivo.dump> [--reemplazar]
#  Sin --reemplazar se niega a restaurar si la base ya tiene tablas (no sobrescribe nada).
# =============================================================
set -Eeuo pipefail

dump="${1:-}"
[[ -f "$dump" ]] || { echo "Uso: wifimap-restaurar <archivo.dump> [--reemplazar]" >&2; exit 1; }
reemplazar=false; [[ "${2:-}" == "--reemplazar" ]] && reemplazar=true

BD="${POSTGRES_DB:?}"; USUARIO="${POSTGRES_USER:?}"
sql() { psql -X -q -v ON_ERROR_STOP=1 --username "$USUARIO" --no-password --dbname "$BD" "$@"; }

echo "[wifimap] Extensiones postgis y pgrouting en \"$BD\""
sql -c 'CREATE EXTENSION IF NOT EXISTS postgis; CREATE EXTENSION IF NOT EXISTS pgrouting;'

tablas="$(sql -At -c "SELECT count(*) FROM pg_tables WHERE schemaname = 'public' AND tablename <> 'spatial_ref_sys'")"
if [[ "$tablas" != "0" && "$reemplazar" != true ]]; then
  echo "[wifimap] ERROR: \"$BD\" ya tiene $tablas tablas. No se restaura para no sobrescribir datos." >&2
  echo "[wifimap]        Use --reemplazar solo si quiere reemplazarlas con el respaldo." >&2
  exit 1
fi

echo "[wifimap] Restaurando $(basename "$dump")…"
opciones=(--no-owner --no-privileges --exit-on-error)
$reemplazar && opciones+=(--clean --if-exists)
lista="$(mktemp)"
# Las extensiones ya existen: se omiten sus entradas para no chocar con la versión instalada
pg_restore -l "$dump" | grep -vE ' EXTENSION | COMMENT - EXTENSION ' > "$lista"
# SRID propios del respaldo (p. ej. 9377 MAGNA-SIRGAS Origen Nacional): se reemplazan en spatial_ref_sys
srids="$(pg_restore -a -t spatial_ref_sys -f - "$dump" | awk '/^COPY /{c=1;next} /^\\\.$/{c=0} c{print $1}' | grep -E '^[0-9]+$' | paste -sd, - || true)"
if [[ -n "$srids" ]]; then
  sql -c "DELETE FROM public.spatial_ref_sys WHERE srid IN ($srids)"
  echo "[wifimap] SRID del respaldo: $srids"
fi
pg_restore "${opciones[@]}" --username "$USUARIO" --dbname "$BD" -L "$lista" "$dump"
rm -f "$lista"

echo "[wifimap] Resumen:"
psql -X -At -F ' | ' --username "$USUARIO" --dbname "$BD" -c "
  SELECT 'PostGIS ' || postgis_lib_version() || ', pgRouting ' || (SELECT extversion FROM pg_extension WHERE extname = 'pgrouting')
  UNION ALL SELECT 'LimiteMunicipal4326: '    || count(*) FROM public.\"LimiteMunicipal4326\"
  UNION ALL SELECT 'ComunasBucaramanga4326: ' || count(*) FROM public.\"ComunasBucaramanga4326\"
  UNION ALL SELECT 'BarriosBucaramanga4326: ' || count(*) FROM public.\"BarriosBucaramanga4326\"
  UNION ALL SELECT 'ViasBucaramanga4326: '    || count(*) FROM public.\"ViasBucaramanga4326\"
  UNION ALL SELECT 'ZonasWifi4326: '          || count(*) FROM public.\"ZonasWifi4326\"
  UNION ALL SELECT 'red_vial: '               || count(*) FROM public.red_vial
  UNION ALL SELECT 'usuarios: '               || count(*) FROM public.usuario
  UNION ALL SELECT 'eventos (reporte): '      || count(*) FROM public.reporte;" | sed 's/^/[wifimap]   /'
echo "[wifimap] Restauración terminada."
