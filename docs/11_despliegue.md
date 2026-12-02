# Etapa 8 — Pruebas y despliegue en un servidor

Guía para publicar WiFiMap Bucaramanga en un servidor Linux (Ubuntu Server 24.04 LTS). Sirve para Oracle
Cloud (*Always Free*), que es la opción sugerida en el documento del proyecto, o para cualquier VPS. Todo se
configura con variables de entorno en `backend/.env`; el código no cambia entre local y servidor.

```
Internet ──HTTPS──► Nginx :443 ──► API Node.js :3000 ──► PostgreSQL + PostGIS + pgRouting :5432 (local)
                                        └──────────────► GeoServer 127.0.0.1:8080 (no expuesto)
```

Solo se abren los puertos 22 (SSH), 80 y 443. PostgreSQL y GeoServer escuchan únicamente en el propio
servidor.

---

## 1. Pruebas antes de desplegar

```powershell
cd backend
npm test
```

| Suite | Qué comprueba |
|---|---|
| `test/unidad.test.js` (5 pruebas, sin BD) | Limitador de peticiones; proxy OGC: solo operaciones de lectura, lista blanca de capas, bloqueo de `SLD`/`SLD_BODY` |
| `test/api.test.js` (33 pruebas, con la BD real) | Salud y cabeceras de seguridad (CSP); capa WiFi (≥ 50 zonas), búsqueda y fichas; registro, login, bcrypt y perfil; buffer (área ≈ π·r²), proximidad ordenada, área dibujada, indicadores; rutas a pie y en carro, la más cercana, validaciones; tabla REPORTE: cada evento con su geometría, invitados, permisos 401/403, filtros, paginación, resumen, GeoJSON, CSV, gestión de usuarios y cuenta desactivada; proxy OGC (GetMap, GetFeature, escritura rechazada); bloqueo tras 10 inicios de sesión fallidos |

Las pruebas de integración levantan su propia instancia de la API en un puerto libre. Crean dos cuentas
temporales con contraseñas aleatorias y, al terminar, **borran** esas cuentas y sus eventos. No usan las cuentas
de prueba ni credenciales escritas en el código. Sin base de datos se omiten.

Resultado local (2026-12-02): **38 de 38 correctas** en ≈ 4,7 s. Además se revisó el visor completo en el
navegador con la CSP activa: capas WMS/WFS, GetFeatureInfo, base satelital, buffer, área dibujada, rutas,
reportes, capa de eventos e inicio de sesión, sin errores en la consola.

---

## 2. Endurecimiento incluido para producción

| Medida | Dónde |
|---|---|
| `NODE_ENV=production` exige `JWT_SECRET` de 32+ caracteres (si no, la API no arranca) | `src/config/env.js` |
| Content-Security-Policy: solo scripts propios y de cdnjs, teselas OSM/Esri, `object-src 'none'`, `frame-ancestors 'none'`; HSTS y `upgrade-insecure-requests` en producción | `src/app.js` |
| Inicio de sesión: 10 intentos fallidos por IP cada 15 min → 429; registro: 20 por IP por hora | `src/controllers/auth.controller.js`, `src/utils/limitador.js` |
| `TRUST_PROXY=1` detrás de Nginx (los límites usan la IP real) | `.env` |
| Cuentas de prueba desactivadas con `NODE_ENV=production` | `src/services/usuarios.service.js` |
| Cierre ordenado (SIGTERM): termina las peticiones y cierra el pool de PostgreSQL | `src/server.js` |
| GeoServer privado: capas solo para la cuenta de servicio; WFS-T y REST solo administrador | [10_seguridad_geoserver.md](10_seguridad_geoserver.md) |
| Turf.js 7.2: la versión 6.5 usaba `new Function` y la CSP la bloqueaba | `frontend/index.html` |

---

## 3. Preparar en el equipo local

1. **Respaldo de la base de datos sin usuarios ni eventos locales.** El repositorio ya trae uno:
   `database/respaldo/wifimap_sin_usuarios.dump` (≈ 5 MB). Incluye las 5 capas, las vistas y el grafo de
   rutas `red_vial`; las tablas `usuario` y `reporte` van vacías. Si cambió los datos, genere uno nuevo y
   reemplácelo antes de subir:

   ```bash
   bash database/scripts/respaldar_bd.sh --sin-usuarios
   cp data/export/wifiBucaramanga_*_sin_usuarios.dump database/respaldo/wifimap_sin_usuarios.dump   # el más reciente
   ```

2. Copie el proyecto al servidor (`git clone` del repositorio, o `scp`/WinSCP). **No copie**
   `backend/.env` ni `node_modules`.

   El repositorio **no** incluye los shapefiles pesados de `Qgis/` (vías, ≈ 191 MB, y los originales en
   EPSG:9377): GitHub rechaza archivos de más de 100 MB y el servidor no los necesita, porque las capas
   llegan con el respaldo. Solo se versionan las capas 4326 livianas (límite, comunas, barrios y zonas WiFi)
   y el proyecto `WifiMapQgis.qgz`.

