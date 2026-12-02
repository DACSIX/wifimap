# =============================================================
#  WiFiMap Bucaramanga — Carga de capas shapefile -> PostGIS (PowerShell)
#  Equivalente a cargar_capas.sh: transforma EPSG:9377 -> EPSG:4326 y
#  NO reemplaza tablas existentes salvo con -Forzar.
#
#  Uso:
#    powershell -ExecutionPolicy Bypass -File database\scripts\cargar_capas.ps1 [-Esquema public] [-Herramienta ogr2ogr|shp2pgsql] [-SridOrigen 9377|4326] [-Solo ZonasWifi] [-Forzar]
#  Prueba sin tocar las tablas del proyecto:
#    ... cargar_capas.ps1 -Esquema carga_prueba
# =============================================================
param(
  [ValidatePattern('^[a-z_][a-z0-9_]*$')][string]$Esquema = 'public',
  [ValidateSet('ogr2ogr', 'shp2pgsql')][string]$Herramienta = 'ogr2ogr',
  [ValidateSet('9377', '4326')][string]$SridOrigen = '9377',
  [string]$Solo = '',
  [switch]$Forzar
)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'comun.ps1')
Assert-Tool @('psql', $Herramienta)

# Capa (prefijo del shapefile), columna clave usada por QGIS, tipo de geometría destino
$capas = @(
  @{ Capa = 'LimiteMunicipal';    Clave = 'id';   Tipo = 'PROMOTE_TO_MULTI' },
  @{ Capa = 'ComunasBucaramanga'; Clave = 'id';   Tipo = 'PROMOTE_TO_MULTI' },
  @{ Capa = 'BarriosBucaramanga'; Clave = 'id';   Tipo = 'PROMOTE_TO_MULTI' },
  @{ Capa = 'ViasBucaramanga';    Clave = 'id';   Tipo = 'PROMOTE_TO_MULTI' },
  @{ Capa = 'ZonasWifi';          Clave = 'id_0'; Tipo = 'POINT' }
)

Write-Info "Base de datos: $env:PGDATABASE en ${env:PGHOST}:$env:PGPORT · esquema `"$Esquema`" · $Herramienta · EPSG:$SridOrigen -> EPSG:4326"
Invoke-Sql "CREATE EXTENSION IF NOT EXISTS postgis; CREATE SCHEMA IF NOT EXISTS `"$Esquema`";" | Out-Null

$cargadas = 0
foreach ($c in $capas) {
  if ($Solo -and $Solo -ne $c.Capa) { continue }
  $srid = $SridOrigen
  $shp = Join-Path $Raiz "Qgis\$($c.Capa)$srid.shp"
  $tabla = "$($c.Capa)4326"
  $tmp = "_carga_$($c.Capa.ToLower())"
  if (-not (Test-Path $shp) -and $srid -ne '4326' -and (Test-Path (Join-Path $Raiz "Qgis\$($c.Capa)4326.shp"))) {
    Write-Aviso "No hay versión EPSG:$srid de $($c.Capa): se usa $($c.Capa)4326.shp sin transformar"
    $srid = '4326'; $shp = Join-Path $Raiz "Qgis\$($c.Capa)4326.shp"
  }
  if (-not (Test-Path $shp)) { Write-Aviso "No existe ${shp}: se omite"; continue }

  $existe = Invoke-Sql -Tuplas "SELECT to_regclass('`"$Esquema`".`"$tabla`"') IS NOT NULL;"
  if ($existe -eq 't' -and -not $Forzar) { Write-Aviso "`"$Esquema`".`"$tabla`" ya existe: se conserva (use -Forzar para reemplazarla)"; continue }

  Write-Info "Cargando $(Split-Path $shp -Leaf) (EPSG:$srid) -> `"$Esquema`".`"$tabla`""
  $sqlTmp = Join-Path ([System.IO.Path]::GetTempPath()) "$tmp-$PID.sql"
  if ($Herramienta -eq 'ogr2ogr') {
    & ogr2ogr -f PGDump $sqlTmp $shp -nln $tmp -s_srs "EPSG:$srid" -t_srs EPSG:4326 -nlt $c.Tipo `
      -lco "SCHEMA=$Esquema" -lco GEOMETRY_NAME=geom -lco "FID=$($c.Clave)" -lco SPATIAL_INDEX=NONE `
      -lco DROP_TABLE=IF_EXISTS -lco CREATE_SCHEMA=OFF -lco PRECISION=NO
    if ($LASTEXITCODE -ne 0) { throw "ogr2ogr falló con $shp" }
  } else {
    $sridArg = if ($srid -ne '4326') { "${srid}:4326" } else { $srid }
    Invoke-Sql "DROP TABLE IF EXISTS `"$Esquema`".`"$tmp`";" | Out-Null
    # shp2pgsql escribe el SQL a un archivo (cmd conserva los bytes UTF-8 sin reinterpretarlos)
    cmd /c "shp2pgsql -s $sridArg -W UTF-8 -g geom -D -c `"$shp`" $Esquema.$tmp > `"$sqlTmp`""
    if ($LASTEXITCODE -ne 0) { throw "shp2pgsql falló con $shp" }
  }
  Invoke-SqlFile $sqlTmp | Out-Null
  Remove-Item $sqlTmp -ErrorAction SilentlyContinue
  if ($Herramienta -eq 'shp2pgsql') { Invoke-Sql "ALTER TABLE `"$Esquema`".`"$tmp`" RENAME COLUMN gid TO `"$($c.Clave)`";" | Out-Null }

  Invoke-Sql @"
BEGIN;
DROP TABLE IF EXISTS "$Esquema"."$tabla" CASCADE;
ALTER TABLE "$Esquema"."$tmp" RENAME TO "$tabla";
DO `$`$
DECLARE pk text;
BEGIN
  SELECT conname INTO pk FROM pg_constraint WHERE conrelid = '"$Esquema"."$tabla"'::regclass AND contype = 'p';
  IF pk IS NOT NULL THEN
    EXECUTE format('ALTER TABLE %I.%I RENAME CONSTRAINT %I TO %I', '$Esquema', '$tabla', pk, '${tabla}_pkey');
  END IF;
END `$`$;
CREATE INDEX "sidx_${tabla}_geom" ON "$Esquema"."$tabla" USING gist (geom);
ANALYZE "$Esquema"."$tabla";
COMMIT;
"@ | Out-Null
  $resumen = Invoke-Sql -Tuplas "SELECT count(*) || ' registros, ' || GeometryType(geom) || ', SRID ' || ST_SRID(geom) FROM `"$Esquema`".`"$tabla`" GROUP BY GeometryType(geom), ST_SRID(geom) LIMIT 1;"
  Write-Ok "${tabla}: $resumen"
  $cargadas++
}

Write-Info "Capas cargadas: $cargadas"
if ($Esquema -eq 'public' -and $cargadas -gt 0) { Write-Aviso 'Si reemplazó tablas, vuelva a ejecutar crear_esquema.ps1 y recargue las capas en GeoServer.' }
