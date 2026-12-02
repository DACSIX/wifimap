# WiFiMap Bucaramanga con Docker

El sistema completo (PostGIS, GeoServer, API y visor) se ejecuta con Docker Compose desde la carpeta raíz:

```powershell
docker compose up -d --build
```

Se detiene con:

```powershell
docker compose down
```

> ⚠️ **Nunca use `docker compose down -v`.** La opción `-v` borra los volúmenes, es decir, la base de datos y
> toda la configuración de GeoServer.

---

## 1. Los contenedores

```
                     Navegador
                         │  http://localhost:8090
                ┌────────▼─────────┐
                │ frontend (Nginx) │  visor Leaflet + proxy inverso
                └──┬────────────┬──┘
           /api/   │            │  /geoserver/
          ┌────────▼───┐   ┌────▼───────────┐
          │  backend   │──►│   geoserver    │  WMS / WFS
          │ Node+Expr. │   │     3.0.2      │
          └────────┬───┘   └────┬───────────┘
                   │  db:5432   │  db:5432
                ┌──▼────────────▼──┐
                │ db (PostGIS +    │
                │ pgRouting)       │
                └──────────────────┘
      red interna de Docker: wifimap_interna
```

| Servicio | Imagen | Qué hace | Puerto interno | En el equipo |
|---|---|---|---|---|
| `db` | `wifimap/db:18-3.6`, construida desde `postgis/postgis:18-3.6` (oficial) + `postgresql-18-pgrouting` | PostgreSQL 18, PostGIS 3.6 y pgRouting 4.0. Contiene las 5 capas, las vistas, `red_vial`, los usuarios y los reportes | 5432 | `127.0.0.1:5433` |
| `geoserver` | `docker.osgeo.org/geoserver:3.0.2`, imagen oficial del proyecto GeoServer (OSGeo) y la misma versión que la instalación local | Publica el workspace `wifimap` por WMS y WFS, con sus estilos SLD y su seguridad por roles | 8080 | `127.0.0.1:8083` |
| `backend` | `wifimap/api:1.0.0`, construida desde `node:22-alpine` | API REST: consultas, análisis, rutas, usuarios y reportes. Proxy de solo lectura hacia GeoServer (`/api/ogc`) | 3000 | `127.0.0.1:3001` |
| `frontend` | `wifimap/frontend:1.0.0`, construida desde `nginx:1.28-alpine` | Sirve el visor (HTML, CSS, JS, Leaflet) y es el **punto de entrada único**: reenvía `/api` al backend y `/geoserver` a GeoServer | 80 | `0.0.0.0:8090` |

- Los contenedores se comunican por nombre en la red interna: `db:5432` y `geoserver:8080`. Ningún
  contenedor usa `localhost` para hablar con otro.
- Solo el frontend se publica hacia la red. PostgreSQL, GeoServer y la API quedan en `127.0.0.1`, para
  administrarlos desde este mismo equipo (pgAdmin, la interfaz de GeoServer, pruebas). Otros equipos no
  pueden acceder a ellos.
- Los puertos 3000, 8081 y 8082 del equipo quedan libres para la API y el GeoServer locales. Por eso el
  visor usa el 8090: el 8081 lo ocupa el GeoServer de Windows.

### Archivos

| Archivo | Para qué |
|---|---|
| `docker-compose.yml` | Servicios, red interna, volúmenes, puertos y comprobaciones de salud |
| `.env.example` → `.env` | Credenciales y puertos. `.env` no se sube a Git |
| `docker/db/Dockerfile` | PostGIS + pgRouting |
| `docker/db/initdb/20_wifimap.sh` | Primer arranque: crea las extensiones y restaura el respaldo |
| `docker/db/wifimap-restaurar.sh` | Restauración dentro del contenedor, sin sobrescribir |
| `backend/Dockerfile`, `backend/.dockerignore` | Imagen de la API (sin `.env`, sin `node_modules` locales, sin pruebas) |
| `frontend/Dockerfile`, `.dockerignore` | Imagen del visor con Nginx |
| `docker/nginx/default.conf` | Nginx: archivos estáticos, `/api`, `/geoserver`, `/health` y la política de seguridad (CSP) |
| `docker/migrar_bd_local.sh` | Copia completa de la base local en `database/respaldo/wifimap_local_completo.dump` |
| `docker/geoserver/migrar_datos_locales.sh` | Copia el directorio de datos de GeoServer local al volumen |
| `docker/geoserver/scripts_geoserver.sh` | Ejecuta `geoserver/*.sh` contra el GeoServer de Docker (GeoServer nuevo) |
| `docker/respaldar_bd_docker.sh`, `docker/restaurar_bd_docker.sh` | Respaldo y restauración de la base del contenedor |
| `docker/verificar.sh` | Comprueba los servicios, la base, GeoServer, WMS/WFS, la API y el visor |

