# Reporte de geocodificación — zonas WiFi de Bucaramanga

Generado: 2026-12-02T10:35:47.286Z
Fuente: Alcaldía de Bucaramanga - Oficina Asesora TIC, "BGA +conectada" (PDF) — https://www.bucaramanga.gov.co/atencion-y-servicios-a-la-ciudadania/zonas-wifi/
Geocodificación: OpenStreetMap (Nominatim + Overpass) · © OpenStreetMap contributors (ODbL 1.0)

> Esta capa representa **ubicaciones puntuales**, no áreas de cobertura WiFi.

## Resumen

| Concepto | Cantidad |
|---|---|
| Registros extraídos de la fuente | 80 |
| Verificados | 18 |
| Aproximados | 38 |
| Pendientes (sin coordenadas) | 24 |
| **Con coordenadas (verificados + aproximados)** | **56** |
| Mínimo exigido por la rúbrica | 50 |

GeoPackage: generado. Peticiones de red en esta ejecución: 0 (el resto desde caché).

## Validaciones

| Validación | Resultado |
|---|---|
| Identificadores únicos | ✅ Cumple |
| Sin coordenadas nulas en verificados/aproximados | ✅ Cumple |
| Pendientes sin coordenadas | ✅ Cumple |
| Todos los puntos dentro del municipio de Bucaramanga | ✅ Cumple |
| Direcciones repetidas en la fuente | 29 y 47; 62 y 76 |
| Puntos a menos de 30 m entre sí | Ninguno |

## Criterios

- **verificado**: el lugar encontrado por nombre en OSM y el cruce de la dirección coinciden a ≤ 150 m, o hay corrección manual.
- **aproximado**: un solo método dio resultado, o ambos difieren entre 150 y 400 m.
- **pendiente**: sin resultado, conflicto > 400 m o fuera del municipio. No se le asignan coordenadas.

## Pendientes (24)

