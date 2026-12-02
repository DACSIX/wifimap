# Etapa 6 — Módulo de rutas (motor propio con pgRouting + PostGIS)

Responde al ítem 4 de la rúbrica (10 %): **seleccionar puntos y ver el trayecto**. La ruta se calcula con un
**motor de rutas propio** dentro de PostgreSQL (**pgRouting 4**) sobre la capa de vías del proyecto
(`ViasBucaramanga4326`, de OpenStreetMap). La API cruza luego el trayecto con las capas de **PostGIS**
(barrios, comunas y zonas WiFi). No depende de servidores externos de demostración.

```
Visor (Leaflet) ──► POST /api/rutas ──► PostgreSQL
                                         ├─ pgRouting  pgr_withPoints sobre public.red_vial
                                         │             (trayecto, distancia, tiempo, indicaciones)
                                         └─ PostGIS    barrios/comunas atravesados, zonas en el camino,
                                                       línea recta, longitud geodésica
```

OSRM queda como **alternativa opcional** (`RUTAS_MOTOR=osrm`, sección 7); el frontend funciona igual con
cualquiera de los dos motores.

---

## 1. El grafo de rutas (`database/schema/03_red_vial_rutas.sql`)

El script crea dos tablas **derivadas**. La capa original de vías no se modifica:

| Tabla | Contenido |
|---|---|
| `public.red_vial` | Tramos entre cruces: `source`, `target`, `longitud_m`, costo en **segundos** por modo y sentido (`costo_pie`, `costo_pie_rev`, `costo_bici`…, `-1` = no permitido) y `ok_pie/ok_bici/ok_carro` (el tramo pertenece a la red principal del modo) |
| `public.red_vial_vertices` | Nodos del grafo (`pgr_extractVertices`) |

Pasos de la construcción:

1. **Líneas simples** de la capa de vías (`ST_Dump`). Se descartan las vías propuestas, en construcción,
   plataformas, ascensores y pistas.
2. **Cruces reales**: solo se crea un nodo donde **dos o más vías comparten un vértice**. En OpenStreetMap
   las vías conectadas comparten nodo y un puente que pasa por encima de otra vía no lo comparte. Así el
   grafo no inventa giros desde un puente hacia la vía de abajo.
3. **Tramos**: cada línea se corta en sus cruces (`ST_Split` con el multipunto de cruces).
4. **Costos por modo** (tiempo = longitud geodésica ÷ velocidad), a partir de las etiquetas OSM
   `highway`, `access`, `foot`, `bicycle`, `motorcar`, `motor_vehicle`, `oneway`, `oneway:bicycle`,
   `junction` y `maxspeed`:

   | Modo | Velocidades | Restricciones |
   |---|---|---|
   | 🚶 A pie | 4,5 km/h; escaleras 2,2 km/h | Sin autopistas ni vías privadas; ignora el sentido único |
   | 🚲 Bicicleta | 15 km/h; ciclovía 18; vía troncal 12; 5 km/h empujando por andenes y senderos | Sin escaleras ni carril exclusivo de bus; respeta el sentido salvo `oneway:bicycle=no` |
   | 🚗 Carro | Troncal 60, primaria 45, secundaria 40, terciaria 35, residencial 25, servicio 15 km/h (o `maxspeed` si es menor) | Solo vías vehiculares; respeta sentido único y glorietas |

5. **Topología**: `pgr_extractVertices` crea los nodos. `source` es el nodo donde empieza la geometría del
   tramo y `target` donde termina.
6. **Red principal por modo**: con `pgr_connectedComponents` se marca el componente conectado más grande de
   cada modo. Los andenes sueltos y las vías internas aisladas quedan fuera, para que un punto nunca se ajuste a
   una "isla" sin salida.

Resultado con la capa actual: **23 726 tramos (1 496 km)**, 16 462 nodos. Tramos utilizables: a pie 22 514,
en bicicleta 21 831, en carro 14 631. El script tarda unos 11 s y se vuelve a ejecutar cada vez que se recarga
la capa de vías desde QGIS (`crear_esquema.sh`/`.ps1` ejecuta todos los `NN_*.sql`).

---

## 2. Cómo se calcula una ruta (`backend/src/services/rutas.pgrouting.js`)

