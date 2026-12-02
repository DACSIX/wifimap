# Requisitos y lista de control — WiFiMap Bucaramanga

Fuente prioritaria: **ProyectoFinal-2026_II.pdf** (criterios del docente).
La propuesta y el prompt maestro se adaptan a este documento cuando hay diferencias.

> ⚠️ Si falta la arquitectura obligatoria (BD PostGIS, servidor de mapas GeoServer,
> visor con Leaflet), el proyecto **no se acepta (nota 0.0)**.

**Estados:** ⬜ Pendiente · 🟡 En desarrollo · 🔵 Implementado · 🟢 Probado · ✅ Completado

---

## 1. Rúbrica oficial (escala valorativa)

| N.º | Criterio | Peso | Cómo lo cumplimos | Estado |
|---|---|---|---|---|
| 1 | BD PostGIS y publicación en GeoServer | 10% | 5 capas en PostGIS y GeoServer (WMS/WFS verificados); scripts SQL + Bash; vistas espaciales; 5 SLD publicados y asignados como estilo por defecto; seguridad por roles | 🟢 |
| 2 | Página web con Leaflet (completa, estética, fluida) | 50% | Visor HTML/CSS/JS + Leaflet servido por la API | 🟡 |
| 2.1 | Controles del mapa base | 16% | Todos operativos | 🟢 |
| · | Escala dinámica | 1% | `L.control.scale` (métrico) | 🟢 |
| · | Panel de capas activable | 10% | 2 bases (OpenStreetMap y satelital), GeoJSON (+clúster), 5 WMS con transparencia, 1 WFS | 🟢 |
| · | Título | 2% | Encabezado fijo "WiFiMap Bucaramanga" | 🟢 |
| · | Leyenda | 1% | Leyenda dinámica (modo de color, WFS) + `GetLegendGraphic` de GeoServer | 🟢 |
| · | Mapa auxiliar sincronizado | 2% | Leaflet-MiniMap | 🟢 |
| 2.2 | 4 capas WMS + 1 satelital | 14% | Límite, comunas, barrios, vías (+ zonas WiFi) por WMS + Esri World Imagery; GetFeatureInfo | 🟢 |
| 2.3 | Capa GeoJSON (Node) + búsqueda + variable manipulable | 20% | `/api/wifi` desde PostGIS con imagen; búsqueda unificada (zonas, barrios, comunas, vías) con fichas; filtros zona/comuna/estado; "colorear por"; clúster | 🟢 |
| 3 | Análisis espacial (buffer, intersección, proximidad o área) | 10% | Las cuatro en PostGIS (`geography`): buffer con intersección de barrios/comunas, N más cercanas, área dibujada con centroide; indicadores por comuna y barrio; verificación con Turf ([docs/07](07_busqueda_y_analisis.md)) | 🟢 |
| 4 | Módulo de rutas (seleccionar puntos y ver trayecto) | 10% | Motor **propio con pgRouting** (`red_vial` construida desde la capa de vías) a pie, bici o carro vía `/api/rutas`; origen (GPS, clic o zona) → zona WiFi o punto; barrios atravesados y zonas en el camino (PostGIS); zona más cercana por calles; marcadores arrastrables; indicaciones en español; OSRM como alternativa ([docs/08](08_rutas.md)) | 🟢 |
| 5 | Registro de eventos y reportes con info geográfica | 20% | Tabla `reporte` en PostGIS: usuario, tipo de evento, elemento, detalle (jsonb), geometría y fecha para consultas, búsquedas, análisis, rutas, reportes ciudadanos y sesiones; panel de reportes (mis consultas; resumen, filtros, mapa de eventos, CSV/GeoJSON y gestión de usuarios para el admin) ([docs/09](09_usuarios_y_reportes.md)) | 🟢 |

## 2. Requisitos del documento no puntuados explícitamente (pero exigidos)

