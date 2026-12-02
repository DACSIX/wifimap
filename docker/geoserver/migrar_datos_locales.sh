#!/usr/bin/env bash
# =============================================================
#  WiFiMap Bucaramanga — Copia el directorio de datos de GeoServer LOCAL al volumen de Docker
#
#  Conserva TODO tal cual: workspace wifimap, almacén PostGIS, las 5 capas, los estilos SLD
#  y su asignación, la seguridad (roles, cuenta de servicio, reglas, contraseña de admin)
#  y el llavero que cifra la contraseña del almacén.
#
#  - El origen se monta en SOLO LECTURA: el GeoServer local no se modifica.
#  - Solo se ajusta la COPIA: el almacén de wifimap pasa de host "localhost" a "db"
#    (nombre del servicio de PostgreSQL en la red de Docker, puerto interno 5432).
#  - Se niega a escribir si el volumen ya tiene un directorio de datos (no sobrescribe).
#  - La carpeta logs/ no se copia.
#
#  Requisito: el almacén usa el usuario y la contraseña de PostgreSQL que se definen en .env
#  (POSTGRES_USER / POSTGRES_PASSWORD), los mismos de la base local.
#
#  Uso:  bash docker/geoserver/migrar_datos_locales.sh [carpeta_data_dir]
#        (por defecto C:/ProgramData/GeoServer, el de la instalación de Windows)
# =============================================================
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/../comun_docker.sh"

ORIGEN="${1:-C:/ProgramData/GeoServer}"
VOLUMEN="wifimap_geoserver_data"
IMAGEN="docker.osgeo.org/geoserver:3.0.2"
WS="wifimap"

[[ -f "$ORIGEN/global.xml" && -d "$ORIGEN/workspaces/$WS" ]] \
  || { echo "ERROR: $ORIGEN no parece un directorio de datos de GeoServer con el workspace $WS" >&2; exit 1; }

if docker compose ps --services --status running | grep -qx geoserver; then
  echo "ERROR: el contenedor geoserver está en ejecución. Deténgalo primero: docker compose stop geoserver" >&2; exit 1
fi

if docker volume inspect "$VOLUMEN" >/dev/null 2>&1; then
  if docker run --rm -v "$VOLUMEN:/destino:ro" --entrypoint sh "$IMAGEN" -c 'test -f /destino/global.xml'; then
    echo "ERROR: el volumen $VOLUMEN ya tiene un directorio de datos de GeoServer. No se sobrescribe." >&2
    echo "       (Si de verdad quiere reemplazarlo, haga primero una copia: ver DOCKER.md, sección 9)" >&2
    exit 1
  fi
else
  # Con las etiquetas de Compose, "docker compose up" lo reconoce como propio
  docker volume create --label com.docker.compose.project=wifimap --label com.docker.compose.volume=geoserver_data "$VOLUMEN" >/dev/null
  ok "Volumen $VOLUMEN creado"
fi

info "Copiando $ORIGEN -> volumen $VOLUMEN (origen en solo lectura)…"
docker run --rm -v "$ORIGEN:/origen:ro" -v "$VOLUMEN:/destino" --entrypoint bash "$IMAGEN" -c '
  set -e
  tar -C /origen --exclude=./logs -cf - . | tar -C /destino -xf -
  mkdir -p /destino/logs
  # Almacenes PostGIS del workspace: localhost -> db (nombre del servicio en la red de Docker)
  for f in /destino/workspaces/'"$WS"'/*/datastore.xml; do
    grep -q "<entry key=\"dbtype\">postgis</entry>" "$f" || continue
    sed -i -E "s#(<entry key=\"host\">)(localhost|127\.0\.0\.1)(</entry>)#\1db\3#; s#(<entry key=\"port\">)[0-9]+(</entry>)#\15432\2#" "$f"
    echo "   almacén $(basename "$(dirname "$f")"): host=$(sed -nE "s#.*<entry key=\"host\">([^<]*)</entry>.*#\1#p" "$f"), puerto=$(sed -nE "s#.*<entry key=\"port\">([^<]*)</entry>.*#\1#p" "$f")"
  done
  echo "   capas de '"$WS"': $(ls -d /destino/workspaces/'"$WS"'/*/*/ 2>/dev/null | wc -l) · estilos: $(ls /destino/workspaces/'"$WS"'/styles/*.sld 2>/dev/null | wc -l)"
  du -sh /destino | cut -f1 | sed "s/^/   tamaño copiado: /"
'
ok "Directorio de datos migrado. Inicie GeoServer con: docker compose up -d geoserver"
aviso "Deje GEOSERVER_ADMIN_PASSWORD_INICIAL vacío en .env: si tiene valor, la imagen reemplaza los usuarios."