---

## 2. Requisitos

- Docker Desktop (Windows 11, motor Linux/AMD64) o Docker Engine con el plugin Compose v2.
- Git Bash para los scripts `.sh` en Windows (viene con Git for Windows).
- Para migrar la base local: las herramientas de PostgreSQL 18 (`pg_dump`). Ya están en
  `C:\Program Files\PostgreSQL\18\bin`.

---

## 3. Primera puesta en marcha

### 3.1 Archivo `.env`

```powershell
Copy-Item .env.example .env
```

Complete los valores `<...>`:

| Variable | Valor |
|---|---|
| `POSTGRES_PASSWORD` | Contraseña de PostgreSQL. Para usar el GeoServer migrado, debe ser **la misma** que la de la base local, porque el almacén de GeoServer guarda esa contraseña cifrada |
| `JWT_SECRET` | Cadena aleatoria de 32 o más caracteres |
| `GEOSERVER_USER` / `GEOSERVER_PASSWORD` | Cuenta de servicio de solo lectura (`wifimapadmin`), la misma de `backend/.env` |
| `DB_INIT_DUMP` | Respaldo que se carga en el primer arranque (ver 3.2) |

En este equipo el `.env` ya se creó con las credenciales de `backend/.env`.

### 3.2 Dos formas de empezar

**A. Migrar lo que ya existe en el equipo (lo que se hizo en este equipo)**

```bash
bash docker/migrar_bd_local.sh                  # 1. pg_dump de la base local (solo lectura)
bash docker/geoserver/migrar_datos_locales.sh   # 2. copia el data dir de GeoServer al volumen
```

En `.env`: `DB_INIT_DUMP=wifimap_local_completo.dump` y `GEOSERVER_ADMIN_PASSWORD_INICIAL=` (vacío).

```powershell
docker compose up -d --build
```

- **Base de datos.** En el primer arranque se restaura la copia completa: 5 capas, vistas, `red_vial`,
  usuarios y reportes. Las geometrías, atributos y SRID (incluido 9377) se conservan.
  `pg_dump`/`pg_restore` es necesario porque el volumen de Docker es un clúster de PostgreSQL distinto del
  de Windows.
- **GeoServer.** Se conservan el workspace `wifimap`, el almacén, las 5 capas, los 5 estilos y su
  asignación, los roles, la cuenta de servicio, las reglas y la contraseña de `admin`. En la copia solo
  cambia el host del almacén, de `localhost` a `db`.
- **Lo local no se toca.** La base local solo se lee, y el directorio de GeoServer local se monta en solo
  lectura.

**B. Instalación nueva (otro equipo o servidor sin datos previos)**

1. En `.env`, deje `DB_INIT_DUMP=wifimap_sin_usuarios.dump`. Ese respaldo está en Git y trae capas, vistas
   y `red_vial`, sin usuarios.
2. Para GeoServer hay dos opciones:
   - **Recomendada:** restaurar una copia del volumen de GeoServer (sección 9).
   - **Desde cero:** ponga una contraseña en `GEOSERVER_ADMIN_PASSWORD_INICIAL` y ejecute
     `docker compose up -d --build`. Luego **vacíe esa variable** y ejecute `docker compose up -d geoserver`,
     porque mientras tenga valor la imagen reemplaza los usuarios en cada arranque. Después:

     ```bash
     bash docker/geoserver/scripts_geoserver.sh todo   # workspace, almacén (db:5432), 5 capas, estilos y seguridad
     docker compose restart backend
     ```
