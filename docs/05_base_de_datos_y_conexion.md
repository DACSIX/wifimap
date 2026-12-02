# Guía — Base de datos, automatización y conexión de la API (etapas 1 y 2)

## 1. Entorno verificado (2 de diciembre de 2026)

| Componente | Valor | Estado |
|---|---|---|
| PostgreSQL | 18, `localhost:5432`, base `wifiBucaramanga`, esquema `public` | ✅ |
| PostGIS | 3.6.2 (SRID 4326 y 9377 disponibles) | ✅ |
| GeoServer | `http://localhost:8082/geoserver`, workspace `wifimap` | ✅ WMS 1.3.0 y WFS 2.0.0 |
| Capas publicadas | `wifimap:LimiteMunicipal4326`, `ComunasBucaramanga4326`, `BarriosBucaramanga4326`, `ViasBucaramanga4326`, `ZonasWifi4326` | ✅ 5/5 en WMS y WFS |

### Tablas cargadas desde QGIS

| Tabla | Geometría | Registros | Atributos usados por la aplicación |
|---|---|---|---|
| `LimiteMunicipal4326` | MultiPolygon | 1 | `mpnombre`, `mpcodigo`, `mparea`, `depto` |
| `ComunasBucaramanga4326` | MultiPolygon | 17 | `cod_comuna`, `nombre_com`, `personas_s` (población) |
| `BarriosBucaramanga4326` | MultiPolygon | 220 | `nombre_bar`, `cod_comuna` |
| `ViasBucaramanga4326` | MultiLineString | 9 613 | `name`, `highway`, `oneway`, `maxspeed`, `surface`, `lanes` |
| `ZonasWifi4326` | Point | 56 | `id`, `nombre`, `direccion`, `barrio`, `zona`, `estado_geo`, `metodo_geo`, `precision_` |

Todas en EPSG:4326, con índice espacial GiST y sin geometrías inválidas.

---

## 2. Configuración (`backend/.env`)

La conexión a PostgreSQL y GeoServer se define **solo** en `backend/.env` (excluido de Git).
`backend/.env.example` es la plantilla para otro equipo o para el servidor en la nube.

| Grupo | Variables |
|---|---|
| API | `PORT`, `NODE_ENV`, `PUBLIC_URL`, `CORS_ORIGINS` |
| PostgreSQL | `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER`, `DB_PASSWORD`, `DB_SCHEMA`, `DB_SSL` |
| Tablas | `TABLA_LIMITE`, `TABLA_COMUNAS`, `TABLA_BARRIOS`, `TABLA_VIAS`, `TABLA_WIFI` |
| Autenticación | `JWT_SECRET`, `JWT_EXPIRES_IN`, `BCRYPT_ROUNDS` |
| GeoServer | `GEOSERVER_URL`, `GEOSERVER_WORKSPACE`, `GEOSERVER_WMS_URL`, `GEOSERVER_WFS_URL`, `GEOSERVER_USER`, `GEOSERVER_PASSWORD`, `LAYER_*` |
| Rutas | `OSRM_URL`, `OSRM_PROFILE` |
| Análisis | `ANALISIS_RADIO_DEFECTO_M`, `ANALISIS_RADIO_MAX_M` |
| Imagen | `IMAGEN_ZONA_WIFI` (imagen representativa de cada zona, carpeta `IMGCartas/`) |

Al desplegar en la nube solo cambia `backend/.env` del servidor (host de BD, `DB_SSL`, URL de GeoServer,
`PUBLIC_URL`, `CORS_ORIGINS`); el código no se modifica.

---

## 3. Endpoints de la etapa 1

| Endpoint | Descripción |
|---|---|
| `GET /api/health` | Estado de PostGIS (tablas y vistas presentes) y de GeoServer (WMS, WFS y las 5 capas) |
| `GET /api/config` | Configuración pública del visor (sin credenciales ni URL interna de GeoServer) |
| `GET /api/ogc/wms?request=…` | Proxy de solo lectura a GeoServer WMS: `GetCapabilities`, `GetMap`, `GetFeatureInfo`, `GetLegendGraphic` |
| `GET /api/ogc/wfs?request=…` | Proxy de solo lectura a GeoServer WFS: `GetCapabilities`, `DescribeFeatureType`, `GetFeature` |
| `GET /imagenes/ImagenRepresentativa.png` | Imagen representativa de las zonas WiFi |

El proxy solo acepta las capas del workspace configuradas en `LAYER_*`, rechaza operaciones de escritura
(`Transaction`) y parámetros que hagan que GeoServer descargue recursos externos (`sld`, `sld_body`).
Si más adelante las capas se protegen por rol en GeoServer, el backend se autentica con
`GEOSERVER_USER`/`GEOSERVER_PASSWORD` y el navegador nunca ve esas credenciales.

Ejemplos:

```text
http://localhost:3000/api/ogc/wms?request=GetMap&version=1.1.1&layers=wifimap:ComunasBucaramanga4326&styles=&bbox=-73.18,7.06,-73.04,7.27&width=512&height=768&srs=EPSG:4326&format=image/png
http://localhost:3000/api/ogc/wfs?request=GetFeature&version=2.0.0&typeNames=wifimap:ComunasBucaramanga4326&outputFormat=application/json&propertyName=nombre_com,personas_s
```

