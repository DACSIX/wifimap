#!/usr/bin/env bash
# =============================================================
#  WiFiMap Bucaramanga — Publica los estilos SLD en GeoServer (API REST)
#  y los asigna como estilo por defecto de cada capa del workspace.
#
#  Requiere una cuenta ADMINISTRADORA de GeoServer. Se lee de las variables
#  de entorno GEOSERVER_ADMIN_USER / GEOSERVER_ADMIN_PASSWORD o, si no
#  existen, de backend/.env. Si no hay contraseña la solicita por teclado.
#  Nunca escriba la contraseña en este archivo.
#
#  Uso:  bash geoserver/publicar_estilos.sh
# =============================================================
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/../database/scripts/comun.sh"
command -v curl >/dev/null || { echo "ERROR: se requiere curl" >&2; exit 1; }

GS_URL="$(leer_env GEOSERVER_URL http://localhost:8082/geoserver)"
WS="$(leer_env GEOSERVER_WORKSPACE wifimap)"
GS_USER="${GEOSERVER_ADMIN_USER:-$(leer_env GEOSERVER_ADMIN_USER admin)}"
GS_PASS="${GEOSERVER_ADMIN_PASSWORD:-$(leer_env GEOSERVER_ADMIN_PASSWORD)}"
if [[ -z "$GS_PASS" ]]; then read -r -s -p "Contraseña de GeoServer para '$GS_USER': " GS_PASS; echo; fi
ESTILOS_DIR="$RAIZ/geoserver/styles"

# estilo : capa
PARES=(
  "wifimap_limite:$(leer_env LAYER_LIMITE LimiteMunicipal4326)"
  "wifimap_comunas:$(leer_env LAYER_COMUNAS ComunasBucaramanga4326)"
  "wifimap_barrios:$(leer_env LAYER_BARRIOS BarriosBucaramanga4326)"
  "wifimap_vias:$(leer_env LAYER_VIAS ViasBucaramanga4326)"
  "wifimap_zonas_wifi:$(leer_env LAYER_WIFI ZonasWifi4326)"
)

gs() { curl -sS -o /dev/null -w '%{http_code}' -u "$GS_USER:$GS_PASS" "$@"; }

info "GeoServer: $GS_URL · workspace $WS · usuario $GS_USER"
codigo="$(gs "$GS_URL/rest/workspaces/$WS.json")"
[[ "$codigo" == "200" ]] || { echo "ERROR: no se pudo acceder a la API REST (HTTP $codigo). Revise usuario/contraseña." >&2; exit 1; }

for par in "${PARES[@]}"; do
  estilo="${par%%:*}"; capa="${par##*:}"; sld="$ESTILOS_DIR/$estilo.sld"
  [[ -f "$sld" ]] || { aviso "No existe $sld"; continue; }

  if [[ "$(gs "$GS_URL/rest/workspaces/$WS/styles/$estilo.json")" == "200" ]]; then
    codigo="$(gs -X PUT -H 'Content-Type: application/vnd.ogc.sld+xml' --data-binary "@$sld" "$GS_URL/rest/workspaces/$WS/styles/$estilo")"
    accion="actualizado"
  else
    codigo="$(gs -X POST -H 'Content-Type: application/vnd.ogc.sld+xml' --data-binary "@$sld" "$GS_URL/rest/workspaces/$WS/styles?name=$estilo")"
    accion="creado"
  fi
  [[ "$codigo" =~ ^20[01]$ ]] || { aviso "Estilo $estilo: HTTP $codigo"; continue; }

  codigo="$(gs -X PUT -H 'Content-Type: application/json' \
    -d "{\"layer\":{\"defaultStyle\":{\"name\":\"$estilo\",\"workspace\":\"$WS\"}}}" \
    "$GS_URL/rest/layers/$WS:$capa")"
  if [[ "$codigo" == "200" ]]; then ok "$estilo $accion y asignado a $WS:$capa"; else aviso "$estilo $accion, pero no se asignó a $WS:$capa (HTTP $codigo)"; fi
done
