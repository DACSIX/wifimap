#!/usr/bin/env bash
# =============================================================
#  WiFiMap Bucaramanga — Verificación del entorno Docker
#
#  Comprueba: servicios, PostgreSQL, PostGIS, las 5 capas (registros, SRID y geometrías
#  válidas), GeoServer (workspace, capas, estilos publicados Y asignados, seguridad),
#  WMS/WFS a través de la API, la API con PostGIS y el frontend con la API.
#  Solo lee: no modifica datos. No muestra credenciales.
#
#  Uso:  bash docker/verificar.sh
# =============================================================
set -uo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/comun_docker.sh"

BD="$(env_docker POSTGRES_DB wifiBucaramanga)"
USUARIO="$(env_docker POSTGRES_USER postgres)"
URL="http://localhost:$(env_docker FRONTEND_PORT 8090)"
WS=wifimap
CAPAS=(LimiteMunicipal4326 ComunasBucaramanga4326 BarriosBucaramanga4326 ViasBucaramanga4326 ZonasWifi4326)
fallos=0
bien() { ok "$*"; }
mal()  { falla "$*"; fallos=$((fallos + 1)); }
sql()  { docker compose exec -T db psql -XAtq -U "$USUARIO" -d "$BD" -c "$1" 2>&1; }
# curl de Git Bash (Windows) necesita la conversión de rutas (/dev/null, /tmp) que comun_docker.sh desactiva
curl() { env -u MSYS_NO_PATHCONV curl "$@"; }
http() { curl -s -o /dev/null -w '%{http_code}' "$@"; }

info "1. Servicios"
for s in db geoserver backend frontend; do
  estado="$(docker inspect -f '{{.State.Status}} {{if .State.Health}}{{.State.Health.Status}}{{end}}' "$(docker compose ps -q "$s" 2>/dev/null)" 2>/dev/null)"
  [[ "$estado" == "running healthy" ]] && bien "$s: $estado" || mal "$s: ${estado:-no existe}"
done

info "2. PostgreSQL acepta conexiones (TCP dentro de la red y desde el equipo en 127.0.0.1)"
docker compose exec -T db pg_isready -h 127.0.0.1 -U "$USUARIO" -d "$BD" >/dev/null && bien "pg_isready en db:5432" || mal "pg_isready"
[[ "$(docker compose exec -T backend node -e "require('net').connect(5432,'db').on('connect',function(){console.log('ok');this.end()}).on('error',()=>console.log('no'))" 2>/dev/null)" == ok ]] \
  && bien "backend -> db:5432 por la red interna" || mal "backend no llega a db:5432"

info "3. PostGIS y pgRouting"
v="$(sql "SELECT 'PostGIS ' || extversion FROM pg_extension WHERE extname='postgis' UNION ALL SELECT 'pgRouting ' || extversion FROM pg_extension WHERE extname='pgrouting'" | paste -sd, -)"
[[ "$v" == *PostGIS*pgRouting* ]] && bien "$v" || mal "extensiones: $v"

info "4. Capas geográficas (registros, SRID, tipo, geometrías válidas)"
for c in "${CAPAS[@]}"; do
  r="$(sql "SELECT count(*) || ' registros, SRID ' || Find_SRID('public','$c','geom') || ', ' || coalesce(string_agg(DISTINCT GeometryType(geom), '/'), '-') || ', inválidas ' || count(*) FILTER (WHERE NOT ST_IsValid(geom)) FROM public.\"$c\"")"
  [[ "$r" =~ ^[1-9][0-9]*\ registros,\ SRID\ 4326 ]] && bien "$c: $r" || mal "$c: $r"
done
r="$(sql "SELECT (SELECT count(*) FROM public.red_vial) || ' tramos red_vial, ' || (SELECT count(*) FROM public.v_zonas_wifi) || ' en v_zonas_wifi, ' || (SELECT count(*) FROM public.usuario) || ' usuarios, ' || (SELECT count(*) FROM public.reporte) || ' eventos'")"
[[ "$r" =~ ^[1-9] ]] && bien "$r" || mal "tablas de la aplicación: $r"

