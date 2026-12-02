#!/usr/bin/env bash
# =============================================================
#  WiFiMap Bucaramanga — Carga automatizada de capas (shapefile -> PostGIS)
#
#  Toma los shapefiles de la carpeta Qgis/ en MAGNA-SIRGAS Origen-Nacional
#  (EPSG:9377), los transforma a WGS 84 (EPSG:4326) y los carga en PostGIS
#  con la misma estructura que dejó QGIS (tabla "<Capa>4326", clave id, columna geom).
#
#  Por seguridad NO reemplaza tablas existentes, salvo que se use --forzar.
#
#  Uso:
#    bash database/scripts/cargar_capas.sh [opciones]
#  Opciones:
#    --esquema NOMBRE         Esquema destino (por defecto: public)
#    --herramienta H          ogr2ogr (defecto) | shp2pgsql
#    --srid-origen S          9377 (defecto, transforma a 4326) | 4326 (sin transformar)
#    --solo CAPA              Carga solo una capa (p. ej. ZonasWifi)
#    --forzar                 Reemplaza las tablas si ya existen
#  Ejemplo de prueba sin tocar las tablas del proyecto:
#    bash database/scripts/cargar_capas.sh --esquema carga_prueba
# =============================================================
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/comun.sh"

ESQUEMA="public"; HERRAMIENTA="ogr2ogr"; SRID_ORIGEN="9377"; SOLO=""; FORZAR=0
while [[ $# -gt 0 ]]; do
  case "$1" in
    --esquema)      ESQUEMA="$2"; shift 2 ;;
    --herramienta)  HERRAMIENTA="$2"; shift 2 ;;
    --srid-origen)  SRID_ORIGEN="$2"; shift 2 ;;
    --solo)         SOLO="$2"; shift 2 ;;
    --forzar)       FORZAR=1; shift ;;
    -h|--help)      sed -n '2,22p' "$0"; exit 0 ;;
    *) echo "Opción desconocida: $1" >&2; exit 1 ;;
  esac
done
[[ "$ESQUEMA" =~ ^[a-z_][a-z0-9_]*$ ]] || { echo "Esquema inválido: $ESQUEMA (use minúsculas)" >&2; exit 1; }
[[ "$SRID_ORIGEN" == "9377" || "$SRID_ORIGEN" == "4326" ]] || { echo "--srid-origen debe ser 9377 o 4326" >&2; exit 1; }
case "$HERRAMIENTA" in
  ogr2ogr)   requiere psql ogr2ogr ;;
  shp2pgsql) requiere psql shp2pgsql ;;
  *) echo "--herramienta debe ser ogr2ogr o shp2pgsql" >&2; exit 1 ;;
esac

# Capa (prefijo del shapefile) : columna clave usada por QGIS : tipo de geometría destino
CAPAS=(
  "LimiteMunicipal:id:PROMOTE_TO_MULTI"
  "ComunasBucaramanga:id:PROMOTE_TO_MULTI"
  "BarriosBucaramanga:id:PROMOTE_TO_MULTI"
  "ViasBucaramanga:id:PROMOTE_TO_MULTI"
  "ZonasWifi:id_0:POINT"   # el shapefile ya trae un campo "id" (id de la fuente)
)

info "Base de datos: $PGDATABASE en $PGHOST:$PGPORT · esquema \"$ESQUEMA\" · $HERRAMIENTA · EPSG:$SRID_ORIGEN -> EPSG:4326"
ejecutar_sql -c "CREATE EXTENSION IF NOT EXISTS postgis; CREATE SCHEMA IF NOT EXISTS \"$ESQUEMA\";"

