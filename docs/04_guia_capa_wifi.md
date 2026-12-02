# Guía — Capa de puntos WiFi: geocodificación, QGIS, PostGIS y GeoServer

La capa temática del proyecto representa **ubicaciones puntuales** de las zonas WiFi públicas de Bucaramanga.
**No** representa áreas de cobertura de señal: no se generan polígonos ni buffers como cobertura.

---

## 1. Fuente

| Elemento | Detalle |
|---|---|
| Documento | "BGA +conectada" (PDF, 3 páginas), Oficina Asesora TIC — Alcaldía de Bucaramanga |
| Página | https://www.bucaramanga.gov.co/atencion-y-servicios-a-la-ciudadania/zonas-wifi/ |
| Registros | 80 (números 1 a 80). La página web solo lista 66: faltan del 36 al 42 y del 65 al 72, que sí están en el PDF |
| Transcripción | [data/fuente/wifi_fuente_bga.csv](../data/fuente/wifi_fuente_bga.csv) — literal, con observaciones de inconsistencias |

Inconsistencias de la fuente (se conservan tal cual y se anotan en `observaciones`):
punto 30 con nombre distinto en PDF y web; direcciones repetidas en 29/47 y 62/76; barrio vacío en 47 y 79;
direcciones sin placa en 1, 2, 7, 79 y 80.

---

## 2. Proceso de geocodificación

Script: [database/scripts/geocodificacion/geocodificar.js](../database/scripts/geocodificacion/geocodificar.js) (Node.js, sin dependencias).

```powershell
node database/scripts/geocodificacion/geocodificar.js
```

Opciones: `--refrescar` (vuelve a consultar los servicios) y `--sin-red` (solo caché).
La caché queda en `data/raw/osm_cache/` (no se versiona), así que repetir el proceso es inmediato.

### Métodos

1. **Lugar por nombre** — Nominatim (OpenStreetMap), limitado al municipio de Bucaramanga
   (relación OSM 1423498) y con similitud mínima de nombre de 0.6. Se excluyen resultados que sean
   vías, barrios o límites.
2. **Dirección colombiana** — `Cl. 35 # 16-32` = sobre la Calle 35, a 32 m de la Carrera 16 hacia la 17.
   El script busca ambas vías en la red vial de OSM (Overpass), calcula el cruce y desplaza la placa.
   Entiende los sufijos de Bucaramanga: `N` (norte), `W`/`OE` (oeste), letras (`22B`), diagonales,
   transversales y vías con nombre. Si las vías no se tocan en OSM pero están a ≤ 120 m, usa un
   *cruce virtual* de menor precisión.
3. **Corrección manual** — filas de [correcciones_manuales.csv](../database/scripts/geocodificacion/correcciones_manuales.csv).

### Estados

| Estado | Regla | Coordenadas |
|---|---|---|
| `verificado` | Métodos 1 y 2 coinciden a ≤ 150 m, o corrección manual | Sí |
| `aproximado` | Un solo método, o difieren entre 150 y 400 m | Sí |
| `pendiente` | Sin resultado, conflicto > 400 m o fuera del municipio | **No** |

### Archivos de salida (`data/processed/`)

| Archivo | Contenido |
|---|---|
| `wifi_bucaramanga.geojson` | Puntos (EPSG:4326) verificados y aproximados |
| `wifi_bucaramanga.csv` | Los 80 registros; pendientes sin coordenadas |
| `wifi_revision.csv` | Aproximados y pendientes, con el motivo |
| `wifi_bucaramanga.gpkg` | Capa `wifi_zonas` para QGIS |
| `reporte_geocodificacion.md` | Conteos, validaciones y detalle por registro |

### Campos

`id`, `id_fuente`, `nombre`, `direccion`, `barrio`, `zona`, `latitud`, `longitud`, `fuente`, `url_fuente`,
`fecha_consulta`, `estado_geocodificacion`, `metodo_geocodificacion`, `precision_m`, `dist_metodos_m`,
`lugar_osm`, `barrio_osm`, `coincide_barrio`, `dist_barrio_m`, `observaciones`.

---

## 3. Revisión en QGIS (equipo)

1. Abrir QGIS → **Capa → Añadir capa → Añadir capa vectorial** → `data/processed/wifi_bucaramanga.gpkg`.
2. Añadir un mapa de fondo: panel **Navegador → XYZ Tiles → OpenStreetMap** (o una capa satelital).
3. Simbolizar por `estado_geocodificacion` (**Propiedades → Simbología → Categorizado**).
4. Revisar primero los `aproximado` y luego los registros de `wifi_revision.csv`.
5. Para corregir un punto: ubicar el lugar real, copiar sus coordenadas en EPSG:4326
   (clic derecho sobre el mapa → **Copiar coordenadas → EPSG:4326**) y agregar una fila en
   `correcciones_manuales.csv`:
   ```csv
   id_fuente,latitud,longitud,verificado_por,fecha,nota
   45,7.12345,-73.12345,Nombre del integrante,2026-12-02,Ubicado sobre imagen satelital
   ```
6. Volver a ejecutar el script. El punto queda `verificado` con método `manual_qgis`.

