# Funciones comunes de los scripts PowerShell (equivalentes a comun.sh).
# Lee la conexión desde backend/.env: nunca escriba credenciales en los scripts.

$script:Raiz = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$envFile = if ($env:ENV_FILE) { $env:ENV_FILE } else { Join-Path $script:Raiz 'backend\.env' }

function Read-EnvValue([string]$Clave, [string]$Defecto = '') {
  if (Test-Path $envFile) {
    $linea = Get-Content $envFile -Encoding UTF8 | Where-Object { $_ -match "^\s*$Clave\s*=" } | Select-Object -Last 1
    if ($linea) {
      $v = ($linea -split '=', 2)[1].Trim().Trim('"').Trim("'")
      if ($v -and $v -notmatch '<.*>') { return $v }
    }
  }
  return $Defecto
}

if (-not $env:PGHOST)     { $env:PGHOST     = Read-EnvValue 'DB_HOST' 'localhost' }
if (-not $env:PGPORT)     { $env:PGPORT     = Read-EnvValue 'DB_PORT' '5432' }
if (-not $env:PGDATABASE) { $env:PGDATABASE = Read-EnvValue 'DB_NAME' 'wifiBucaramanga' }
if (-not $env:PGUSER)     { $env:PGUSER     = Read-EnvValue 'DB_USER' 'postgres' }
if (-not $env:PGPASSWORD) { $p = Read-EnvValue 'DB_PASSWORD'; if ($p) { $env:PGPASSWORD = $p } }
$env:PGCLIENTENCODING = 'UTF8'
$OutputEncoding = [System.Text.UTF8Encoding]::new($false)

# Herramientas de PostgreSQL: PATH, PG_BIN o instalación típica
if (-not (Get-Command psql -ErrorAction SilentlyContinue)) {
  $bin = if ($env:PG_BIN) { $env:PG_BIN } else { (Get-ChildItem 'C:\Program Files\PostgreSQL\*\bin' -ErrorAction SilentlyContinue | Sort-Object FullName -Descending | Select-Object -First 1).FullName }
  if ($bin) { $env:PATH = "$bin;$env:PATH" }
}

function Assert-Tool([string[]]$Herramientas) {
  foreach ($h in $Herramientas) {
    if (-not (Get-Command $h -ErrorAction SilentlyContinue)) { throw "No se encontró '$h'. Agregue la carpeta bin de PostgreSQL al PATH o defina PG_BIN." }
  }
}

# Ejecuta SQL enviado por la entrada estándar (evita problemas de comillas de PowerShell 5.1)
function Invoke-Sql([string]$Sql, [switch]$Tuplas) {
  $args_ = @('-X', '-q', '-v', 'ON_ERROR_STOP=1')
  if ($Tuplas) { $args_ += @('-A', '-t') }
  $salida = $Sql | & psql @args_
  if ($LASTEXITCODE -ne 0) { throw "psql terminó con error ($LASTEXITCODE)" }
  return $salida
}

function Invoke-SqlFile([string]$Archivo) {
  & psql -X -q -v ON_ERROR_STOP=1 -f $Archivo
  if ($LASTEXITCODE -ne 0) { throw "psql terminó con error en $Archivo" }
}

function Write-Info([string]$m)  { Write-Host "==> $m" -ForegroundColor Cyan }
function Write-Ok([string]$m)    { Write-Host " OK $m" -ForegroundColor Green }
function Write-Aviso([string]$m) { Write-Host " !! $m" -ForegroundColor Yellow }