| Requisito | Origen en el PDF | Estado |
|---|---|---|
| Carga automatizada con SQL **y Bash** | Objetivo específico 1 | 🟢 `database/scripts/*.sh` (+ `.ps1`) |
| Importación con `shp2pgsql` y `ogr2ogr` | Metodología, Fase 1 | 🟢 ambas en `cargar_capas`; exportación con `pgsql2shp` |
| Transformación de SRID y depuración | Metodología, Fase 1 | 🟢 9377 → 4326; `validacion_capas.sql` |
| Vistas espaciales | Metodología, Fase 1 | 🟢 `v_zonas_wifi`, `v_wifi_por_comuna`, `v_barrios_acceso_wifi` |
| Workspace, store PostGIS, WMS/WFS, grupo de capas | Metodología, Fase 2 | 🟢 workspace `wifimap`, 5 capas (grupo opcional pendiente) |
| Estilos SLD (y CSS) | Metodología, Fase 2 | 🟢 5 SLD de `geoserver/styles/` publicados con `publicar_estilos.sh` (verificado en `/api/health`) |
| Roles y seguridad de acceso en GeoServer | Fase 2 / Arquitectura 6 | 🟢 aplicado con `geoserver/configurar_seguridad.sh`: rol lector + cuenta de servicio; anónimo sin acceso, WFS-T y REST denegados ([docs/10](10_seguridad_geoserver.md)) |
| Capas WMS **y WFS** en Leaflet | Metodología, Fase 3 | 🟢 5 WMS + comunas WFS (coroplético y resaltado CQL) |
| Leaflet Draw, buffers, centroides, intersecciones | Metodología, Fase 3 | 🟢 Leaflet.draw (polígono/rectángulo), `ST_Buffer`, `ST_Centroid` + `turf.centroid`, `ST_Intersection` |
| Estilos condicionales y clustering de puntos | Metodología, Fase 3 | 🟢 color por estado/zona, coroplético WFS, clúster |
| Imagen representativa en cada punto (observación del docente) | Revisión del avance | 🟢 `IMGCartas/ImagenRepresentativa.png` en la ventana de cada zona |
| Registro y autenticación de usuarios | Objetivo 7 / Fase 4 | 🟢 tabla `usuario` (bcrypt), JWT, roles usuario/admin, activación, `crear_admin.js` |
| Seguridad a nivel de capas y usuarios | Objetivo 6 | 🟢 API: funciones por rol (invitado/usuario/admin) verificadas en BD · GeoServer: capas de `wifimap` solo para la cuenta de servicio y el administrador |
| Capa temática con mínimo **50 registros** | Resultados esperados | 🟢 `ZonasWifi4326`: 56 puntos en PostGIS y GeoServer |
| Publicación desde un servidor (Oracle Cloud u otro) | Resultados esperados | 🔵 guía, scripts y plantillas listos ([docs/11](11_despliegue.md)); falta el servidor |
| Sustentación 10–15 min (intro, objetivos, metodología, resultados, conclusión) | Sustentación | ⬜ |

## 3. Mejoras opcionales (no exigidas)

| Mejora | Estado |
|---|---|
| Polígonos de cobertura WiFi creados en QGIS (con criterio documentado) | ⬜ |
| pgRouting como alternativa a OSRM | 🟢 es el motor principal; OSRM queda como alternativa |
| Publicación WCS de un ráster | ⬜ |
| Exportar reportes (CSV/PDF) | 🟢 CSV y GeoJSON |
| Reportes ciudadanos del estado de cada zona WiFi | 🟢 |

---

## 4. Avance por fases

| Fase | Responsable | Estado |
|---|---|---|
| 0. Análisis y planificación | Claude | ✅ |
| 1. Estructura base del proyecto | Claude | ✅ |
| 2. Verificación del entorno (PostgreSQL, PostGIS, pgAdmin, GeoServer, QGIS) | Equipo (guiado) | ✅ |
| 3. Base de datos (esquema, vistas, índices, automatización) | Claude scripts / equipo ejecuta | ✅ |
| 4. Capas base en QGIS → PostGIS | Equipo (guiado) | ✅ |
| 5. GeoServer (workspace, store, 5 capas, SLD, grupo) | Equipo (guiado) / Claude SLD | ✅ (grupo de capas opcional sin crear) |
| 6. API base (conexión PostGIS y GeoServer, health, proxy OGC) | Claude | 🟢 |
| 7. Visor Leaflet y controles (GeoJSON real, WMS, WFS, leyenda, GetFeatureInfo) | Claude | 🟢 |
| 8. Búsqueda, popups, análisis, rutas | Claude | 🟢 |
| 9. Seguridad (JWT, roles, GeoServer) y reportes | Claude + equipo | 🟢 |
| 10. Datos WiFi reales (≥50) y polígonos opcionales | Equipo / Claude importador | ⬜ |
| 11. Pruebas integrales y despliegue | Ambos | 🟡 38/38 pruebas automatizadas y revisión del visor ✅ · despliegue pendiente del servidor |

## 5. Entorno verificado

| Herramienta | Detalle | Verificado |
|---|---|---|
| Node.js / npm | v26 | ✅ |
| PostgreSQL 18 (`psql`, `ogr2ogr` con PGDump, `shp2pgsql`, `pgsql2shp`) | localhost:5432 | ✅ |
| Extensión PostGIS | 3.6.2 | ✅ |
| Extensión pgRouting | 4.0.1 | ✅ |
| GeoServer | localhost:8082, workspace `wifimap`, 5 capas WMS/WFS | ✅ |
| QGIS 3.40 | Proyecto `Qgis/WifiMapQgis.qgz` | ✅ |
