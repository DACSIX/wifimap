# WiFiMap Bucaramanga

Aplicación **Web Mapping** para consultar, analizar y llegar a las zonas WiFi gratuitas de Bucaramanga.

Proyecto final — Línea de Profundización B: *Aplicaciones Web Mapping*
Ingeniería de Sistemas, Universidad de la Amazonia.

> **Estado:** etapas 1–7 completadas (conexión, base de datos, capa GeoJSON real, capas WMS/WFS,
> búsqueda unificada, análisis espacial, rutas con motor propio pgRouting, usuarios y reportes).
> Seguridad por roles en GeoServer aplicada. Etapa 8: 38 pruebas automatizadas (`npm test`), API
> endurecida para producción y guía de despliegue lista; falta ejecutarla en el servidor.
> Avance detallado en [docs/01_requisitos_rubrica.md](docs/01_requisitos_rubrica.md);
> base de datos en [docs/05_base_de_datos_y_conexion.md](docs/05_base_de_datos_y_conexion.md);
> capas, visor y estilos en [docs/06_capas_y_visor.md](docs/06_capas_y_visor.md);
> búsqueda y análisis en [docs/07_busqueda_y_analisis.md](docs/07_busqueda_y_analisis.md);
> rutas en [docs/08_rutas.md](docs/08_rutas.md);
> usuarios y reportes en [docs/09_usuarios_y_reportes.md](docs/09_usuarios_y_reportes.md);
> seguridad de GeoServer en [docs/10_seguridad_geoserver.md](docs/10_seguridad_geoserver.md);
> pruebas y despliegue en [docs/11_despliegue.md](docs/11_despliegue.md).

---

## Arquitectura

| Componente | Tecnología | Responsabilidad |
|---|---|---|
| Base de datos espacial | PostgreSQL + PostGIS (pgAdmin) | Capas, zonas WiFi, usuarios, reportes, operaciones espaciales |
| Servidor de mapas | GeoServer | Publica las 4 capas base por WMS/WFS con estilos SLD y seguridad por rol |
| API REST | Node.js + Express + `pg` + JWT + bcrypt | Consultas dinámicas, GeoJSON, análisis, rutas, autenticación, reportes |
| Visor web | HTML + CSS + JS + Leaflet (+ plugins, Turf.js) | Mapa, controles, capas WMS/WFS, GeoJSON, búsqueda, análisis, rutas, reportes |
| Enrutamiento | pgRouting (motor propio en PostgreSQL); OSRM opcional | Ruta real sobre la red vial de la capa de vías |

### Flujos de datos

```
Flujo 1 — Publicación cartográfica
QGIS ──► PostGIS ──► GeoServer ──► WMS / WFS ──► Leaflet

Flujo 2 — Consultas dinámicas
Usuario ──► Leaflet ──► API REST (Node) ──► PostGIS + pgRouting ──► GeoJSON ──► Leaflet
                              └──► tabla REPORTE (cada consulta, análisis y ruta)
```

La API también sirve el frontend y actúa como proxy de solo lectura hacia GeoServer
(`/api/ogc/wms` y `/api/ogc/wfs`), de modo que todo funciona desde un mismo origen y las credenciales
de GeoServer nunca llegan al navegador.

---

## Estructura de carpetas

```
ProyectoLineaB/
├─ docs/          Documentación técnica y guías paso a paso
├─ database/
│  ├─ schema/     Extensiones, tablas, índices, vistas, roles
│  ├─ seeds/      Datos iniciales y datos de PRUEBA
│  ├─ queries/    Consultas de verificación espacial
│  ├─ respaldo/   wifimap_sin_usuarios.dump: capas, vistas y red_vial listas para restaurar
│  └─ scripts/    Automatización (Bash + PowerShell): crear BD, importar capas y CSV, respaldo
├─ Qgis/          Proyecto QGIS y capas 4326 livianas (vías y originales 9377 no se versionan)
├─ geoserver/
│  └─ styles/     Estilos SLD de las capas base
├─ data/
│  ├─ raw/        Descargas originales (no se versiona)
│  └─ processed/  Capas depuradas listas para importar
├─ backend/       API REST Node.js / Express
│  ├─ .env.example
│  ├─ scripts/    crear_admin.js
│  ├─ test/       Pruebas automatizadas (node:test)
│  └─ src/        config, routes, controllers, services, middlewares, utils
├─ deploy/        Plantillas de systemd (API, GeoServer) y Nginx
├─ docker/        Imagen de la BD, Nginx, migración, respaldo y verificación (ver DOCKER.md)
├─ docker-compose.yml
└─ frontend/      Visor Leaflet (servido por la API)
   ├─ css/
   ├─ js/
   └─ img/
```

