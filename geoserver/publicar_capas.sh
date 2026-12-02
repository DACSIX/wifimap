#!/usr/bin/env bash
# =============================================================
#  WiFiMap Bucaramanga — Publica en GeoServer el workspace, el almacén PostGIS
#  y las 5 capas del proyecto (API REST). Pensado para un GeoServer nuevo, por
#  ejemplo en el servidor de despliegue. Lo que ya existe se deja como está.
#
#  Orden en un GeoServer nuevo:
#    1. bash geoserver/publicar_capas.sh
#    2. bash geoserver/publicar_estilos.sh
#    3. bash geoserver/configurar_seguridad.sh
#
#  Credenciales (nunca se escriben en este archivo ni se muestran):
#    - Administrador de GeoServer: GEOSERVER_ADMIN_USER / GEOSERVER_ADMIN_PASSWORD
#      (entorno o backend/.env); si falta la contraseña, se pide por teclado.
#    - Conexión del almacén a PostgreSQL: GEOSERVER_DB_USER / GEOSERVER_DB_PASSWORD si existen
#      (recomendado: un rol de SOLO LECTURA, ver docs/11_despliegue.md); si no, DB_USER / DB_PASSWORD.
#      GEOSERVER_DB_HOST permite otra dirección de la BD vista desde GeoServer (por defecto DB_HOST).
#
#  Uso:  bash geoserver/publicar_capas.sh
# =============================================================
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/../database/scripts/comun.sh"
command -v curl >/dev/null || { echo "ERROR: se requiere curl" >&2; exit 1; }

GS_URL="$(leer_env GEOSERVER_URL http://localhost:8080/geoserver)"
WS="$(leer_env GEOSERVER_WORKSPACE wifimap)"
ALMACEN="$(leer_env GEOSERVER_DATASTORE wifimap_postgis)"
GS_USER="${GEOSERVER_ADMIN_USER:-$(leer_env GEOSERVER_ADMIN_USER admin)}"
GS_PASS="${GEOSERVER_ADMIN_PASSWORD:-$(leer_env GEOSERVER_ADMIN_PASSWORD)}"
if [[ -z "$GS_PASS" ]]; then read -r -s -p "Contraseña del ADMINISTRADOR de GeoServer ('$GS_USER'): " GS_PASS; echo; fi

BD_HOST="$(leer_env GEOSERVER_DB_HOST "$PGHOST")"
# Puerto de la BD visto desde GeoServer (en Docker: 5432 interno, aunque el equipo use otro)
BD_PORT="$(leer_env GEOSERVER_DB_PORT "$PGPORT")"
BD_USER="$(leer_env GEOSERVER_DB_USER "$PGUSER")"
BD_PASS="$(leer_env GEOSERVER_DB_PASSWORD)"; BD_PASS="${BD_PASS:-${PGPASSWORD:-}}"
if [[ -z "$BD_PASS" ]]; then read -r -s -p "Contraseña de PostgreSQL para '$BD_USER' (almacén de GeoServer): " BD_PASS; echo; fi
ESQUEMA="$(leer_env DB_SCHEMA public)"

CAPAS=(
  "$(leer_env LAYER_LIMITE LimiteMunicipal4326)|Límite municipal de Bucaramanga"
  "$(leer_env LAYER_COMUNAS ComunasBucaramanga4326)|Comunas de Bucaramanga"
  "$(leer_env LAYER_BARRIOS BarriosBucaramanga4326)|Barrios de Bucaramanga"
  "$(leer_env LAYER_VIAS ViasBucaramanga4326)|Red vial (OpenStreetMap)"
  "$(leer_env LAYER_WIFI ZonasWifi4326)|Zonas WiFi gratuitas BGA +conectada"
)

gs() { curl -sS -o /dev/null -w '%{http_code}' -u "$GS_USER:$GS_PASS" "$@"; }
# JSON por la entrada estándar: la contraseña de la BD no aparece en la lista de procesos
gs_json() { curl -sS -o /dev/null -w '%{http_code}' -u "$GS_USER:$GS_PASS" -X POST -H 'Content-Type: application/json' --data-binary @- "$1"; }
json_txt() { printf '%s' "$1" | sed -e 's/\\/\\\\/g' -e 's/"/\\"/g'; }

