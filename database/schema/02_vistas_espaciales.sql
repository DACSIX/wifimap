-- =============================================================
--  WiFiMap Bucaramanga · 02 — Vistas espaciales
--  Enriquecen las capas de QGIS mediante relaciones espaciales,
--  SIN copiar geometrías ni duplicar datos. Idempotente.
--
--  Distancias y áreas en metros: se calculan con ::geography
--  (las capas están en EPSG:4326, en grados).
-- =============================================================

-- -------------------------------------------------------------
-- v_zonas_wifi: cada zona WiFi con su barrio y comuna oficiales.
-- El barrio y la comuna se obtienen por ubicación (no por el texto de la fuente):
-- polígono que contiene el punto o, si cae en un hueco entre polígonos, el más cercano.
-- -------------------------------------------------------------
DROP VIEW IF EXISTS public.v_zonas_wifi;
CREATE VIEW public.v_zonas_wifi AS
SELECT
  w.id                                  AS id,
  w.id_fuente,
  w.nombre,
  w.direccion,
  w.zona,
  w.barrio                              AS barrio_fuente,
  b.nombre_bar                          AS barrio,
  b.dentro                              AS dentro_de_barrio,
  b.dist_m                              AS dist_barrio_m,
  c.cod_comuna,
  c.nombre_com                          AS comuna,
  w.estado_geo                          AS estado_geocodificacion,
  w.metodo_geo                          AS metodo_geocodificacion,
  w.precision_                          AS precision_m,
  w.fuente,
  w.url_fuente,
  w.fecha_cons                          AS fecha_consulta,
  round(ST_Y(w.geom)::numeric, 6)       AS latitud,
  round(ST_X(w.geom)::numeric, 6)       AS longitud,
  w.geom
FROM public."ZonasWifi4326" w
LEFT JOIN LATERAL (
  SELECT bb.nombre_bar,
         ST_Intersects(bb.geom, w.geom)                                AS dentro,
         round(ST_Distance(bb.geom::geography, w.geom::geography))::int AS dist_m
    FROM public."BarriosBucaramanga4326" bb
   ORDER BY bb.geom <-> w.geom
   LIMIT 1
) b ON true
LEFT JOIN LATERAL (
  SELECT cc.cod_comuna, cc.nombre_com
    FROM public."ComunasBucaramanga4326" cc
   ORDER BY cc.geom <-> w.geom
   LIMIT 1
) c ON true;

COMMENT ON VIEW public.v_zonas_wifi IS
  'Zonas WiFi (puntos) con barrio y comuna asignados por relación espacial. Fuente de la capa GeoJSON de la API.';

-- -------------------------------------------------------------
-- v_wifi_por_comuna: intersección comunas x zonas WiFi.
-- Número de zonas, población y zonas por cada 10 000 habitantes.
-- Útil para un mapa coroplético y para el análisis de intersección.
-- -------------------------------------------------------------
DROP VIEW IF EXISTS public.v_wifi_por_comuna;
CREATE VIEW public.v_wifi_por_comuna AS
SELECT
  c.cod_comuna,
  c.nombre_com                                                   AS comuna,
  c.personas_s::int                                              AS poblacion,
  round((ST_Area(c.geom::geography) / 1e6)::numeric, 2)          AS area_km2,
  count(w.id)::int                                               AS num_zonas,
  CASE WHEN c.personas_s > 0
       THEN round((count(w.id) * 10000.0 / c.personas_s)::numeric, 2) END AS zonas_por_10k_hab,
  c.geom
FROM public."ComunasBucaramanga4326" c
LEFT JOIN public."ZonasWifi4326" w ON ST_Intersects(c.geom, w.geom)
GROUP BY c.cod_comuna, c.nombre_com, c.personas_s, c.geom;

COMMENT ON VIEW public.v_wifi_por_comuna IS
  'Conteo de zonas WiFi por comuna (intersección espacial) e indicador por población.';

-- -------------------------------------------------------------
-- v_barrios_acceso_wifi: distancia de cada barrio a la zona WiFi más cercana.
-- Mide ACCESIBILIDAD (distancia a un punto de acceso público),
-- no cobertura de señal.
-- -------------------------------------------------------------
DROP VIEW IF EXISTS public.v_barrios_acceso_wifi;
CREATE VIEW public.v_barrios_acceso_wifi AS
SELECT
  b.id,
  b.nombre_bar                                                   AS barrio,
  b.cod_comuna,
  round((ST_Area(b.geom::geography) / 1e4)::numeric, 2)          AS area_ha,
  (SELECT count(*) FROM public."ZonasWifi4326" w2 WHERE ST_Intersects(b.geom, w2.geom))::int AS zonas_en_barrio,
  n.nombre                                                       AS zona_mas_cercana,
  n.dist_m                                                       AS dist_zona_mas_cercana_m,
  CASE
    WHEN n.dist_m = 0    THEN 'Con zona WiFi'
    WHEN n.dist_m <= 500 THEN 'A 500 m o menos'
    WHEN n.dist_m <= 1000 THEN 'Entre 500 m y 1 km'
    ELSE 'A más de 1 km'
  END                                                            AS acceso,
  b.geom
FROM public."BarriosBucaramanga4326" b
LEFT JOIN LATERAL (
  SELECT w.nombre, round(ST_Distance(b.geom::geography, w.geom::geography))::int AS dist_m
    FROM public."ZonasWifi4326" w
   ORDER BY w.geom <-> b.geom
   LIMIT 1
) n ON true;

COMMENT ON VIEW public.v_barrios_acceso_wifi IS
  'Accesibilidad: distancia desde cada barrio a la zona WiFi pública más cercana (no representa cobertura de señal).';