1. **Ajuste a la red**: el origen y el destino se proyectan sobre el tramo más cercano del modo
   (`ok_<modo>`) con el operador KNN `<->` (índice GiST) y `ST_LineLocatePoint`. La distancia máxima es de
   1000 m.
2. **Camino más rápido**: `pgr_withPoints` con los dos puntos como vértices temporales (fracción del tramo),
   así la ruta empieza y termina en mitad de la cuadra y no en la esquina más cercana.
3. **Geometría**: se unen los tramos en orden. El primero y el último se recortan con `ST_LineSubstring` y
   cada tramo se orienta en el sentido del recorrido.
4. **Indicaciones en español**: se agrupan los tramos por nombre de vía y se calcula el giro con el rumbo
   (`ST_Azimuth`) entre tramos consecutivos ("Gire a la derecha hacia Carrera 22", "Continúe por el andén o
   sendero peatonal"…). Los tramos de menos de 15 m se funden con el siguiente.
5. **"La zona más cercana por calles"**: una sola consulta `pgr_withPoints` *uno a muchos* calcula el tiempo
   real hasta las 6 zonas más cercanas en línea recta y elige la de menor tiempo.

Todos los valores que llegan a SQL van parametrizados (`$1…$4`) o son números validados. Si falta la
extensión o la tabla, la API responde 503 con el mensaje "ejecute crear_esquema.sh".

---

## 3. Cómo usarlo

1. Inicie la API (`cd backend && npm start`), abra `http://localhost:3000` e inicie sesión. El módulo está
   protegido para invitados.
2. Botón 🧭 **Rutas** de la barra lateral:
   - **Modo**: a pie, bicicleta o carro (al cambiarlo se recalcula la ruta).
   - **Origen (A)**: 📍 *Mi ubicación* (GPS) o 🖱️ *En el mapa* (clic en cualquier punto o en una zona WiFi).
   - **Destino (B)**: lista de las 56 zonas WiFi, 🖱️ *Otro punto en el mapa*, o el botón **🧭 Cómo llegar**
     de la ventana de una zona.
   - **⚡ Ir a la zona WiFi más cercana por calles**.
3. Los marcadores **A** y **B** se pueden **arrastrar**: la ruta se recalcula al soltarlos.
4. Al hacer clic en una indicación, el mapa va a ese punto.

### Resultado en el panel

| Bloque | Origen del dato |
|---|---|
| Distancia y tiempo estimado | pgRouting (`pgr_withPoints`, costo en segundos) |
| Distancia en línea recta e **índice de rodeo** (ruta ÷ línea recta) | PostGIS `ST_Distance(geography)` |
| Barrios que atraviesa (en orden, con metros en cada uno) y comunas | PostGIS `ST_Intersection` + `ST_Length(geography)`, orden con `ST_LineLocatePoint` |
| Zonas WiFi en el camino (a 150 m o menos de la ruta) | PostGIS `ST_DWithin(geography)` |
| Verificación de la longitud | pgRouting frente a PostGIS `ST_Length(geography)` y Turf.js `turf.length` |
| Indicaciones paso a paso | Generadas en la API a partir de los tramos |
| Comparación de candidatas (solo "más cercana") | KNN de PostGIS (`<->`) + `pgr_withPoints` uno a muchos |

En el mapa aparecen:

- La ruta coloreada según el modo, con borde blanco.
- La línea recta punteada, para comparar.
- Tramos punteados cuando el punto elegido está lejos de la vía.
- La zona de destino y las zonas en el camino, resaltadas.
- La sección *Ruta (pgRouting)* en la leyenda.

---

## 4. Endpoints

| Método y ruta | Acceso | Cuerpo |
|---|---|---|
| `POST /api/rutas` | JWT | `{ origen: { lat, lng }, zona: id, modo }` o `{ origen, destino: { lat, lng }, modo }` |
| `POST /api/rutas/cercana` | JWT | `{ origen: { lat, lng }, modo }` |
| `GET /api/config` | Público | `rutas: { configurado, motor, modos }` |

`modo` = `pie`, `bici` o `carro`. Respuesta:

```json
{
  "operacion": "ruta", "modo": "pie", "motor": "pgRouting",
  "origen":  { "lat": 7.1193, "lng": -73.1227, "ajustado": { "lat": ..., "lng": ..., "distancia_m": 1 } },
  "destino": { "id": 25, "nombre": "Parque Bolívar", "direccion": "...", "lat": ..., "lng": ..., "ajustado": { ... } },
  "distancia_m": 414, "duracion_s": 331,
  "longitud_postgis_m": 414, "linea_recta_m": 326, "origen_en_municipio": true,
  "barrios": [{ "id": ..., "nombre": "CENTRO", "metros": 140 }, ...],
  "comunas": [{ "cod_comuna": "15", "nombre": "Comuna Centro", "metros": ... }, ...],
  "zonas_en_camino": [{ "id": ..., "nombre": "...", "lat": ..., "lng": ..., "distancia_m": 80 }],
  "pasos": [{ "instruccion": "Gire a la derecha hacia Carrera 22", "distancia_m": 82, "duracion_s": 65, "lat": ..., "lng": ... }],
  "geometria": { "type": "LineString", "coordinates": [[lng, lat], ...] },
  "fuente": "Motor propio pgRouting sobre ViasBucaramanga4326 (OpenStreetMap)"
}
```

`/rutas/cercana` añade `candidatas` (línea recta, distancia por calles y tiempo de cada una) y
`mas_cercana_linea_recta`.

**Errores:**

| Código | Causa |
|---|---|
| 400 | Coordenadas fuera de Bucaramanga, falta el origen o el destino, zona inexistente, modo no disponible, origen igual al destino |
| 401 | Sin sesión |
| 422 | No hay ruta, o el punto está a más de 1 km de una vía del modo |
| 503 | Falta la extensión pgRouting o la tabla `red_vial` |

Cada ruta calculada se guarda como evento `ruta` en la tabla **REPORTE**, con la línea del trayecto como
geometría (ver [09_usuarios_y_reportes.md](09_usuarios_y_reportes.md)).

Archivos:

- `database/schema/03_red_vial_rutas.sql`
- `backend/src/services/rutas.pgrouting.js`
- `backend/src/services/rutas.service.js`
- `backend/src/routes/index.js`
- `frontend/js/app.js` (sección *Rutas por la red vial*)

---

## 5. Pruebas realizadas

| Prueba | Resultado |
|---|---|
| Centro → Parque Bolívar (zona 25) | Carro 773 m; a pie 414 m · 5,5 min; bici 439 m. Coincide con OSRM (773 / 415 / 438 m) |
| Longitud pgRouting frente a PostGIS y Turf | Se muestra en la tabla de verificación del panel |
| Más cercana por calles | Elige *Cuadra Play* (1 248 m por calles) aunque la más cercana en línea recta es *Parque Calle 52* |
| Destino como punto libre, arrastre de marcadores, cambio de modo | Correcto |
| Validaciones | 400 en los casos inválidos; 401 sin token |
| Rendimiento | Suite completa de pruebas de rutas en ≈ 1,6 s |

> Las indicaciones a pie a veces dicen "el andén o sendero peatonal": en OpenStreetMap muchos andenes no
> tienen nombre. Los tiempos son estimados por tipo de vía y no consideran el tráfico ni la pendiente.

---

## 6. Requisitos

- PostgreSQL con **PostGIS** y **pgRouting 3.x/4.x**. En Windows se instalan juntos con el *PostGIS Bundle*
  de Stack Builder. En Linux: paquete `postgresql-XX-pgrouting`. En la nube, la mayoría de servicios
  administrados (Amazon RDS, Azure, Supabase…) permiten `CREATE EXTENSION pgrouting`.
- Ejecutar `database/scripts/crear_esquema.sh` (o `.ps1`), que crea la extensión y el grafo.

## 7. Alternativa: OSRM (opcional)

Con `RUTAS_MOTOR=osrm` en `backend/.env` la API usa servidores OSRM (`OSRM_URL[_PIE|_BICI]` y
`OSRM_PROFILE[_PIE|_BICI]`). Los valores de `.env.example` son servidores **públicos de demostración**
(proyecto OSRM y FOSSGIS): uso limitado, sin garantía de disponibilidad. En ese modo los análisis de PostGIS
siguen siendo los mismos y la respuesta tiene el mismo formato.