3. Cree el administrador de la aplicación:
   `docker compose exec backend node scripts/crear_admin.js`. Pide los datos por teclado.

> El script de inicialización de la base solo se ejecuta con el volumen **vacío**. Si el volumen ya tiene
> datos, cambiar `DB_INIT_DUMP` no tiene efecto. Para cargar otro respaldo, vea la sección 6.

---

## 4. Uso diario

| Acción | Comando |
|---|---|
| Iniciar todo | `docker compose up -d` |
| Iniciar y reconstruir las imágenes (tras cambiar código) | `docker compose up -d --build` |
| Reconstruir solo un servicio | `docker compose up -d --build backend` (o `frontend`) |
| Detener (conserva los datos) | `docker compose down` |
| Detener sin borrar los contenedores | `docker compose stop` |
| Reiniciar un servicio | `docker compose restart backend` |
| Estado y salud | `docker compose ps` |
| Registros de todos | `docker compose logs -f` |
| Registros de uno, últimas 100 líneas | `docker compose logs --tail 100 geoserver` |
| Consola SQL | `docker compose exec db psql -U postgres -d wifiBucaramanga` |
| Shell en un contenedor | `docker compose exec backend sh` |
| Verificación completa | `bash docker/verificar.sh` |

GeoServer tarda entre 20 y 60 segundos en arrancar. `docker compose up -d --wait` espera a que todos los
servicios estén sanos (`healthy`).

---

## 5. Direcciones

| Qué | Dirección |
|---|---|
| Visor (punto de entrada) | http://localhost:8090 |
| Estado de la API | http://localhost:8090/health (o `/api/health`) |
| API REST | http://localhost:8090/api/… |
| WMS / WFS para el visor (con la cuenta de servicio) | http://localhost:8090/api/ogc/wms · http://localhost:8090/api/ogc/wfs |
| Interfaz web de GeoServer | http://localhost:8090/geoserver/web/ (o http://localhost:8083/geoserver/web/) |
| API directa (pruebas) | http://localhost:3001/api/health |
| PostgreSQL (pgAdmin, QGIS) | host `localhost`, puerto `5433`, base `wifiBucaramanga` |

Las capas de `wifimap` **no son públicas** en GeoServer: anónimamente no aparecen. El visor las recibe por
`/api/ogc`, donde la API añade la cuenta de servicio. Para entrar a la interfaz web use `admin` y su
contraseña de siempre (se conservó en la migración).

En QGIS se puede abrir el WMS/WFS de `http://localhost:8083/geoserver/wifimap/wms` con usuario y contraseña
(la cuenta de servicio o `admin`).

---

## 6. Respaldo y restauración de PostgreSQL

**Respaldo:**

```bash
bash docker/respaldar_bd_docker.sh                 # completo: data/export/wifiBucaramanga_docker_AAAAMMDD_HHMM.dump
bash docker/respaldar_bd_docker.sh --sin-usuarios  # para desplegar en otro lado
```

Equivalente sin script, en PowerShell:

```powershell
docker compose exec -T db pg_dump -Fc --no-owner --no-privileges -U postgres -d wifiBucaramanga -f /tmp/r.dump
docker compose cp db:/tmp/r.dump data/export/wifiBucaramanga_docker.dump
```

**Restauración:**

```bash
bash docker/restaurar_bd_docker.sh data/export/archivo.dump
```

- Si la base ya tiene tablas, el script **se niega** y no sobrescribe nada.
- `--reemplazar` borra y recrea los objetos del respaldo, y pide escribir `REEMPLAZAR` para confirmar.
- Después de restaurar: `docker compose restart backend`.

**Volver a empezar la base desde un respaldo.** Es una operación destructiva y exige un respaldo previo.
Primero `docker compose down`, luego `docker volume rm wifimap_pgdata` (borra los datos de la base), y al
final `docker compose up -d`. En ese arranque se restaura `DB_INIT_DUMP`.

---

## 7. GeoServer en Docker