---

## 4. Instalar en el servidor

Los comandos son de Ubuntu 24.04. `TU_DOMINIO` es el dominio o subdominio que apunte a la IP pública del
servidor.

### 4.1 Paquetes

```bash
sudo apt update && sudo apt upgrade -y
sudo apt install -y postgresql postgresql-16-postgis-3 postgresql-16-pgrouting \
                    nginx certbot python3-certbot-nginx openjdk-17-jre-headless unzip git curl
# Node.js 22 LTS
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt install -y nodejs
```

### 4.2 PostgreSQL

Elija las contraseñas de los dos roles (no las escriba en ningún archivo del repositorio):

```bash
sudo -u postgres psql <<'SQL'
CREATE ROLE wifimap_app LOGIN PASSWORD 'CONTRASEÑA_APP';           -- dueño de la BD (la API)
CREATE DATABASE "wifiBucaramanga" OWNER wifimap_app ENCODING 'UTF8' TEMPLATE template0;
\c "wifiBucaramanga"
CREATE EXTENSION postgis;
CREATE EXTENSION pgrouting;
GRANT ALL ON public.spatial_ref_sys TO wifimap_app;                -- SRID 9377 del respaldo
SQL
```

### 4.3 Proyecto y `.env`

```bash
sudo useradd --system --create-home --home-dir /opt/wifimap wifimap
sudo git clone <URL_DEL_REPOSITORIO> /opt/wifimap   # o copie la carpeta
sudo chown -R wifimap:wifimap /opt/wifimap
cd /opt/wifimap/backend
sudo -u wifimap cp .env.example .env && sudo chmod 600 .env
sudo -u wifimap nano .env
```

Valores de producción (el resto como en local):

| Variable | Valor |
|---|---|
| `NODE_ENV` | `production` |
| `PUBLIC_URL` | `https://TU_DOMINIO` |
| `TRUST_PROXY` | `1` |
| `DB_HOST` / `DB_PORT` / `DB_USER` / `DB_PASSWORD` | `localhost` / `5432` / `wifimap_app` / la contraseña elegida |
| `JWT_SECRET` | Nuevo, generado con `node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"` |
| `USUARIOS_DEMO` | `false` |
| `GEOSERVER_URL` | `http://127.0.0.1:8080/geoserver` (y `GEOSERVER_WMS_URL`/`_WFS_URL` con la misma base) |
| `GEOSERVER_USER` / `GEOSERVER_PASSWORD` | Los crea `configurar_seguridad.sh` (paso 4.6) |
| `GEOSERVER_DB_USER` / `GEOSERVER_DB_PASSWORD` | Rol de solo lectura del paso 4.6 |

### 4.4 Base de datos y API

```bash
cd /opt/wifimap
sudo -u wifimap bash database/scripts/restaurar_bd.sh database/respaldo/wifimap_sin_usuarios.dump
cd backend
sudo -u wifimap npm ci --omit=dev
sudo -u wifimap node scripts/crear_admin.js          # administrador real (contraseña oculta)
sudo cp ../deploy/wifimap-api.service /etc/systemd/system/
sudo systemctl daemon-reload && sudo systemctl enable --now wifimap-api
curl -s http://127.0.0.1:3000/api/health | head -c 300
```

`restaurar_bd.sh` muestra al final la versión de PostGIS y pgRouting, 56 zonas WiFi, 23 726 tramos y 0
usuarios.

### 4.5 GeoServer

1. Descargue de geoserver.org la distribución *Platform Independent Binary*, de la **misma versión** que usan
   en local (en GeoServer: *Acerca de*). Descomprímala en `/opt/geoserver`.
2. Hágalo escuchar solo en el propio servidor y créele un usuario y un servicio:

   ```bash
   sudo sed -i '/^#\?\s*jetty\.http\.host=/d' /opt/geoserver/start.ini
   echo 'jetty.http.host=127.0.0.1' | sudo tee -a /opt/geoserver/start.ini
   grep -E '^jetty\.http\.(host|port)=' /opt/geoserver/start.ini     # host 127.0.0.1, puerto 8080
   sudo useradd --system --home-dir /opt/geoserver geoserver
   sudo chown -R geoserver:geoserver /opt/geoserver
   sudo cp /opt/wifimap/deploy/geoserver.service /etc/systemd/system/
   sudo systemctl daemon-reload && sudo systemctl enable --now geoserver
   ```

3. **Cambie la contraseña del usuario `admin` de GeoServer** antes de exponer nada. Use un túnel SSH para abrir
   la interfaz: `ssh -L 8080:127.0.0.1:8080 usuario@IP` y luego `http://localhost:8080/geoserver`.

### 4.6 Publicar capas, estilos y seguridad

Primero cree un rol de **solo lectura** para el almacén de GeoServer:

```bash
sudo -u postgres psql -d wifiBucaramanga <<'SQL'
CREATE ROLE wifimap_geoserver LOGIN PASSWORD 'CONTRASEÑA_GEOSERVER_BD';
GRANT CONNECT ON DATABASE "wifiBucaramanga" TO wifimap_geoserver;
GRANT USAGE ON SCHEMA public TO wifimap_geoserver;
GRANT SELECT ON ALL TABLES IN SCHEMA public TO wifimap_geoserver;
SQL
```