| ID | Nombre | Dirección | Estado | Método | Observaciones |
|---|---|---|---|---|---|
| 1 | Centro de Salud Colorados | KMS Transversal Av. 52 | pendiente | sin_resultado | Dirección sin número de placa | Dirección sin cruce de vías interpretable |
| 2 | Campo Madrid Betania | Cra. 10 # MZ B-60 | pendiente | sin_resultado | Placa en formato de manzana (MZ B-60) | Dirección sin cruce de vías interpretable |
| 3 | Centro Recreativo El Norte | Cra. 8A # 12N | pendiente | sin_resultado | Las vías de la dirección no se cruzan en OSM (separadas > 120 m) |
| 7 | Parque Café Madrid Norte | Cra. 8A | pendiente | sin_resultado | Dirección sin cruce ni placa | Dirección sin cruce de vías interpretable |
| 9 | Parque Claveriano Norte | Cra. 15 # Av. Libertador | pendiente | sin_resultado | Vía de cruce no encontrada en OSM |
| 10 | Cancha Los Cósmos Villa Rosa - Fundación Cordero | Cra. 18B # 15N-16 | pendiente | sin_resultado | Las vías de la dirección no se cruzan en OSM (separadas > 120 m) |
| 11 | Cancha Villa Rosa | Cl. 18A # 18C | pendiente | sin_resultado | Vía de cruce no encontrada en OSM |
| 12 | Transición IV | Cl. 2 # 22B-93 | pendiente | inconsistencia_barrio | Dirección ubicada en el barrio "La Independencia" y no en "Transición IV": se descarta |
| 13 | Cancha de Fútbol La Bombonera Norte | Av. Libertador # Cl. 3 N | pendiente | sin_resultado | Vía principal no encontrada en OSM (av libertador) |
| 14 | Cancha Sintética Esperanza III | Cl. 3 N # Cra. 22 | pendiente | inconsistencia_barrio | Dirección ubicada en el barrio "La Independencia" y no en "Esperanza III": se descarta |
| 15 | Parque San Cristóbal Norte | Cl. 2 # Cra. 22B | pendiente | inconsistencia_barrio | Dirección ubicada en el barrio "La Independencia" y no en "San Cristóbal": se descarta |
| 16 | Parque Kiosko Esperanza I | Cra. 8N # 23A-3 | pendiente | sin_resultado | Vía principal no encontrada en OSM (cra 8n) |
| 27 | Parque del Agua | Cl. 32 # 30A-51 | pendiente | conflicto | Conflicto: lugar OSM y dirección difieren 729 m |
| 33 | Parque Las Américas | Cra. 33 # 38 | pendiente | conflicto | Conflicto: lugar OSM y dirección difieren 581 m |
| 34 | Altísimo de Morrorico | Cra. 50 # 24-20 | pendiente | sin_resultado | Las vías de la dirección no se cruzan en OSM (separadas > 120 m) |
| 38 | Parque Principal La Joya | Cl. 35 # 5-93 | pendiente | inconsistencia_barrio | Solo en el PDF (no aparece en la web) | Cruce virtual: las vías no se tocan en OSM | Dirección ubicada en el barrio "Alfonso López" y no en "La Joya": se descarta |
| 39 | Centro Recreativo La Joya | Cl. 13 # 25-55 | pendiente | inconsistencia_barrio | Solo en el PDF (no aparece en la web) | A 2496 m del centro del barrio indicado | Dirección ubicada en el barrio "Universidad" y no en "Alfonso López": se descarta |
| 43 | Paseo del Comercio 2 | Cl. 35 # 16-32 | pendiente | sin_resultado | El cruce de vías cae fuera del municipio |
| 46 | Parque Santander | Cra. 11 # 34-52 | pendiente | conflicto | Conflicto: lugar OSM y dirección difieren 817 m |
| 47 | Plazoleta de la Democracia | Cra. 41 # 21-9 | pendiente | sin_resultado | Barrio vacío en la fuente; misma dirección que el punto 29 | Las vías de la dirección no se cruzan en OSM (separadas > 120 m) |
| 58 | Caminódromo San Miguel | Cra. 15 # 59-61 | pendiente | sin_resultado | El cruce de vías cae fuera del municipio |
| 61 | Patinódromo Roberto García Peña | Diag. 14A # 59A-25 | pendiente | sin_resultado | Vía principal no encontrada en OSM (diag 14a) |
| 66 | Centro Recreativo El Mutis | Cl. 58 # 1W-102 | pendiente | inconsistencia_barrio | Solo en el PDF; barrio 'Álvarez' no coincide con el sector Mutis | A 3783 m del centro del barrio indicado | Dirección ubicada en el barrio "Mutis" y no en "Álvarez": se descarta |
| 76 | Diamante 2 | Cl. 55 # 14 | pendiente | inconsistencia_barrio | Misma dirección que el punto 62; posible error en la fuente | Dirección ubicada en el barrio "Aeropuerto" y no en "Diamante 2": se descarta |

## Aproximados (38)