- **Directorio de datos:** volumen `wifimap_geoserver_data`, montado en `/opt/geoserver_data`.
- **Almacén `wifiBucaramanga`:** PostGIS en `db:5432`, base `wifiBucaramanga`, usuario `postgres`.
- **Estilos:** `wifimap_limite`, `wifimap_comunas`, `wifimap_barrios`, `wifimap_vias` y
  `wifimap_zonas_wifi` están publicados **y** asignados como estilo por defecto. `docker/verificar.sh`
  comprueba las dos cosas, y `/api/health` muestra el estilo de cada capa.
- **Seguridad conservada:** `wifimap.*.r = ROLE_WIFIMAP_LECTOR, ADMIN`, `wifimap.*.w = ADMIN`, WFS-T solo
  ADMIN y REST solo administrador (ver [docs/10_seguridad_geoserver.md](docs/10_seguridad_geoserver.md)).
- **`GEOSERVER_ADMIN_PASSWORD_INICIAL` debe quedar vacío** con el directorio migrado. Si tiene valor, la
  imagen reescribe `users.xml` y se pierde la cuenta de servicio.
- **Republicar estilos tras editar un SLD:**
  `bash docker/geoserver/scripts_geoserver.sh publicar_estilos`. Pide la contraseña de `admin`.
- **Otros workspaces.** La copia incluye los demás workspaces de la instalación local (`florencia`,
  `DavidMunozlineab90` y los de ejemplo). No forman parte de WiFiMap; sus almacenes apuntan a bases que no
  existen en Docker, así que sus capas no dibujan. Se dejaron para no borrar configuración.

---

## 8. Verificación

```bash
bash docker/verificar.sh
```

Revisa:

- los 4 servicios;
- las conexiones a PostgreSQL;
- PostGIS y pgRouting;
- las 5 capas: registros, SRID 4326, tipo y geometrías válidas;
- el workspace, las capas, los estilos publicados y asignados, el almacén y las reglas;
- WMS (`GetCapabilities`, `GetMap`) y WFS (`GetFeature`);
- que un anónimo no vea las capas de `wifimap`;
- la API con PostGIS;
- el visor, la imagen, `/api/wifi` y `/api/buscar`.

Las 38 pruebas automatizadas de la API también pueden correr contra los contenedores. Ejecútelas desde
`backend/` en Git Bash, con la contraseña de `.env`:

```bash
DB_HOST=localhost DB_PORT=5433 DB_PASSWORD='...' \
GEOSERVER_URL=http://localhost:8083/geoserver \
GEOSERVER_WMS_URL=http://localhost:8083/geoserver/wifimap/wms \
GEOSERVER_WFS_URL=http://localhost:8083/geoserver/wifimap/ows npm test
```

### Pruebas realizadas (2 de diciembre de 2026, Windows 11 + Docker 29.10.1)

| # | Prueba | Resultado |
|---|---|---|
| 1 | Los 4 servicios inician | ✅ `db`, `geoserver`, `backend` y `frontend` en estado `running (healthy)` |
| 2 | PostgreSQL acepta conexiones | ✅ `pg_isready` en `db:5432`; el backend llega a `db:5432` por la red interna; acceso desde el equipo en `localhost:5433` |
| 3 | PostGIS habilitado | ✅ PostGIS 3.6.4 y pgRouting 4.0.3 |
| 4 | Las 5 capas disponibles | ✅ Límite 1, Comunas 17, Barrios 220, Vías 9613 y Zonas WiFi 56, igual que la base local. SRID 4326 y 0 geometrías inválidas. También `red_vial` 23726, usuarios 3 y reportes 38 |
| 5 | GeoServer conserva `wifimap` | ✅ Workspace, almacén en `db:5432`, 5 capas y 5 estilos propios asignados por defecto; reglas de seguridad intactas |
| 6 | WMS y WFS responden | ✅ `GetCapabilities` de las 5 capas, `GetMap` (PNG) y `GetFeature` (17 comunas en GeoJSON); un anónimo no ve las capas |
| 7 | API conectada a PostGIS | ✅ `/api/health`: `modo: postgis`; 38/38 pruebas automatizadas pasan contra los contenedores (rutas pgRouting, análisis, usuarios y reportes) |
| 8 | Frontend con la API | ✅ El visor, `/api/wifi` (56 zonas), `/api/buscar`, `/api/config` y `/health` funcionan a través de Nginx |
| 9 | Leaflet muestra las capas | ✅ En el navegador: zonas WiFi (GeoJSON + clúster), las 5 WMS, el WFS coroplético de comunas, el mapa satelital, la leyenda y el minimapa. Todas las peticiones respondieron HTTP 200, sin errores de consola ni bloqueos de la CSP |
| 10 | Persistencia | ✅ Después de `docker compose down` y `up` (contenedores nuevos), el identificador del clúster de PostgreSQL, el hash de los datos y el hash de la configuración de GeoServer son idénticos; la inicialización no se repitió |

