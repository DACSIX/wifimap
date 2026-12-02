#!/usr/bin/env bash
# =============================================================
#  WiFiMap Bucaramanga — Seguridad por roles en GeoServer (API REST)
#
#  1. Crea el rol ROLE_WIFIMAP_LECTOR.
#  2. Crea (o actualiza) la cuenta de servicio del backend (GEOSERVER_USER)
#     y le asigna ese rol. Es la única cuenta con la que la API lee las capas.
#  3. Reglas de datos del workspace:
#        wifimap.*.r = ROLE_WIFIMAP_LECTOR, ADMIN  (lectura solo con cuenta)
#        wifimap.*.w = ADMIN                       (escritura solo administrador)
#  4. Reglas de servicio: WFS-T (Transaction y LockFeature) solo ADMIN.
#  5. Comprueba que un anónimo ya no ve las capas y la cuenta de servicio sí.
#
#  Credenciales (nunca se escriben en este archivo ni se muestran):
#    - Administrador: GEOSERVER_ADMIN_USER / GEOSERVER_ADMIN_PASSWORD
#      (entorno o backend/.env); si falta la contraseña, se pide por teclado.
#    - Cuenta de servicio: GEOSERVER_USER / GEOSERVER_PASSWORD
#      (entorno o backend/.env); si falta la contraseña, se pide por teclado
#      y al final se ofrece guardarla en backend/.env (que no se sube a Git).
#
#  Uso:  bash geoserver/configurar_seguridad.sh            aplica la seguridad
#        bash geoserver/configurar_seguridad.sh --revertir  vuelve a dejar las capas públicas
# =============================================================
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/../database/scripts/comun.sh"
command -v curl >/dev/null || { echo "ERROR: se requiere curl" >&2; exit 1; }

GS_URL="$(leer_env GEOSERVER_URL http://localhost:8082/geoserver)"
WS="$(leer_env GEOSERVER_WORKSPACE wifimap)"
ROL="ROLE_WIFIMAP_LECTOR"
ADMIN_ROL="ADMIN"
CAPA_PRUEBA="$WS:$(leer_env LAYER_LIMITE LimiteMunicipal4326)"

GS_USER="${GEOSERVER_ADMIN_USER:-$(leer_env GEOSERVER_ADMIN_USER admin)}"
GS_PASS="${GEOSERVER_ADMIN_PASSWORD:-$(leer_env GEOSERVER_ADMIN_PASSWORD)}"
if [[ -z "$GS_PASS" ]]; then read -r -s -p "Contraseña del ADMINISTRADOR de GeoServer ('$GS_USER'): " GS_PASS; echo; fi

# Petición autenticada como administrador; imprime solo el código HTTP
gs() { curl -sS -o /dev/null -w '%{http_code}' -u "$GS_USER:$GS_PASS" "$@"; }
# Igual, enviando JSON por la entrada estándar (así la contraseña no aparece en la lista de procesos)
gs_json() { local metodo="$1" url="$2"; curl -sS -o /dev/null -w '%{http_code}' -u "$GS_USER:$GS_PASS" -X "$metodo" -H 'Content-Type: application/json' --data-binary @- "$url"; }
json_txt() { printf '%s' "$1" | sed -e 's/\\/\\\\/g' -e 's/"/\\"/g'; }

info "GeoServer: $GS_URL · workspace $WS · administrador $GS_USER"
codigo="$(gs "$GS_URL/rest/workspaces/$WS.json")"
[[ "$codigo" == "200" ]] || { echo "ERROR: no se pudo acceder a la API REST (HTTP $codigo). Revise usuario/contraseña de administrador." >&2; exit 1; }

# Crea la regla (POST) o la actualiza si ya existe (PUT)
regla() {
  local tipo="$1" clave="$2" valor="$3" cuerpo c
  cuerpo="{\"$clave\":\"$valor\"}"
  c="$(printf '%s' "$cuerpo" | gs_json POST "$GS_URL/rest/security/acl/$tipo")"
  [[ "$c" == "409" ]] && c="$(printf '%s' "$cuerpo" | gs_json PUT "$GS_URL/rest/security/acl/$tipo")"
  if [[ "$c" =~ ^20[01]$ ]]; then ok "Regla $tipo: $clave = $valor"; else aviso "Regla $tipo $clave: HTTP $c"; return 1; fi
}

if [[ "${1:-}" == "--revertir" ]]; then
  for r in "layers/$WS.*.r" "layers/$WS.*.w" "services/wfs.Transaction" "services/wfs.LockFeature"; do
    c="$(gs -X DELETE "$GS_URL/rest/security/acl/$r")"
    if [[ "$c" == "200" ]]; then ok "Regla eliminada: $r"; else aviso "Regla $r: HTTP $c (quizá no existía)"; fi
  done
  info "Las capas de $WS vuelven a ser públicas (la cuenta de servicio y el rol se conservan)."
  exit 0
fi

# ---------- Cuenta de servicio ----------
SVC_USER="${GEOSERVER_USER:-$(leer_env GEOSERVER_USER)}"
SVC_PASS="${GEOSERVER_PASSWORD:-$(leer_env GEOSERVER_PASSWORD)}"
PASS_TECLEADA=false
if [[ -z "$SVC_USER" ]]; then
  read -r -p "Nombre de la cuenta de servicio para la API [wifimap_api]: " SVC_USER
  SVC_USER="${SVC_USER:-wifimap_api}"
