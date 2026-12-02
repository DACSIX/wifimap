#!/usr/bin/env bash
# =============================================================
#  WiFiMap Bucaramanga — Crea las tablas y vistas de la aplicación
#  Ejecuta en orden database/schema/*.sql y luego la validación.
#  Todos los scripts son idempotentes: puede repetirse sin perder datos.
#
#  Uso:  bash database/scripts/crear_esquema.sh [--sin-validar]
# =============================================================
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/comun.sh"
requiere psql

info "Base de datos: $PGDATABASE en $PGHOST:$PGPORT (usuario $PGUSER)"
for archivo in "$RAIZ"/database/schema/[0-9][0-9]_*.sql; do
  info "Ejecutando $(basename "$archivo")"
  ejecutar_sql -f "$archivo"
done
ok "Esquema de la aplicación creado/actualizado"

psql -XAt -F ' | ' -c "
  SELECT 'usuario: ' || count(*) FROM public.usuario
  UNION ALL SELECT 'reporte: ' || count(*) FROM public.reporte
  UNION ALL SELECT 'v_zonas_wifi: ' || count(*) FROM public.v_zonas_wifi
  UNION ALL SELECT 'v_wifi_por_comuna: ' || count(*) FROM public.v_wifi_por_comuna
  UNION ALL SELECT 'v_barrios_acceso_wifi: ' || count(*) FROM public.v_barrios_acceso_wifi;"

if [[ "${1:-}" != "--sin-validar" ]]; then
  info "Validación de capas (database/queries/validacion_capas.sql)"
  psql -X -P pager=off -f "$RAIZ/database/queries/validacion_capas.sql"
fi
