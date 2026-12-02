#!/usr/bin/env bash
# =============================================================
#  WiFiMap Bucaramanga — Paso 1 de la migración: copia COMPLETA de la base LOCAL
#
#  Hace un pg_dump (solo lectura: la base local no se modifica) de la base configurada en
#  backend/.env y lo guarda como database/respaldo/wifimap_local_completo.dump.
#  Incluye las 5 capas, vistas, red_vial, usuarios y reportes. NO se sube a Git (*.dump).
#
#  Después, con DB_INIT_DUMP=wifimap_local_completo.dump en .env:
#    - volumen de la base vacío (primer arranque):  docker compose up -d --build
#    - volumen ya creado:                            bash docker/restaurar_bd_docker.sh database/respaldo/wifimap_local_completo.dump
#
#  Uso:  bash docker/migrar_bd_local.sh
# =============================================================
set -euo pipefail
# Conexión LOCAL: la de backend/.env (DB_HOST, DB_PORT, DB_USER, DB_PASSWORD)
source "$(dirname "${BASH_SOURCE[0]}")/../database/scripts/comun.sh"
requiere pg_dump pg_restore psql

destino="$RAIZ/database/respaldo/wifimap_local_completo.dump"
if [[ -f "$destino" ]]; then
  anterior="${destino%.dump}_$(date +%Y%m%d_%H%M%S).dump"
  mv "$destino" "$anterior"
  aviso "El respaldo anterior se conservó como $(basename "$anterior")"
fi

info "Base local: $PGDATABASE en $PGHOST:$PGPORT (usuario $PGUSER) — solo lectura"
psql -XAt -F ' | ' -c "
  SELECT 'PostGIS ' || postgis_lib_version() || ', pgRouting ' || coalesce((SELECT extversion FROM pg_extension WHERE extname = 'pgrouting'), '-')
  UNION ALL SELECT 'LimiteMunicipal4326: '    || count(*) FROM public.\"LimiteMunicipal4326\"
  UNION ALL SELECT 'ComunasBucaramanga4326: ' || count(*) FROM public.\"ComunasBucaramanga4326\"
  UNION ALL SELECT 'BarriosBucaramanga4326: ' || count(*) FROM public.\"BarriosBucaramanga4326\"
  UNION ALL SELECT 'ViasBucaramanga4326: '    || count(*) FROM public.\"ViasBucaramanga4326\"
  UNION ALL SELECT 'ZonasWifi4326: '          || count(*) FROM public.\"ZonasWifi4326\"
  UNION ALL SELECT 'red_vial: '               || count(*) FROM public.red_vial
  UNION ALL SELECT 'usuarios: '               || count(*) FROM public.usuario
  UNION ALL SELECT 'eventos (reporte): '      || count(*) FROM public.reporte;" | sed 's/^/     /'

pg_dump -Fc --no-owner --no-privileges -f "$destino"
ok "Respaldo creado: database/respaldo/$(basename "$destino") ($(du -h "$destino" | cut -f1))"
info "Tablas con datos en el respaldo: $(pg_restore -l "$destino" | grep -c 'TABLE DATA')"
info "Siguiente: DB_INIT_DUMP=wifimap_local_completo.dump en .env y  docker compose up -d --build"
