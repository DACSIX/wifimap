#!/usr/bin/env bash
# =============================================================
#  WiFiMap Bucaramanga — Ejecuta los scripts de geoserver/ contra el GeoServer de Docker
#
#  Útil en un GeoServer NUEVO (volumen vacío, por ejemplo en el servidor) en lugar de migrar
#  el directorio de datos. Los scripts originales no cambian: aquí solo se les indica
#  a dónde conectarse:
#    - GeoServer:            http://localhost:$GEOSERVER_PORT/geoserver (puerto publicado en 127.0.0.1)
#    - Almacén PostGIS:      host "db", puerto 5432 (vistos DESDE el contenedor de GeoServer)
#    - Credenciales:         .env de la raíz (POSTGRES_*, GEOSERVER_USER/PASSWORD)
#    - Admin de GeoServer:   se pide por teclado (o GEOSERVER_ADMIN_PASSWORD en el entorno)
#
#  Uso:  bash docker/geoserver/scripts_geoserver.sh publicar_capas
#        bash docker/geoserver/scripts_geoserver.sh publicar_estilos
#        bash docker/geoserver/scripts_geoserver.sh configurar_seguridad
#        bash docker/geoserver/scripts_geoserver.sh todo        (los tres, en ese orden)
# =============================================================
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/../comun_docker.sh"

export GEOSERVER_URL="http://localhost:$(env_docker GEOSERVER_PORT 8083)/geoserver"
export GEOSERVER_WORKSPACE=wifimap
export GEOSERVER_DATASTORE=wifiBucaramanga
export GEOSERVER_DB_HOST=db
export GEOSERVER_DB_PORT=5432
export DB_NAME="$(env_docker POSTGRES_DB wifiBucaramanga)"
export PGDATABASE="$DB_NAME"
export PGUSER="$(env_docker POSTGRES_USER postgres)"
export PGPASSWORD="$(env_docker POSTGRES_PASSWORD)"
export PGHOST=localhost
export PGPORT="$(env_docker POSTGRES_PORT 5433)"
export GEOSERVER_USER="$(env_docker GEOSERVER_USER)"
export GEOSERVER_PASSWORD="$(env_docker GEOSERVER_PASSWORD)"
# configurar_seguridad.sh ofrece guardar la cuenta de servicio: que lo haga en el .env de Docker
export ENV_FILE="$ENV_DOCKER"

ejecutar() { info "geoserver/$1.sh -> $GEOSERVER_URL"; bash "$RAIZ/geoserver/$1.sh"; }
case "${1:-}" in
  publicar_capas|publicar_estilos|configurar_seguridad) ejecutar "$1" ;;
  todo)
    if [[ -z "${GEOSERVER_ADMIN_PASSWORD:-}" ]]; then
      read -r -s -p "Contraseña del ADMINISTRADOR de GeoServer: " GEOSERVER_ADMIN_PASSWORD; echo
      export GEOSERVER_ADMIN_PASSWORD
    fi
    ejecutar publicar_capas; ejecutar publicar_estilos; ejecutar configurar_seguridad ;;
  *) echo "Uso: bash docker/geoserver/scripts_geoserver.sh {publicar_capas|publicar_estilos|configurar_seguridad|todo}" >&2; exit 1 ;;
esac