---

## 4. Importar a PostgreSQL/PostGIS

> **Estado actual:** el equipo importó la capa desde QGIS como `ZonasWifi4326` y la publicó como
> `wifimap:ZonasWifi4326`. Los ejemplos con `wifi_import` de esta sección quedan como procedimiento
> alternativo; la carga automatizada está en `database/scripts/cargar_capas.sh`
> (ver [05_base_de_datos_y_conexion.md](05_base_de_datos_y_conexion.md)).

Base de datos del proyecto: `wifiBucaramanga`. Como tiene mayúsculas, en SQL se escribe entre comillas
dobles (`"wifiBucaramanga"`). Reemplace los valores `<...>` con los datos reales de su instalación.

### 4.1 Activar PostGIS (una sola vez, en pgAdmin → Query Tool sobre `wifiBucaramanga`)

```sql
CREATE EXTENSION IF NOT EXISTS postgis;
SELECT PostGIS_Version();
```

### 4.2 Opción A — `ogr2ogr` (recomendada)

```powershell
ogr2ogr -f PostgreSQL "PG:host=<host> port=<puerto> dbname=wifiBucaramanga user=<usuario> password=<contraseña>" data/processed/wifi_bucaramanga.gpkg wifi_zonas -nln wifi_import -lco GEOMETRY_NAME=geom -lco FID=gid -lco SPATIAL_INDEX=GIST -overwrite
```

### 4.3 Opción B — `shp2pgsql` (herramienta mencionada en la metodología del curso)

```powershell
ogr2ogr -f "ESRI Shapefile" data/processed/shp/wifi_import.shp data/processed/wifi_bucaramanga.gpkg wifi_zonas -lco ENCODING=UTF-8
```

```powershell
shp2pgsql -s 4326 -I -W UTF-8 data/processed/shp/wifi_import.shp public.wifi_import > data/processed/wifi_import.sql
```

```powershell
psql -h <host> -p <puerto> -U <usuario> -d wifiBucaramanga -f data/processed/wifi_import.sql
```

> El formato Shapefile recorta los nombres de columna a 10 caracteres; por eso se prefiere la opción A.

### 4.4 Verificación

```sql
SELECT COUNT(*) AS total,
       COUNT(*) FILTER (WHERE estado_geocodificacion = 'verificado') AS verificados,
       COUNT(*) FILTER (WHERE estado_geocodificacion = 'aproximado') AS aproximados
FROM wifi_import;

SELECT DISTINCT ST_SRID(geom), GeometryType(geom) FROM wifi_import;   -- 4326 | POINT
SELECT COUNT(*) FROM wifi_import WHERE NOT ST_IsValid(geom);          -- 0

-- Zonas a menos de 500 m de un punto (cálculo en metros con geography)
SELECT nombre, ROUND(ST_Distance(geom::geography, ST_SetSRID(ST_MakePoint(-73.1227, 7.1193), 4326)::geography)) AS metros
FROM wifi_import
WHERE ST_DWithin(geom::geography, ST_SetSRID(ST_MakePoint(-73.1227, 7.1193), 4326)::geography, 500)
ORDER BY metros;
```

`wifi_import` es una tabla de carga. En la fase de base de datos sus filas pasan a la tabla definitiva
`wifi_zona` (que tiene `geom_punto` y la columna opcional de polígono) y la API leerá la vista `v_wifi_zona`.

---

## 5. Publicar en GeoServer

Según la rúbrica, la capa temática se consume en Leaflet **desde la API Node.js en GeoJSON**. Publicarla
también en GeoServer es útil para QGIS, WFS y para mostrar la integración completa.

1. Abrir la interfaz web de GeoServer e iniciar sesión.
2. **Espacios de trabajo → Agregar**: el workspace del proyecto (el mismo que irá en `GEOSERVER_WORKSPACE`).
3. **Almacenes de datos → Agregar → PostGIS**: host, puerto, base `wifiBucaramanga`, esquema `public`,
   usuario y contraseña de PostgreSQL.
4. **Capas → Agregar recurso** → elegir el almacén → **Publicar** `wifi_import`.
   - SRS declarado: `EPSG:4326`.
   - **Calcular desde los datos** y **Calcular desde el encuadre nativo**.
5. **Estilos**: asignar un estilo de punto (se preparará `geoserver/styles/wifi_zonas.sld`).
6. Verificar (reemplace `<url_geoserver>` y `<workspace>`):
   - WMS: `<url_geoserver>/<workspace>/wms?service=WMS&version=1.1.0&request=GetMap&layers=<workspace>:wifi_import&bbox=-73.20,7.03,-73.05,7.18&width=768&height=768&srs=EPSG:4326&format=image/png`
   - WFS: `<url_geoserver>/<workspace>/ows?service=WFS&version=2.0.0&request=GetFeature&typeNames=<workspace>:wifi_import&outputFormat=application/json&count=5`

---

## 6. Atribución

Coordenadas obtenidas con datos © OpenStreetMap contributors, licencia ODbL 1.0 (Nominatim y Overpass).
Los atributos de las zonas WiFi provienen de la Alcaldía de Bucaramanga.