---

## 9. Copia del volumen de GeoServer (respaldo o traslado al servidor)

Exportar a `data/export/geoserver_data.tgz`. Ese archivo contiene la configuración de seguridad y no debe
subirse a Git; `data/export` está ignorado:

```powershell
docker run --rm --entrypoint tar -v wifimap_geoserver_data:/datos:ro -v "${PWD}/data/export:/salida" docker.osgeo.org/geoserver:3.0.2 czf /salida/geoserver_data.tgz -C /datos .
```

Importar en un volumen **nuevo**, con el servicio `geoserver` detenido:

```bash
docker volume create --label com.docker.compose.project=wifimap --label com.docker.compose.volume=geoserver_data wifimap_geoserver_data
docker run --rm --entrypoint tar -v wifimap_geoserver_data:/datos -v "$PWD/data/export:/entrada:ro" docker.osgeo.org/geoserver:3.0.2 xzf /entrada/geoserver_data.tgz -C /datos
docker compose up -d geoserver
```

---

## 10. Problemas comunes

| Síntoma | Causa y solución |
|---|---|
| `Bind for 0.0.0.0:8090 failed: port is already allocated` | Otro programa usa ese puerto. Cambie `FRONTEND_PORT` (o `BACKEND_PORT`, `GEOSERVER_PORT`, `POSTGRES_PORT`) en `.env` y ejecute `docker compose up -d` |
| `POSTGRES_PASSWORD` / `JWT_SECRET` «required» al iniciar | Falta `.env` en la raíz o la variable está vacía: `Copy-Item .env.example .env` y complételo |
| `geoserver` en `starting` varios minutos | Es normal la primera vez (hasta 1–2 min). Revise `docker compose logs --tail 100 geoserver` |
| Las capas WMS no se ven y `/api/health` dice WMS `false` | La cuenta de servicio de `.env` no coincide con la de GeoServer. Revise `GEOSERVER_USER`/`GEOSERVER_PASSWORD` y ejecute `docker compose up -d backend` |
| GeoServer: capas en error o «Unable to obtain connection» | El almacén no conecta: la contraseña de `.env` (`POSTGRES_PASSWORD`) no es la que tenía el almacén. Corríjala en la interfaz de GeoServer (Almacenes de datos → `wifiBucaramanga`) |
| Se perdió la cuenta `wifimapadmin` de GeoServer | `GEOSERVER_ADMIN_PASSWORD_INICIAL` tenía valor. Vacíelo y vuelva a crear la cuenta con `bash docker/geoserver/scripts_geoserver.sh configurar_seguridad` |
| La base aparece vacía (`modo: demostracion`) | El respaldo de `DB_INIT_DUMP` no existía en el primer arranque. Restáurelo: `bash docker/restaurar_bd_docker.sh database/respaldo/wifimap_sin_usuarios.dump` |
| Cambié `DB_INIT_DUMP` y no pasa nada | Solo se usa con el volumen vacío. Use `docker/restaurar_bd_docker.sh` |
| Un script `.sh` falla con `$'\r': command not found` | Finales de línea de Windows. `.gitattributes` fuerza LF en los `.sh`; si lo editó con otro programa, guárdelo con LF |
| Rutas raras como `C:/Program Files/Git/...` en comandos `docker` desde Git Bash | Conversión de rutas de Git Bash. Anteponga `MSYS_NO_PATHCONV=1` al comando, o use PowerShell |
| El visor carga, pero no inicia sesión ni muestra datos | Revise `docker compose logs backend` y abra http://localhost:8090/health |
| Cambios en `frontend/` o `backend/` no aparecen | Las imágenes copian el código: `docker compose up -d --build` |

