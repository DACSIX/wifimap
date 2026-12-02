# =============================================================
#  WiFiMap Bucaramanga — Crea las tablas y vistas de la aplicación (PowerShell)
#  Equivalente a crear_esquema.sh. Idempotente.
#
#  Uso:  powershell -ExecutionPolicy Bypass -File database\scripts\crear_esquema.ps1 [-SinValidar]
# =============================================================
param([switch]$SinValidar)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'comun.ps1')
Assert-Tool @('psql')

Write-Info "Base de datos: $env:PGDATABASE en ${env:PGHOST}:$env:PGPORT (usuario $env:PGUSER)"
$archivos = Get-ChildItem (Join-Path $Raiz 'database\schema') -Filter '*.sql' | Where-Object Name -match '^\d\d_' | Sort-Object Name
if (-not $archivos) { throw 'No se encontraron scripts en database\schema' }
$archivos | ForEach-Object {
  Write-Info "Ejecutando $($_.Name)"
  Invoke-SqlFile $_.FullName
}
Write-Ok 'Esquema de la aplicación creado/actualizado'

Invoke-Sql -Tuplas @'
SELECT 'usuario: ' || count(*) FROM public.usuario
UNION ALL SELECT 'reporte: ' || count(*) FROM public.reporte
UNION ALL SELECT 'v_zonas_wifi: ' || count(*) FROM public.v_zonas_wifi
UNION ALL SELECT 'v_wifi_por_comuna: ' || count(*) FROM public.v_wifi_por_comuna
UNION ALL SELECT 'v_barrios_acceso_wifi: ' || count(*) FROM public.v_barrios_acceso_wifi;
'@

if (-not $SinValidar) {
  Write-Info 'Validación de capas (database/queries/validacion_capas.sql)'
  & psql -X -P pager=off -f (Join-Path $Raiz 'database\queries\validacion_capas.sql')
}
