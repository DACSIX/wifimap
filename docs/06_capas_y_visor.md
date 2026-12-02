# Guía — Capa temática GeoJSON, capas WMS/WFS y estilos SLD (etapas 3 y 4)

## 1. Capa temática de zonas WiFi (API REST → GeoJSON)

La capa se consulta en PostGIS desde la vista `v_zonas_wifi` (sin duplicar datos) y se entrega como
GeoJSON (EPSG:4326). Cada zona incluye la imagen representativa pedida por el docente
(`IMGCartas/ImagenRepresentativa.png`, servida en `/imagenes/ImagenRepresentativa.png`).

| Endpoint | Descripción |
|---|---|
| `GET /api/wifi` | Todas las zonas (FeatureCollection, `fuente: "POSTGIS"`) |
| `GET /api/wifi?q=texto` | Búsqueda sin distinguir mayúsculas ni tildes en nombre, dirección, barrio, comuna y zona |
| `GET /api/wifi?zona=Norte&comuna=3&estado=verificado&barrio=Kennedy` | Filtros combinables (consultas parametrizadas) |
| `GET /api/wifi/filtros` | Valores disponibles de zona, comuna y estado, con su conteo |
| `GET /api/wifi/:id` | Una zona |

Propiedades de cada zona: `id`, `nombre`, `direccion`, `zona`, `barrio` (oficial, por ubicación), `barrio_fuente`,
`cod_comuna`, `comuna`, `estado` (`verificado`/`aproximado`), `metodo`, `precision_m`, `fuente`, `url_fuente`,
`latitud`, `longitud`, `imagen`.

Si PostGIS no responde, la API devuelve los 12 puntos `[PRUEBA]` con `fuente: "PRUEBA"` y el visor muestra un aviso.

### En el visor (panel **Zonas**)

- Búsqueda dentro de la capa, filtros por **zona**, **comuna** y **estado de la ubicación**.
- **Colorear por** (variable manipulable): estado de la ubicación o zona de la fuente. La leyenda y la lista se actualizan.
- Agrupación de puntos (clúster), que se puede desactivar desde el panel **Capas**.
- Ventana de cada zona: imagen, dirección, barrio oficial (y el de la fuente si difiere), comuna, zona,
  estado con precisión en metros, coordenadas y enlace a la fuente.
- Al elegir una comuna, el visor pide su polígono por **WFS** (filtro CQL `cod_comuna`), lo resalta y lo encuadra.

## 2. Capas de GeoServer en Leaflet

Todas las peticiones pasan por el proxy de la API (`/api/ogc/wms`, `/api/ogc/wfs`).

| Capa | Servicio | Uso en el visor |
|---|---|---|
| `wifimap:LimiteMunicipal4326` | WMS | Activa al iniciar |
| `wifimap:ComunasBucaramanga4326` | WMS + WFS | WMS activa al iniciar; WFS para el coroplético por población y para resaltar comunas |
| `wifimap:BarriosBucaramanga4326` | WMS | Opcional |
| `wifimap:ViasBucaramanga4326` | WMS | Opcional |
| `wifimap:ZonasWifi4326` | WMS | Opcional (misma información que la capa GeoJSON, renderizada por GeoServer) |

Mapas base: OpenStreetMap e **imagen satelital Esri World Imagery**.

- **Panel de capas:** activar/desactivar cada capa y ajustar su transparencia.
- **Leyenda dinámica:** muestra la simbología de la capa GeoJSON según el modo de color, el coroplético WFS y,
  para cada capa WMS activa, la imagen `GetLegendGraphic` generada por GeoServer.
- **Consulta por clic (GetFeatureInfo):** al hacer clic en el mapa se consultan las capas WMS activas
  y se muestran sus atributos (comuna y población, barrio, nombre y tipo de vía, municipio); la entidad se resalta.
- **Capa WFS "Comunas por población":** entidades vectoriales con color por número de habitantes (5 clases),
  ventana con población y número de zonas WiFi, y botón para filtrar esas zonas.

## 3. Estilos SLD (`geoserver/styles/`)

| Archivo | Capa | Simbología |
|---|---|---|
| `wifimap_limite.sld` | LimiteMunicipal4326 | Borde oscuro discontinuo con halo blanco, sin relleno |
| `wifimap_comunas.sld` | ComunasBucaramanga4326 | Relleno violeta translúcido, borde y nombre desde 1:60.000 |
| `wifimap_barrios.sld` | BarriosBucaramanga4326 | Borde turquesa fino, nombre desde 1:15.000 |
| `wifimap_vias.sld` | ViasBucaramanga4326 | Jerarquía por `highway` (troncal, principal, secundaria, terciaria, local, servicio, peatonal); vías menores solo al acercarse; nombres desde 1:8.000 |
| `wifimap_zonas_wifi.sld` | ZonasWifi4326 | Estilo condicional por `estado_geo` (verde verificado, ámbar aproximado), nombre desde 1:12.000 |

Los cinco se validaron renderizándolos en el GeoServer local (sin publicarlos). **Mientras no se publiquen,
GeoServer usa sus estilos genéricos** (relleno gris): el visor lo detecta, marca la capa como
"Estilo genérico" y baja su opacidad inicial.

### Publicarlos — opción A: script (recomendada)

Desde la raíz del proyecto, en Git Bash. Pide la contraseña del administrador de GeoServer
(o la toma de `GEOSERVER_ADMIN_PASSWORD` en `backend/.env`, que no se versiona):

```bash
bash geoserver/publicar_estilos.sh
```

Crea o actualiza cada estilo en el workspace `wifimap` y lo asigna como estilo por defecto de su capa.

### Publicarlos — opción B: interfaz web de GeoServer

Para cada archivo `.sld`:

1. **Estilos → Agregar un nuevo estilo**. Nombre: el del archivo sin extensión (p. ej. `wifimap_comunas`);
   espacio de trabajo: `wifimap`; formato: SLD.
2. **Subir un archivo de estilo** → elegir el `.sld` → **Subir** → **Validar** → **Guardar**.
3. **Capas → `wifimap:ComunasBucaramanga4326` → Publicación → Estilo por defecto** → `wifimap:wifimap_comunas` → **Guardar**.

Después de publicarlos, recargue el visor: las capas WMS y la leyenda usan la simbología del proyecto.

## 4. Pruebas realizadas

- `/api/wifi`: 56 zonas; `q=maria` → "Cancha María Paz Norte"; `q=CABECERA` → 7; `zona=Norte&estado=aproximado` → 4;
  `comuna=3` → 8; texto con intento de inyección SQL → 0 resultados sin error; `/api/wifi/9999` → 404.
- Visor con usuario demo: 56 zonas desde PostGIS, ventana con imagen, filtros (comuna 3 → 8 de 56), color por zona,
  capa WFS de comunas, resaltado WFS por CQL, GetFeatureInfo (límite, comunas y vías) y leyendas `GetLegendGraphic`.
  Sin errores en la consola.