---

## Configuración (credenciales)

Ninguna credencial, puerto o URL está escrita en el código. Todo se define en `backend/.env`:

```powershell
Copy-Item backend\.env.example backend\.env
```

Luego edite `backend/.env` y reemplace cada valor `<...>` con los datos reales de su instalación.
`backend/.env` está en `.gitignore` y **no debe subirse** al repositorio.

---

## Datos

La capa temática real es `ZonasWifi4326` (56 zonas geocodificadas de la fuente oficial de la Alcaldía,
ver [docs/04_guia_capa_wifi.md](docs/04_guia_capa_wifi.md)). La API la consultará a través de la vista
`v_zonas_wifi`, que añade barrio y comuna por relación espacial sin duplicar datos.
Los 12 puntos `[PRUEBA]` de `backend/src/data/wifi_prueba.geojson` quedan solo como respaldo cuando la
base de datos no está disponible. Ninguna geometría se presenta como cobertura de señal.

---

## Ejecución local

1. Base de datos (una vez, o tras recargar capas):

   ```bash
   bash database/scripts/crear_esquema.sh
   ```

2. API y visor:

   ```powershell
   cd backend
   npm install
   npm start
   ```

3. Abrir `http://localhost:3000` y comprobar `http://localhost:3000/api/health`
   (PostGIS conectado, tablas y vistas presentes, GeoServer con 5/5 capas).

Sin `backend/.env` la API arranca en **modo demostración** (usuarios en memoria y capa de prueba).

4. Administrador real (una vez, con la base de datos creada):

   ```powershell
   cd backend
   node scripts/crear_admin.js
   ```

   Para desarrollo, `USUARIOS_DEMO=true` en `backend/.env` crea las cuentas de prueba de
   `backend/src/data/usuarios_demo.json` (se ignora con `NODE_ENV=production`).

Endpoints actuales: `GET /api/health`, `GET /api/config`, `GET /api/ogc/{wms|wfs}`,
`GET /api/wifi?q=&zona=&comuna=&estado=`, `GET /api/wifi/filtros`, `GET /api/wifi/:id`,
`POST /api/auth/registro`, `POST /api/auth/login`, `GET /api/auth/perfil`,
`GET /api/buscar?q=`, `GET /api/elementos/:tipo/:id`,
y con sesión iniciada `POST /api/analisis/buffer`, `GET /api/analisis/cercanas`, `POST /api/analisis/poligono`,
`GET /api/analisis/comunas`, `GET /api/analisis/barrios-acceso`
(detalle en [docs/07_busqueda_y_analisis.md](docs/07_busqueda_y_analisis.md)),
`POST /api/rutas`, `POST /api/rutas/cercana` (detalle en [docs/08_rutas.md](docs/08_rutas.md)),
`POST /api/eventos`, `POST /api/zonas/:id/reportes`, `GET /api/reportes/mios`
y solo para administradores `GET /api/reportes`, `GET /api/reportes/resumen`, `GET /api/reportes/geojson`,
`GET /api/reportes/exportar.csv`, `GET /api/usuarios`, `PATCH /api/usuarios/:id`
(detalle en [docs/09_usuarios_y_reportes.md](docs/09_usuarios_y_reportes.md)).

Estilos SLD de GeoServer: `bash geoserver/publicar_estilos.sh` (pide la contraseña de administrador de GeoServer).
Seguridad por roles en GeoServer: `bash geoserver/configurar_seguridad.sh`
(ver [docs/10_seguridad_geoserver.md](docs/10_seguridad_geoserver.md)).

## Pruebas

```powershell
cd backend
npm test            # 38 pruebas: unitarias + integración contra PostGIS, pgRouting y GeoServer
npm run test:unit   # solo las unitarias (sin base de datos)
```

Las pruebas de integración crean cuentas temporales y las borran al terminar.

## Docker

El sistema completo (PostGIS + pgRouting, GeoServer 3.0.2, API y visor con Nginx) se levanta con
`docker compose up -d --build` y se detiene con `docker compose down`. Visor en http://localhost:8090.
Guía completa, migración de los datos locales, respaldos y paso a la nube en [DOCKER.md](DOCKER.md).

## Despliegue

Guía paso a paso para Ubuntu Server (Oracle Cloud u otro VPS) en [docs/11_despliegue.md](docs/11_despliegue.md):
respaldo y restauración de la base (`database/scripts/respaldar_bd.sh`, `restaurar_bd.sh`), publicación de
capas en un GeoServer nuevo (`geoserver/publicar_capas.sh`) y plantillas de systemd y Nginx en `deploy/`.