| ID | Nombre | Dirección | Estado | Método | Observaciones |
|---|---|---|---|---|---|
| 4 | Plaza de Mercado Alberto Rueda Norte | Cl. 17 N # 14 | aproximado | direccion_cruce |  |
| 5 | Cancha Kennedy Norte | Cra. 10 # Cl. 16N | aproximado | direccion_cruce |  |
| 6 | Cancha María Paz Norte | Cra. 5 # Cl. 17 | aproximado | direccion_cruce |  |
| 8 | Cancha El Tejar Norte | Cl. 19 # Cra. 10 | aproximado | direccion_cruce |  |
| 17 | San Francisco - Zona del Calzado | Cl. 19 # 22-2 | aproximado | direccion_placa |  |
| 19 | Colegio Tecnológico | Cl. 10 # 28-77 | aproximado | direccion_placa |  |
| 20 | Estadio Alfonso López | Cra. 30 # 12-24 | aproximado | direccion_placa |  |
| 22 | Glorieta Parque San Francisco | Bvr. Santander # 20-22 | aproximado | direccion_placa |  |
| 24 | Glorieta Caballo Simón Bolívar | Cra. 27 # Cl. 10 | aproximado | direccion_cruce |  |
| 28 | Centro Recreativo Las Américas | Cl. 35 # 42-14 | aproximado | direccion_cruce |  |
| 29 | Parque Bosque Encantado | Cra. 41 # 21-9 | aproximado | lugar_osm | Misma dirección que el punto 47 | Las vías de la dirección no se cruzan en OSM (separadas > 120 m) |
| 30 | Glorieta Estadio Alfonso López | Cl. 14 # 34-45 | aproximado | direccion_placa | El PDF dice 'Glorieta Estadio Alfonso López'; la web dice 'Glorieta Estadio Américo Montanini' |
| 35 | Canchas La Quebrada | Cra. 51 # 32 | aproximado | direccion_cruce | El PDF dice barrio 'Albania'; la web dice 'Albaniarez' |
| 36 | Barrio Gaitán | Cl. 16 # 9-91 | aproximado | direccion_placa | Solo en el PDF (no aparece en la web) |
| 40 | Centro de Salud La Joya | Cl. 41 # 4-52 | aproximado | direccion_placa | Solo en el PDF (no aparece en la web) |
| 41 | Parque Múltiple Campo Hermoso | Cl. 47 # 12OE-32 | aproximado | direccion_cruce | Solo en el PDF (no aparece en la web) | Cruce virtual: las vías no se tocan en OSM |
| 42 | Parque de la Vida | Cl. 45 # 1-73 | aproximado | lugar_osm+direccion | Solo en el PDF (no aparece en la web) | Lugar y dirección difieren 301 m |
| 45 | Paseo del Comercio 1 | Cl. 35 # 12 | aproximado | direccion_cruce | Cruce virtual: las vías no se tocan en OSM |
| 52 | Parque Calle 52 | Cl. 52A # 33 esquina | aproximado | direccion_cruce |  |
| 53 | Cuadra Play | Cra. 34 # 48-13 | aproximado | direccion_placa |  |
| 56 | Parque Los Leones | Cl. 47 # 4 | aproximado | lugar_osm | El cruce de vías cae fuera del municipio |
| 57 | Centro Recreativo La Victoria | Cra. 18 # 67-2 | aproximado | direccion_placa |  |
| 59 | Parque y Plaza La Concordia | Cra. 21 # 50-10 | aproximado | direccion_placa |  |
| 60 | Parque La Ceiba | Cra. 17 # 64-05 | aproximado | lugar_osm+direccion | Lugar y dirección difieren 344 m |
| 62 | Calle de los Estudiantes | Cl. 55 # 14 | aproximado | direccion_cruce | Misma dirección que el punto 76 |
| 63 | Parque de los Sueños | Cl. 56 & Diag. 14A | aproximado | lugar_osm | Vía de cruce no encontrada en OSM |
| 64 | Parque Ciudad Bolívar | Cl. 64 # 10E | aproximado | lugar_osm | Las vías de la dirección no se cruzan en OSM (separadas > 120 m) |
| 65 | Parque Las Cigarras | Av. Bucarosa # Cl. 60 | aproximado | lugar_osm | Solo en el PDF (no aparece en la web) | Vía principal no encontrada en OSM (av bucarosa) |
| 67 | Parque Estoraques | Cra. 43 # 58A-33 | aproximado | lugar_osm | Solo en el PDF (no aparece en la web) | Las vías de la dirección no se cruzan en OSM (separadas > 120 m) |
| 68 | Cancha Barrio Manzanares | Cl. 60 # 19W | aproximado | direccion_cruce | Solo en el PDF (no aparece en la web) |
| 71 | Parque Los Canelos | Cra. 8 # 63-02 | aproximado | lugar_osm | Solo en el PDF (no aparece en la web) | Las vías de la dirección no se cruzan en OSM (separadas > 120 m) |
| 72 | Cancha Pablo VI | Cra. 11 # 67-50 | aproximado | direccion_placa | Solo en el PDF (no aparece en la web) |
| 73 | San Martín - Parque Extremo | Cra. 27A # 28 | aproximado | lugar_osm | Dirección de tipo centro para un punto clasificado en la Zona Sur | Las vías de la dirección no se cruzan en OSM (separadas > 120 m) |
| 74 | Cancha Diamante 1 | Cl. 105 # 30-40 | aproximado | direccion_placa |  |
| 77 | Parque Caminódromo Fontana Real | Cl. 98 # 18-04 | aproximado | direccion_placa |  |
| 78 | Parque Cristal Alto | Cra. 19A # 12-3 | aproximado | lugar_osm | Las vías de la dirección no se cruzan en OSM (separadas > 120 m) |
| 79 | Terminal de Transportes de Bucaramanga | Transv. Metropolitana | aproximado | lugar_osm | Dirección sin número de placa; barrio vacío en la fuente | Dirección sin cruce de vías interpretable |
| 80 | Monumento a la Hormiga - Neomundo | Transv. 93 - Viaducto La Flora | aproximado | lugar_osm | Dirección sin número de placa | Dirección sin cruce de vías interpretable |