---

## 11. Llevarlo a un servidor Ubuntu en la nube (Oracle Cloud u otro)

1. **Docker Engine y Compose** desde el repositorio oficial de Docker (ver la guía *Install Docker Engine on
   Ubuntu* en docs.docker.com). Después: `sudo usermod -aG docker $USER` y volver a entrar.
2. **Código:** `git clone https://github.com/DACSIX/wifimap.git && cd wifimap`
3. **`.env`:** `cp .env.example .env && chmod 600 .env && nano .env`. Use **contraseñas nuevas** y
   un `JWT_SECRET` nuevo, y además:
   - `NODE_ENV=production` y `PUBLIC_URL=https://TU_DOMINIO`
   - `FRONTEND_BIND=127.0.0.1`, porque solo Nginx con HTTPS del servidor llegará al contenedor
   - `DB_INIT_DUMP=wifimap_sin_usuarios.dump`
4. **GeoServer:** copie `geoserver_data.tgz` al servidor con
   `scp data/export/geoserver_data.tgz usuario@IP:~/wifimap/data/export/` e impórtelo (sección 9). Ese
   directorio usa `postgres` con la contraseña local, así que use esa misma en `POSTGRES_PASSWORD`, o
   cámbiela en el almacén desde la interfaz de GeoServer. La otra opción es un GeoServer nuevo con
   `scripts_geoserver.sh todo` (sección 3.2 B).
5. `docker compose up -d --build --wait` y `bash docker/verificar.sh`
6. Administrador de la app: `docker compose exec backend node scripts/crear_admin.js`
7. **HTTPS:** instale Nginx y Certbot en el servidor (`sudo apt install nginx certbot python3-certbot-nginx`).
   Use `deploy/nginx-wifimap.conf` cambiando `proxy_pass http://127.0.0.1:3000;` por
   `proxy_pass http://127.0.0.1:8090;`. Luego: `sudo certbot --nginx -d TU_DOMINIO`.
8. **Firewall:** abra solo 22, 80 y 443, tanto en el sistema (`ufw`) como en la *Security List* o el grupo
   de seguridad de la nube. Los puertos 5433, 8083 y 3001 quedan en `127.0.0.1`, así que no se exponen.
9. **Interfaz de GeoServer en Internet:** si no la necesita, quite el bloque `location /geoserver/` de
   `docker/nginx/default.conf` y reconstruya el frontend. Si la necesita, limítela por IP. Para
   administrarla sin exponerla: `ssh -L 8083:127.0.0.1:8083 usuario@IP` y abrir http://localhost:8083/geoserver.
10. **Respaldos programados**, con `crontab -e`:
    `30 2 * * * cd ~/wifimap && bash docker/respaldar_bd_docker.sh >> respaldos.log 2>&1`
11. **Arranque automático:** los servicios tienen `restart: unless-stopped`; basta con que Docker arranque
    con el sistema (`sudo systemctl enable docker`).

En la nube también se recomienda una cuenta de PostgreSQL de solo lectura para GeoServer y otra propia
para la API, en lugar de `postgres`
(ver [docs/11_despliegue.md](docs/11_despliegue.md), paso 4.6).

---

## 12. Seguridad

- **Credenciales.** Solo están en `.env` (ignorado por Git). Los Dockerfiles y `docker-compose.yml` no
  contienen ninguna; las imágenes no incluyen `backend/.env`.
- **Respaldo completo fuera de Git.** `database/respaldo/wifimap_local_completo.dump` contiene usuarios
  (con hash bcrypt) y reportes, y está ignorado por Git. Solo `wifimap_sin_usuarios.dump` se versiona.
- **GeoServer.** Mantiene su autenticación: capas de `wifimap` solo para la cuenta de servicio y `admin`,
  WFS-T y REST solo `admin`.
- **API.** Corre como usuario `node` (sin privilegios), con `NODE_ENV=production`: exige un `JWT_SECRET`
  fuerte, desactiva las cuentas de prueba y limita los intentos de inicio de sesión por IP (`TRUST_PROXY=1`
  detrás de Nginx).
- **Puertos.** PostgreSQL, GeoServer y la API no se publican fuera de `127.0.0.1`.