---

## 4. Esquema de la aplicación (`database/schema/`)

| Script | Crea |
|---|---|
| `00_extensiones.sql` | Extensión PostGIS y comprobación de los SRID 4326 y 9377 |
| `01_tablas_aplicacion.sql` | Tablas `usuario` y `reporte` |
| `02_vistas_espaciales.sql` | Vistas `v_zonas_wifi`, `v_wifi_por_comuna`, `v_barrios_acceso_wifi` |

Todos son idempotentes y **no modifican** las capas cargadas desde QGIS.

### Tabla `reporte` (módulo de reportes del PDF)

Cada consulta guarda **quién** (`usuario_id`, `usuario_nombre`, `usuario_correo`, `usuario_rol`),
**qué** (`tipo_evento`, `capa`, `elemento_id`, `elemento_nombre`, `detalle` en JSON) y **dónde**
(`geom`, cualquier tipo de geometría en EPSG:4326), con su `fecha`.
Tipos de evento: `consulta_elemento`, `busqueda`, `buffer`, `proximidad`, `interseccion`, `area`,
`ruta`, `inicio_sesion`, `registro`.

### Vistas espaciales (sin duplicar datos)

| Vista | Operación espacial | Uso |
|---|---|---|
| `v_zonas_wifi` | Punto en polígono o vecino más cercano (`<->`) con barrios y comunas | Capa GeoJSON de la API: cada zona con su barrio y comuna oficiales |
| `v_wifi_por_comuna` | Intersección comunas × zonas; área con `geography` | Conteo de zonas por comuna, zonas por cada 10 000 habitantes (mapa coroplético) |
| `v_barrios_acceso_wifi` | Distancia (`geography`) de cada barrio a la zona más cercana | Accesibilidad: con zona, ≤ 500 m, 500 m–1 km, > 1 km. **No** es cobertura de señal |

Resultados actuales: las 56 zonas quedan repartidas en 16 de las 17 comunas (la Nororiental no tiene
ninguna); de los 220 barrios, 33 tienen una zona WiFi, 125 tienen una a 500 m o menos, 44 entre 500 m y 1 km
y 18 a más de 1 km.

---

## 5. Scripts de automatización (`database/scripts/`)

Leen la conexión desde `backend/.env`. Existen en Bash (exigido por el PDF) y en PowerShell.

| Bash | PowerShell | Función |
|---|---|---|
| `cargar_capas.sh` | `cargar_capas.ps1` | Shapefiles de `Qgis/` → PostGIS, transformando EPSG:9377 → EPSG:4326 con `ogr2ogr` o `shp2pgsql` |
| `crear_esquema.sh` | `crear_esquema.ps1` | Ejecuta `database/schema/*.sql` en orden y la validación |
| `exportar_capas.sh` | — | Exporta las vistas a shapefile con `pgsql2shp` (en `data/export/`) |
| — | — | `database/queries/validacion_capas.sql`: tipos, SRID, geometrías inválidas, puntos fuera del municipio, duplicados y barrio de la fuente frente al barrio por ubicación |

### Ejecución

Desde la raíz del proyecto, en Git Bash:

```bash
bash database/scripts/crear_esquema.sh
bash database/scripts/cargar_capas.sh --esquema carga_prueba          # prueba sin tocar public
bash database/scripts/cargar_capas.sh --herramienta shp2pgsql --esquema carga_prueba --forzar
bash database/scripts/exportar_capas.sh
```

O en PowerShell:

```powershell
powershell -ExecutionPolicy Bypass -File database\scripts\crear_esquema.ps1
```

```powershell
powershell -ExecutionPolicy Bypass -File database\scripts\cargar_capas.ps1 -Esquema carga_prueba
```

`cargar_capas` **no reemplaza** una tabla existente salvo con `--forzar` / `-Forzar`. Si se recargan las
tablas de `public`, después hay que ejecutar `crear_esquema` (las vistas dependen de ellas) y recargar las
capas en GeoServer. `LimiteMunicipal` solo existe en EPSG:4326, así que se carga sin transformar.

### Verificación realizada

- `ogr2ogr` y `shp2pgsql` cargaron las 5 capas (1, 17, 220, 9 613 y 56 registros) con la misma estructura
  que dejó QGIS. Tras transformar de 9377 a 4326, la diferencia máxima con las tablas originales fue 0.000 m
  (distancia de Hausdorff en comunas, distancia entre puntos en zonas WiFi). Los esquemas de prueba se eliminaron.
- `crear_esquema` se ejecutó dos veces seguidas sin errores.
- Validación: 0 geometrías inválidas, 0 zonas fuera del límite, 0 ids duplicados, 0 zonas a menos de 30 m.
  14 zonas tienen un barrio en la fuente distinto del barrio oficial donde cae el punto
  (consulta 6 de `validacion_capas.sql`); conviene revisarlas en QGIS.
