#!/usr/bin/env bash
# =============================================================
#  WiFiMap Bucaramanga — Inicialización de la base de datos en Docker
#
#  La imagen oficial de PostgreSQL ejecuta este script UNA SOLA VEZ: cuando el volumen
#  de datos está vacío (primer arranque). Con datos existentes no se ejecuta, así que
#  nunca sobrescribe una base ya creada.
#
#  Crea las extensiones postgis y pgrouting y restaura /respaldo/$DB_INIT_DUMP
#  (carpeta database/respaldo del proyecto):
#    wifimap_sin_usuarios.dump    capas, vistas y red_vial, sin usuarios (versionado en Git)
#    wifimap_local_completo.dump  copia completa de la base local (docker/migrar_bd_local.sh)
# =============================================================
set -Eeuo pipefail

dump="/respaldo/${DB_INIT_DUMP:-wifimap_sin_usuarios.dump}"
if [[ ! -f "$dump" ]]; then
  echo "[wifimap] AVISO: no existe $dump. La base queda vacía (solo extensiones)."
  echo "[wifimap]        Restaure un respaldo con: bash docker/restaurar_bd_docker.sh <archivo.dump>"
  psql -X -q -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" \
       -c 'CREATE EXTENSION IF NOT EXISTS postgis; CREATE EXTENSION IF NOT EXISTS pgrouting;'
  exit 0
fi

/usr/local/bin/wifimap-restaurar "$dump"