info "GeoServer: $GS_URL · administrador $GS_USER"
codigo="$(gs "$GS_URL/rest/about/version.json")"
[[ "$codigo" == "200" ]] || { echo "ERROR: no se pudo acceder a la API REST (HTTP $codigo). Revise la URL y la contraseña de administrador." >&2; exit 1; }

# 1. Workspace
if [[ "$(gs "$GS_URL/rest/workspaces/$WS.json")" == "200" ]]; then
  ok "Workspace $WS (ya existía)"
else
  c="$(printf '{"workspace":{"name":"%s"}}' "$WS" | gs_json "$GS_URL/rest/workspaces")"
  [[ "$c" == "201" ]] || { echo "ERROR: no se pudo crear el workspace $WS (HTTP $c)" >&2; exit 1; }
  ok "Workspace $WS creado"
fi

# 2. Almacén PostGIS
if [[ "$(gs "$GS_URL/rest/workspaces/$WS/datastores/$ALMACEN.json")" == "200" ]]; then
  ok "Almacén $ALMACEN (ya existía; no se modifica su conexión)"
else
  # printf (y no un heredoc) para que las barras invertidas de la contraseña lleguen intactas
  entrada() { printf '{"@key":"%s","$":"%s"}' "$1" "$(json_txt "$2")"; }
  cuerpo="$(printf '{"dataStore":{"name":"%s","description":"PostGIS %s (WiFiMap Bucaramanga)","connectionParameters":{"entry":[%s]}}}' \
    "$(json_txt "$ALMACEN")" "$(json_txt "$PGDATABASE")" "$(IFS=,; echo "$(entrada dbtype postgis),$(entrada host "$BD_HOST"),$(entrada port "$BD_PORT"),$(entrada database "$PGDATABASE"),$(entrada schema "$ESQUEMA"),$(entrada user "$BD_USER"),$(entrada passwd "$BD_PASS"),$(entrada 'Expose primary keys' true),$(entrada 'Loose bbox' true),$(entrada 'Estimated extends' false),$(entrada 'max connections' 10),$(entrada 'min connections' 1)")")"
  c="$(printf '%s' "$cuerpo" | gs_json "$GS_URL/rest/workspaces/$WS/datastores")"
  [[ "$c" == "201" ]] || { echo "ERROR: no se pudo crear el almacén $ALMACEN (HTTP $c). Revise la conexión a PostgreSQL desde GeoServer." >&2; exit 1; }
  ok "Almacén $ALMACEN creado ($BD_USER@$BD_HOST:$BD_PORT/$PGDATABASE)"
fi

# 3. Capas (feature types); GeoServer calcula la extensión a partir de los datos
for par in "${CAPAS[@]}"; do
  capa="${par%%|*}"; titulo="${par#*|}"
  if [[ "$(gs "$GS_URL/rest/layers/$WS:$capa.json")" == "200" ]]; then ok "Capa $WS:$capa (ya existía)"; continue; fi
  cuerpo="$(printf '{"featureType":{"name":"%s","nativeName":"%s","title":"%s","srs":"EPSG:4326","projectionPolicy":"FORCE_DECLARED","enabled":true}}' \
    "$capa" "$capa" "$(json_txt "$titulo")")"
  c="$(printf '%s' "$cuerpo" | gs_json "$GS_URL/rest/workspaces/$WS/datastores/$ALMACEN/featuretypes")"
  if [[ "$c" == "201" ]]; then ok "Capa $WS:$capa publicada (WMS y WFS)"; else aviso "Capa $capa: HTTP $c (¿existe la tabla \"$capa\" en $ESQUEMA?)"; fi
done

# 4. Comprobación por WMS
url="$GS_URL/$WS/wms?service=WMS&version=1.3.0&request=GetCapabilities"
n="$(curl -sS -u "$GS_USER:$GS_PASS" "$url" | grep -oE "<Name>($WS:)?[A-Za-z0-9_]+4326</Name>" | sort -u | wc -l)"
info "Capas visibles por WMS en $WS: $n"
info "Siguiente: bash geoserver/publicar_estilos.sh  y luego  bash geoserver/configurar_seguridad.sh"