info "5. GeoServer: workspace, capas y estilos (publicados y asignados como estilo por defecto)"
docker compose exec -T geoserver bash -c '
  D=/opt/geoserver_data; WS='"$WS"'
  [[ -f $D/workspaces/$WS/workspace.xml ]] && echo "OK workspace $WS" || echo "XX workspace $WS no existe"
  for l in $D/workspaces/$WS/*/*/layer.xml; do
    capa=$(basename "$(dirname "$l")")
    id=$(sed -n "/<defaultStyle>/,/<\/defaultStyle>/s#.*<id>\(.*\)</id>.*#\1#p" "$l")
    est=$(grep -l "<id>$id</id>" $D/styles/*.xml $D/workspaces/$WS/styles/*.xml 2>/dev/null | head -1)
    nombre=$(sed -n "s#.*<name>\(.*\)</name>.*#\1#p" "$est" 2>/dev/null | head -1)
    sld=$(sed -n "s#.*<filename>\(.*\)</filename>.*#\1#p" "$est" 2>/dev/null | head -1)
    if [[ -n "$nombre" && -f "$(dirname "$est")/$sld" ]]; then echo "OK $capa -> estilo $nombre ($sld publicado)"; else echo "XX $capa sin estilo propio (id $id)"; fi
  done
  grep -q "<entry key=\"host\">db</entry>" $D/workspaces/$WS/*/datastore.xml && echo "OK almacén PostGIS -> db:5432" || echo "XX almacén no apunta a db"
  grep -q "^wifimap.\*.r=ROLE_WIFIMAP_LECTOR" $D/security/layers.properties && echo "OK reglas de seguridad de capas conservadas" || echo "XX reglas de seguridad"
' | while read -r marca resto; do [[ "$marca" == OK ]] && echo "OK $resto" || echo "XX $resto"; done > /tmp/wifimap_gs.txt
while read -r marca resto; do [[ "$marca" == OK ]] && bien "$resto" || mal "$resto"; done < /tmp/wifimap_gs.txt
rm -f /tmp/wifimap_gs.txt

info "6. WMS y WFS (GeoServer a través de la API y de Nginx)"
salud="$(curl -s "$URL/api/health")"
for c in "${CAPAS[@]}"; do
  linea="$(printf '%s' "$salud" | node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{const g=JSON.parse(s).geoserver||{};const c=Object.values(g.capas||{}).find(x=>x.nombre==='$WS:$c')||{};console.log((c.wms&&c.wfs?'OK':'XX')+' WMS='+c.wms+' WFS='+c.wfs+' estilo='+c.estilo)})")"
  [[ "$linea" == OK* ]] && bien "$c: ${linea#OK }" || mal "$c: ${linea#XX }"
done
bbox="-73.20,7.05,-73.05,7.17"
png="$(mktemp)"
tipo="$(curl -s -o "$png" -w '%{http_code} %{content_type}' "$URL/api/ogc/wms?service=WMS&version=1.1.1&request=GetMap&layers=$WS:ComunasBucaramanga4326&styles=&srs=EPSG:4326&bbox=$bbox&width=256&height=256&format=image/png&transparent=true")"
firma="$(head -c 4 "$png" | tail -c 3)"; bytes="$(wc -c < "$png" | tr -d ' ')"; rm -f "$png"
[[ "$tipo" == "200 image/png"* && "$firma" == PNG && "$bytes" -gt 1000 ]] && bien "WMS GetMap comunas: PNG de $bytes bytes" || mal "WMS GetMap: $tipo, $bytes bytes"
n="$(curl -s "$URL/api/ogc/wfs?service=WFS&version=2.0.0&request=GetFeature&typeNames=$WS:ComunasBucaramanga4326&outputFormat=application/json" | node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{try{console.log(JSON.parse(s).features.length)}catch{console.log('error')}})")"
[[ "$n" =~ ^[1-9][0-9]*$ ]] && bien "WFS GetFeature comunas: $n entidades GeoJSON" || mal "WFS GetFeature: $n"
anon="$(curl -s "$URL/geoserver/$WS/wms?service=WMS&version=1.3.0&request=GetCapabilities" | grep -c "<Name>$WS:" || true)"
[[ "$anon" == 0 ]] && bien "Anónimo por /geoserver: no ve las capas de $WS (seguridad activa)" || mal "Anónimo ve $anon capas de $WS"
[[ "$(http "$URL/geoserver/web/")" =~ ^(200|302)$ ]] && bien "Interfaz web de GeoServer en $URL/geoserver/web/" || mal "Interfaz de GeoServer por Nginx"

info "7. API conectada a PostGIS"
linea="$(printf '%s' "$salud" | node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{const h=JSON.parse(s);console.log(h.modo+' '+h.baseDatos.conectada+' '+h.baseDatos.baseDeDatos+' PostGIS '+h.baseDatos.postgis+' usuarios='+h.almacenUsuarios+' entorno='+h.entorno)})")"
[[ "$linea" == "postgis true"* ]] && bien "$linea" || mal "$linea"

info "8. Frontend (Nginx) con la API"
[[ "$(http "$URL/")" == 200 ]] && bien "Visor en $URL/" || mal "Visor $URL/"
[[ "$(http "$URL/imagenes/ImagenRepresentativa.png")" == 200 ]] && bien "Imagen representativa" || mal "Imagen representativa"
n="$(curl -s "$URL/api/wifi" | node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{try{const j=JSON.parse(s);console.log((j.features||[]).length)}catch{console.log('error')}})")"
[[ "$n" =~ ^[1-9][0-9]*$ ]] && bien "GET /api/wifi por Nginx: $n zonas WiFi" || mal "GET /api/wifi: $n"
n="$(curl -s "$URL/api/buscar?q=cabecera" | node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{try{const j=JSON.parse(s);console.log((j.resultados||j.features||[]).length)}catch{console.log('error')}})")"
[[ "$n" =~ ^[0-9]+$ ]] && bien "GET /api/buscar?q=cabecera: $n resultados" || mal "GET /api/buscar: $n"

echo
if (( fallos == 0 )); then ok "Todas las comprobaciones pasaron"; else falla "$fallos comprobación(es) fallaron"; fi
exit $(( fallos > 0 ))