## Verificados (18)

| ID | Nombre | Dirección | Estado | Método | Observaciones |
|---|---|---|---|---|---|
| 18 | Colegio Santander | Cl. 9 # 25-103 | verificado | lugar_osm+direccion |  |
| 21 | Parque Cristo Rey | Cl. 10 # 17-18 | verificado | lugar_osm+direccion |  |
| 23 | Plaza de Mercado San Francisco | Cl. 12 # Cra. 22 esquina | verificado | lugar_osm+direccion |  |
| 25 | Parque Bolívar | Cra. 23 # 37-1 | verificado | lugar_osm+direccion |  |
| 26 | Parque de los Niños | Cl. 31 # 26 | verificado | lugar_osm+direccion |  |
| 31 | Parque Antonia Santos | Cra. 22 # 31 | verificado | lugar_osm+direccion |  |
| 32 | Plaza de Mercado Guarín | Cra. 33 # 32 | verificado | lugar_osm+direccion |  |
| 37 | Parque Girardot | Cra. 6 # 24-50 | verificado | lugar_osm+direccion | Solo en el PDF (no aparece en la web) |
| 44 | Parque Centenario | Cl. 31 # 18-2 | verificado | lugar_osm+direccion |  |
| 48 | Parque García Rovira | Cra. 11 # 35 | verificado | lugar_osm+direccion | A 2227 m del centro del barrio indicado |
| 49 | Parque Romero | Cl. 45 # 12 | verificado | lugar_osm+direccion |  |
| 50 | Parque Turbay | Cra. 27A # 49-39 | verificado | lugar_osm+direccion |  |
| 51 | Parque Las Mercedes | Cra. 28 # 63 | verificado | lugar_osm+direccion |  |
| 54 | Parque Las Palmas | Cra. 29 # 44-74 | verificado | lugar_osm+direccion |  |
| 55 | Parque San Pío | Cra. 33 # 45 | verificado | lugar_osm+direccion |  |
| 69 | Parque Monterredondo | Cl. 65 # 10W | verificado | lugar_osm+direccion | Solo en el PDF (no aparece en la web) |
| 70 | Parque Las Ardillas | Cra. 3W # 62 | verificado | lugar_osm+direccion | Solo en el PDF (no aparece en la web) |
| 75 | Parque Fontana | Cra. 18 # 98-01 | verificado | lugar_osm+direccion |  |

## Cómo corregir

1. Abrir `wifi_bucaramanga.gpkg` en QGIS sobre OpenStreetMap o imagen satelital.
2. Ubicar el lugar real y copiar sus coordenadas (EPSG:4326).
3. Agregar una fila en `database/scripts/geocodificacion/correcciones_manuales.csv`.
4. Volver a ejecutar el script (usa la caché, no repite consultas).
