# Etapa 5 — Búsqueda unificada y análisis espacial

Responde a la segunda observación del docente (*"Recuerden la parte de búsqueda y análisis espacial… buffer y demás"*)
y al ítem 3 de la rúbrica (10 %): **buffer, intersección, proximidad y área**, más Leaflet Draw y centroides
que pide la metodología (Fase 3).

Todas las operaciones se calculan en **PostGIS** desde la API (no en el navegador). Como las capas están en
EPSG:4326 (grados), las medidas usan `::geography`, así que distancias, buffers y áreas salen en **metros
reales sobre el elipsoide WGS84**. El visor repite algunos cálculos con **Turf.js** para contrastarlos.

---

## 1. Cómo probarlo

1. Si la base de datos se creó antes de esta etapa, vuelva a crear las vistas (la vista
   `v_barrios_acceso_wifi` ganó la columna `id`):

   ```bash
   bash database/scripts/crear_esquema.sh
   ```

2. Inicie la API (`cd backend && npm start`) y abra `http://localhost:3000`.
3. **Búsqueda** (también para invitados): escriba en el buscador del encabezado, por ejemplo `cabecera`,
   `carrera 27` o `parque`. Los resultados aparecen agrupados por tipo.
4. **Análisis** (requiere iniciar sesión): botón 🎯 *Análisis* de la barra lateral.

---

## 2. Búsqueda unificada

| Tipo | Fuente | Qué hace al elegirlo |
|---|---|---|
| Zona WiFi | vista `v_zonas_wifi` (nombre, dirección, barrio de la fuente) | Centra la zona y abre su ventana (imagen, atributos, *Analizar alrededor*) |
| Barrio | `BarriosBucaramanga4326` | Resalta el polígono y abre la ficha: comuna, área, zonas en el barrio, zona más cercana y distancia, categoría de acceso |
| Comuna | `ComunasBucaramanga4326` / `v_wifi_por_comuna` (nombre o número) | Ficha: población, área, barrios, zonas WiFi, zonas por cada 10 000 hab. |
| Vía | `ViasBucaramanga4326` agrupada por nombre | Ficha: tipos de vía, tramos, longitud total y zonas WiFi a 150 m o menos |

- La búsqueda ignora mayúsculas y tildes (`translate(lower(...))`) y da prioridad a los nombres que **empiezan**
  por el texto. Hasta 6 resultados por tipo. `Enter` elige el primero.
- Las fichas incluyen relaciones espaciales calculadas al momento: `ST_Intersects` (zonas en el barrio o la comuna),
  `ST_DWithin` (zonas cerca de una vía), `ST_Length(geography)` (longitud de la vía) y el vecino más cercano.
- Desde cada ficha se puede ir a sus zonas WiFi o lanzar un buffer (*Analizar alrededor*).

---

## 3. Panel de análisis

### 3.1 Buffer (área de influencia)

- Origen: **mi ubicación** (GPS), **clic en el mapa** o **una zona WiFi** (botón *Analizar alrededor* de su ventana).
- Radio ajustable entre 100 m y `ANALISIS_RADIO_MAX_M` (por defecto 500 m, máximo 5000 m, en `backend/.env`).
- PostGIS: `ST_Buffer(punto::geography, radio, 'quad_segs=16')` y, sobre el buffer:
  - **zonas WiFi dentro** (`ST_Intersects`) con su distancia (`ST_Distance` geography);
  - **barrios intersectados**: área intersectada y porcentaje del barrio (`ST_Intersection` + `ST_Area`). Los fragmentos se dibujan en azul;
  - **comunas intersectadas** con área y porcentaje;
  - si el punto está dentro del límite municipal.
- Verificación: área PostGIS, área Turf (`turf.area`) y círculo teórico π·r². Ejemplo con 500 m: PostGIS 78,39 ha,
  círculo 78,54 ha (el buffer es un polígono de 64 lados, −0,19 %), Turf 78,90 ha (esfera, +0,65 %).

### 3.2 Cercanía (proximidad)

- Las **N zonas más cercanas** (3, 5 o 10) a un punto (GPS o clic).
- PostGIS: operador `<->` (vecino más cercano con el índice GiST), luego se reordenan por distancia geodésica
  (`ST_Distance` geography) y se calcula el rumbo (`ST_Azimuth`).
- El mapa traza una línea desde el punto a cada zona (la más cercana en rojo) con su número de orden.
- Verificación: distancia PostGIS (elipsoide) frente a `turf.distance` (Haversine, esfera); diferencia menor de 0,5 %.
- Son distancias en línea recta; el recorrido por calles corresponde al módulo de rutas (etapa 6).