cargadas=0
for entrada in "${CAPAS[@]}"; do
  IFS=: read -r capa clave tipo_geom <<< "$entrada"
  [[ -n "$SOLO" && "$SOLO" != "$capa" ]] && continue
  srid="$SRID_ORIGEN"
  shp="$RAIZ/Qgis/${capa}${srid}.shp"
  tabla="${capa}4326"
  tmp="_carga_$(echo "$capa" | tr '[:upper:]' '[:lower:]')"

  if [[ ! -f "$shp" && "$srid" != "4326" && -f "$RAIZ/Qgis/${capa}4326.shp" ]]; then
    aviso "No hay versión EPSG:$srid de $capa: se usa ${capa}4326.shp sin transformar"
    srid="4326"; shp="$RAIZ/Qgis/${capa}4326.shp"
  fi
  if [[ ! -f "$shp" ]]; then aviso "No existe $shp: se omite"; continue; fi

  existe="$(psql -XAt -c "SELECT to_regclass('\"$ESQUEMA\".\"$tabla\"') IS NOT NULL")"
  if [[ "$existe" == "t" && $FORZAR -eq 0 ]]; then
    aviso "\"$ESQUEMA\".\"$tabla\" ya existe: se conserva (use --forzar para reemplazarla)"
    continue
  fi

  info "Cargando $(basename "$shp") (EPSG:$srid) -> \"$ESQUEMA\".\"$tabla\""
  if [[ "$HERRAMIENTA" == "ogr2ogr" ]]; then
    # PGDump genera un archivo SQL que luego ejecuta psql (no requiere el driver PostgreSQL de GDAL)
    sql_tmp="$(mktemp -d)/$tmp.sql"
    ogr2ogr -f PGDump "$sql_tmp" "$shp" \
      -nln "$tmp" -s_srs "EPSG:$srid" -t_srs EPSG:4326 -nlt "$tipo_geom" \
      -lco SCHEMA="$ESQUEMA" -lco GEOMETRY_NAME=geom -lco FID="$clave" \
      -lco SPATIAL_INDEX=NONE -lco DROP_TABLE=IF_EXISTS -lco CREATE_SCHEMA=OFF \
      -lco PRECISION=NO   # numéricos sin el ancho declarado en el .dbf (evita desbordamientos)
    ejecutar_sql -f "$sql_tmp" >/dev/null
    rm -rf "$(dirname "$sql_tmp")"
  else
    srid_arg="$srid"; [[ "$srid" != "4326" ]] && srid_arg="$srid:4326"
    ejecutar_sql -c "DROP TABLE IF EXISTS \"$ESQUEMA\".\"$tmp\";"
    shp2pgsql -s "$srid_arg" -W UTF-8 -g geom -D -c "$shp" "$ESQUEMA.$tmp" | ejecutar_sql
    ejecutar_sql -c "ALTER TABLE \"$ESQUEMA\".\"$tmp\" RENAME COLUMN gid TO \"$clave\";"
  fi

  # Nombre definitivo (con mayúsculas, como en QGIS/GeoServer) e índice espacial
  ejecutar_sql <<SQL
BEGIN;
DROP TABLE IF EXISTS "$ESQUEMA"."$tabla" CASCADE;
ALTER TABLE "$ESQUEMA"."$tmp" RENAME TO "$tabla";
-- La clave primaria conserva el nombre temporal: se renombra para permitir recargas
DO \$\$
DECLARE pk text;
BEGIN
  SELECT conname INTO pk FROM pg_constraint
   WHERE conrelid = '"$ESQUEMA"."$tabla"'::regclass AND contype = 'p';
  IF pk IS NOT NULL THEN
    EXECUTE format('ALTER TABLE %I.%I RENAME CONSTRAINT %I TO %I', '$ESQUEMA', '$tabla', pk, '${tabla}_pkey');
  END IF;
END \$\$;
CREATE INDEX "sidx_${tabla}_geom" ON "$ESQUEMA"."$tabla" USING gist (geom);
ANALYZE "$ESQUEMA"."$tabla";
COMMIT;
SQL
  # (solo ASCII en -c: en Windows los argumentos pasan por la página de códigos del sistema)
  ok "$tabla: $(psql -XAt -c "SELECT count(*) || ' registros, ' || GeometryType(geom) || ', SRID ' || ST_SRID(geom) FROM \"$ESQUEMA\".\"$tabla\" GROUP BY GeometryType(geom), ST_SRID(geom) LIMIT 1")"
  cargadas=$((cargadas + 1))
done

info "Capas cargadas: $cargadas"
[[ "$ESQUEMA" == "public" && $cargadas -gt 0 ]] && aviso "Si reemplazó tablas, vuelva a ejecutar crear_esquema.sh (las vistas dependen de ellas) y recargue las capas en GeoServer."
exit 0