Agregue `GEOSERVER_DB_USER=wifimap_geoserver` y su contraseña a `.env`. Después ejecute, en este orden:

```bash
cd /opt/wifimap
sudo -u wifimap bash geoserver/publicar_capas.sh        # workspace, almacén PostGIS y 5 capas
sudo -u wifimap bash geoserver/publicar_estilos.sh      # 5 SLD
sudo -u wifimap bash geoserver/configurar_seguridad.sh  # rol lector, cuenta de servicio, reglas
sudo systemctl restart wifimap-api
```

Cada script pide la contraseña de administrador de GeoServer y no la guarda.

### 4.7 Nginx, HTTPS y cortafuegos

```bash
sudo cp /opt/wifimap/deploy/nginx-wifimap.conf /etc/nginx/sites-available/wifimap
sudo sed -i 's/TU_DOMINIO/midominio.com/' /etc/nginx/sites-available/wifimap
sudo ln -s /etc/nginx/sites-available/wifimap /etc/nginx/sites-enabled/
sudo rm -f /etc/nginx/sites-enabled/default
sudo nginx -t && sudo systemctl reload nginx
sudo certbot --nginx -d midominio.com
```

En **Oracle Cloud** hay que abrir los puertos 80 y 443 en dos lugares:

- En la *Security List* de la VCN (reglas de ingreso TCP 80 y 443 desde `0.0.0.0/0`).
- En el iptables de la imagen de Ubuntu:

  ```bash
  sudo iptables -I INPUT 6 -m state --state NEW -p tcp --dport 80 -j ACCEPT
  sudo iptables -I INPUT 6 -m state --state NEW -p tcp --dport 443 -j ACCEPT
  sudo netfilter-persistent save
  ```

En otro VPS: `sudo ufw allow OpenSSH && sudo ufw allow 'Nginx Full' && sudo ufw enable`.

---

## 5. Verificación en el servidor

| Comprobación | Esperado |
|---|---|
| `https://TU_DOMINIO/api/health` | `entorno: production`, PostGIS conectado, GeoServer WMS/WFS con 5/5 capas y estilos `wifimap_*` |
| `http://IP:8080/geoserver` desde fuera | Sin respuesta (GeoServer no está expuesto) |
| `http://IP:5432` desde fuera | Sin respuesta |
| Visor | Capas WMS y WFS, búsqueda, análisis, rutas y reportes funcionan; candado HTTPS |
| Inicio de sesión con el administrador creado | Panel de reportes con Resumen, Eventos y Usuarios |
| `curl -sI https://TU_DOMINIO` | Cabeceras `content-security-policy` y `strict-transport-security` |

## 6. Operación

- **Registro**: `journalctl -u wifimap-api -f`.
- **Actualizar**: `cd /opt/wifimap && sudo -u wifimap git pull && cd backend && sudo -u wifimap npm ci --omit=dev && sudo systemctl restart wifimap-api`.
- **Respaldo diario** (cron del usuario `wifimap`, `crontab -e`):

  ```
  30 2 * * * cd /opt/wifimap && bash database/scripts/respaldar_bd.sh >> /opt/wifimap/respaldos.log 2>&1
  ```

  Conviene copiar los `.dump` fuera del servidor y borrar los antiguos.
- **Recalcular el grafo de rutas** si cambia la capa de vías: `bash database/scripts/crear_esquema.sh --sin-validar`.

## 7. Scripts y plantillas

| Archivo | Uso |
|---|---|
| `database/scripts/respaldar_bd.sh` | `pg_dump` completo o `--sin-usuarios` |
| `database/scripts/restaurar_bd.sh` | Crea la BD y las extensiones si faltan, restaura; `--reemplazar` para sobrescribir |
| `geoserver/publicar_capas.sh` | Workspace, almacén PostGIS y las 5 capas en un GeoServer nuevo |
| `geoserver/publicar_estilos.sh` | Estilos SLD |
| `geoserver/configurar_seguridad.sh` | Rol lector, cuenta de servicio y reglas de acceso |
| `deploy/wifimap-api.service` | Servicio systemd de la API |
| `deploy/geoserver.service` | Servicio systemd de GeoServer en 127.0.0.1:8080 |
| `deploy/nginx-wifimap.conf` | Proxy inverso con HTTPS |

Probado en local:

- `respaldar_bd.sh --sin-usuarios`.
- `restaurar_bd.sh` en una base temporal, incluido `--reemplazar` y el rechazo a sobrescribir sin esa
  opción. Se calculó una ruta pgRouting en la base restaurada y luego se eliminó la base temporal.
- El JSON del almacén de `publicar_capas.sh`, validado con contraseñas que contienen `\`, `"` y `,`.

`publicar_capas.sh` y las plantillas de systemd y Nginx se ejecutan por primera vez en el servidor.