### 3.3 Área dibujada (Leaflet.draw)

- Dibuje un **polígono** o un **rectángulo** (Leaflet.draw 1.0.4).
- PostGIS: repara la geometría si se cruza a sí misma (`ST_MakeValid`), calcula **área**, **perímetro**,
  **centroide** (`ST_Centroid`) y **punto interior** (`ST_PointOnSurface`), y la **intersección** con zonas WiFi,
  barrios y comunas.
- Verificación lado a lado con Turf: `turf.area`, `turf.length(turf.polygonToLine())` y `turf.centroid`.
  Ejemplo: 44,42 ha frente a 44,71 ha (0,65 %), centroides a 0,1 m.
- Límites: máximo 5000 vértices y 300 km²; coordenadas dentro del área de Bucaramanga.

### 3.4 Territorio (indicadores)

| Indicador | Vista PostGIS | Clasificación |
|---|---|---|
| Zonas WiFi por comuna | `v_wifi_por_comuna` | Cuantiles (clase propia para 0) |
| Zonas por cada 10 000 habitantes | `v_wifi_por_comuna` | Cuantiles |
| Distancia de cada barrio a la zona más cercana | `v_barrios_acceso_wifi` | Con zona WiFi / ≤ 500 m / 500 m–1 km / > 1 km |

- Se dibujan como coropléticos con su sección en la leyenda y una tabla en el panel (ranking de comunas o
  conteo por categoría y barrios más alejados). Al hacer clic en un polígono se abre su ficha.
- El indicador de barrios mide **accesibilidad** (distancia en línea recta), **no** cobertura de señal.

---

## 4. Endpoints

| Método y ruta | Acceso | Descripción |
|---|---|---|
| `GET /api/buscar?q=` | público | Búsqueda unificada `{ q, total, resultados: [{ tipo, id, nombre, detalle, lat, lng, bbox }] }` |
| `GET /api/elementos/:tipo/:id` | público | Ficha GeoJSON (`tipo` = `wifi`, `barrio`, `comuna`, `via`; para vías el id es el nombre) |
| `POST /api/analisis/buffer` | JWT | `{ lat, lng, radio }` o `{ zona, radio }` |
| `GET /api/analisis/cercanas?lat=&lng=&n=` | JWT | `n` entre 1 y 20 |
| `POST /api/analisis/poligono` | JWT | `{ geometry: <Polygon/MultiPolygon GeoJSON> }` |
| `GET /api/analisis/comunas` | JWT | FeatureCollection del indicador por comuna |
| `GET /api/analisis/barrios-acceso` | JWT | FeatureCollection de accesibilidad por barrio |

Validaciones (respuesta 400 con mensaje claro): coordenadas fuera del área, radio fuera de rango, zona inexistente,
geometría que no es polígono, anillos con menos de 4 vértices, demasiados vértices o área excesiva.
Sin token → 401. Todas las consultas son parametrizadas.

Archivos: `backend/src/services/busqueda.service.js`, `backend/src/services/analisis.service.js`,
`backend/src/utils/texto.js`, `backend/src/routes/index.js`, `frontend/js/app.js` (búsqueda y panel de análisis).

---

## 5. Pruebas realizadas

| Prueba | Resultado |
|---|---|
| Buffer 500 m en el centro (7.1193, −73.1227) | 3 zonas (Parque Bolívar 326 m, Centenario 359 m, Antonia Santos 361 m), 5 barrios, 4 comunas |
| Buffer desde la zona 25 | Correcto; la propia zona a 0 m |
| 5 más cercanas | Ordenadas por distancia geodésica, con rumbo |
| Polígono de 1,22 km² | 3 zonas, 10 barrios, 6 comunas; perímetro 4421 m |
| Polígono en forma de moño (se cruza a sí mismo) | Reparado con `ST_MakeValid` (`valido_original: false`) |
| Indicadores | 17 comunas (suman las 56 zonas), 220 barrios (33 + 125 + 44 + 18) |
| Validaciones | 400 en los 5 casos inválidos; 401 sin token; 400 con tipo de elemento desconocido |
| Visor | Búsqueda agrupada, fichas de barrio, comuna y vía, buffer, cercanía, rectángulo, polígono y coropléticos verificados en el navegador, sin errores en la consola |

> Nota: Leaflet.draw 1.0.4 no muestra el área mientras se dibuja el rectángulo (`showArea` desactivado porque
> esa opción falla con Leaflet 1.9); el área se muestra en el panel al terminar.