fi
[[ "$SVC_USER" =~ ^[A-Za-z0-9_.-]+$ ]] || { echo "ERROR: nombre de cuenta no válido: $SVC_USER" >&2; exit 1; }
[[ "$SVC_USER" != "$GS_USER" ]] || { echo "ERROR: la cuenta de servicio debe ser distinta del administrador" >&2; exit 1; }
if [[ -z "$SVC_PASS" ]]; then
  read -r -s -p "Contraseña NUEVA para la cuenta de servicio '$SVC_USER' (mín. 12 caracteres): " SVC_PASS; echo
  read -r -s -p "Repita la contraseña: " p2; echo
  [[ "$SVC_PASS" == "$p2" ]] || { echo "ERROR: las contraseñas no coinciden" >&2; exit 1; }
  PASS_TECLEADA=true
fi
(( ${#SVC_PASS} >= 12 )) || { echo "ERROR: la contraseña de la cuenta de servicio debe tener al menos 12 caracteres" >&2; exit 1; }

# 1. Rol
c="$(gs -X POST "$GS_URL/rest/security/roles/role/$ROL")"
case "$c" in 200|201) ok "Rol $ROL creado" ;; 409|500) ok "Rol $ROL (ya existía)" ;; *) aviso "Rol $ROL: HTTP $c" ;; esac

# 2. Usuario (crear o actualizar contraseña) en el servicio de usuarios por defecto
cuerpo="{\"user\":{\"userName\":\"$SVC_USER\",\"password\":\"$(json_txt "$SVC_PASS")\",\"enabled\":true}}"
if [[ "$(gs "$GS_URL/rest/security/usergroup/user/$SVC_USER.json")" == "200" ]]; then
  c="$(printf '%s' "$cuerpo" | gs_json POST "$GS_URL/rest/security/usergroup/user/$SVC_USER")"; accion="actualizada"
else
  c="$(printf '%s' "$cuerpo" | gs_json POST "$GS_URL/rest/security/usergroup/users")"; accion="creada"
fi
[[ "$c" =~ ^20[01]$ ]] || { echo "ERROR: no se pudo guardar la cuenta $SVC_USER (HTTP $c)" >&2; exit 1; }
ok "Cuenta de servicio $SVC_USER $accion"

# 3. Rol -> usuario
c="$(gs -X POST "$GS_URL/rest/security/roles/role/$ROL/user/$SVC_USER")"
[[ "$c" =~ ^20[01]$ ]] && ok "Rol $ROL asignado a $SVC_USER" || aviso "Asignar rol: HTTP $c"

# 4. Reglas de datos y de servicio
regla layers "$WS.*.r" "$ROL,$ADMIN_ROL" || true
regla layers "$WS.*.w" "$ADMIN_ROL" || true
regla services "wfs.Transaction" "$ADMIN_ROL" || true
regla services "wfs.LockFeature" "$ADMIN_ROL" || true

# 5. Verificación: anónimo frente a cuenta de servicio
info "Verificando acceso a $CAPA_PRUEBA…"
url_wfs="$GS_URL/$WS/ows?service=WFS&version=2.0.0&request=GetFeature&typeNames=$CAPA_PRUEBA&count=1&outputFormat=application/json"
anon="$(curl -sS "$url_wfs" | head -c 400 || true)"
svc="$(curl -sS -u "$SVC_USER:$SVC_PASS" "$url_wfs" | head -c 400 || true)"
if [[ "$anon" == *'"FeatureCollection"'* ]]; then aviso "Un anónimo todavía puede leer $CAPA_PRUEBA (revise las reglas en Seguridad → Datos)"; else ok "Anónimo: sin acceso a $CAPA_PRUEBA"; fi
if [[ "$svc" == *'"FeatureCollection"'* ]]; then ok "Cuenta $SVC_USER: lectura correcta"; else aviso "La cuenta $SVC_USER no pudo leer $CAPA_PRUEBA"; fi

# 6. backend/.env
if [[ "$(leer_env GEOSERVER_USER)" != "$SVC_USER" || "$PASS_TECLEADA" == true ]]; then
  echo
  aviso "La API necesita GEOSERVER_USER y GEOSERVER_PASSWORD en backend/.env para mostrar las capas."
  read -r -p "¿Guardarlas ahora en backend/.env? (s/N): " resp
  if [[ "$resp" =~ ^[sS]$ ]]; then
    tmp="$(mktemp)"
    grep -vE '^[[:space:]]*GEOSERVER_(USER|PASSWORD)[[:space:]]*=' "$ENV_FILE" > "$tmp" || true
    { printf 'GEOSERVER_USER=%s\n' "$SVC_USER"; printf 'GEOSERVER_PASSWORD=%s\n' "$SVC_PASS"; } >> "$tmp"
    cat "$tmp" > "$ENV_FILE"; rm -f "$tmp"
    ok "backend/.env actualizado (no se sube a Git). Reinicie la API."
  else
    info "Agréguelas a mano en backend/.env y reinicie la API."
  fi
fi
info "Listo. Para volver a dejar las capas públicas: bash geoserver/configurar_seguridad.sh --revertir"
