-- =============================================================
--  WiFiMap Bucaramanga · 03 — Red vial para el motor de rutas propio (pgRouting)
--
--  Construye un grafo enrutable a partir de la capa de vías de OpenStreetMap
--  ("ViasBucaramanga4326"), sin modificarla:
--    red_vial          : tramos entre cruces, con costo en segundos por modo
--                        (pie, bici, carro) y sentido de circulación.
--    red_vial_vertices : nodos del grafo (cruces y extremos).
--
--  Es una tabla DERIVADA (topología): se reconstruye completa cada vez que se
--  ejecuta este script, por ejemplo tras recargar la capa de vías desde QGIS.
--  Requiere la extensión pgRouting (incluida en el paquete PostGIS de Windows).
-- =============================================================
CREATE EXTENSION IF NOT EXISTS pgrouting;

DROP TABLE IF EXISTS public.red_vial_vertices;
DROP TABLE IF EXISTS public.red_vial;
DROP TABLE IF EXISTS pg_temp._lineas, pg_temp._puntos, pg_temp._cortes;

-- 1. Líneas simples de la capa original (se excluyen vías propuestas o en construcción)
CREATE TEMP TABLE _lineas AS
SELECT row_number() OVER () AS lid, d.via_id, d.g
  FROM (SELECT v.id AS via_id, (ST_Dump(ST_Force2D(v.geom))).geom AS g
          FROM public."ViasBucaramanga4326" v
         WHERE v.highway IS NOT NULL
           AND v.highway NOT IN ('proposed', 'construction', 'platform', 'elevator', 'raceway')) d
 WHERE GeometryType(d.g) = 'LINESTRING' AND ST_NPoints(d.g) >= 2;

-- 2. Cruces reales: vértices compartidos por dos o más líneas.
--    En OpenStreetMap las vías conectadas comparten nodo; un puente que pasa por
--    encima de otra vía NO comparte nodo y por eso no se convierte en cruce.
CREATE TEMP TABLE _puntos AS
SELECT lid, (ST_DumpPoints(g)).geom AS p FROM _lineas;

CREATE TEMP TABLE _cortes AS
WITH nodos AS (SELECT p FROM _puntos GROUP BY p HAVING count(DISTINCT lid) > 1)
SELECT pt.lid, ST_Collect(DISTINCT pt.p) AS mp
  FROM _puntos pt JOIN nodos n ON n.p = pt.p
 GROUP BY pt.lid;

-- 3. Tramos: cada línea se corta en sus cruces
CREATE TABLE public.red_vial (
  id            serial PRIMARY KEY,
  via_id        integer NOT NULL,               -- id en "ViasBucaramanga4326"
  nombre        varchar,
  tipo          varchar,                        -- atributo highway de OSM
  oneway        varchar,
  geom          geometry(LineString, 4326) NOT NULL,
  source        bigint,
  target        bigint,
  longitud_m    double precision,
  costo_pie     double precision, costo_pie_rev   double precision,
  costo_bici    double precision, costo_bici_rev  double precision,
  costo_carro   double precision, costo_carro_rev double precision,
  ok_pie        boolean NOT NULL DEFAULT false,  -- usable en el modo y conectado a la red principal
  ok_bici       boolean NOT NULL DEFAULT false,
  ok_carro      boolean NOT NULL DEFAULT false
);

INSERT INTO public.red_vial (via_id, geom)
SELECT l.via_id, s.g
  FROM _lineas l
  LEFT JOIN _cortes c ON c.lid = l.lid
  CROSS JOIN LATERAL (
    SELECT (ST_Dump(CASE WHEN c.mp IS NULL THEN l.g ELSE ST_Split(l.g, c.mp) END)).geom AS g
  ) s
 WHERE GeometryType(s.g) = 'LINESTRING' AND ST_Length(s.g) > 0;

-- 4. Atributos y costos (segundos) por modo; -1 = no permitido en ese sentido
UPDATE public.red_vial r
   SET nombre = nullif(trim(v.name), ''), tipo = v.highway, oneway = v.oneway,
       longitud_m = ST_Length(r.geom::geography)
  FROM public."ViasBucaramanga4326" v
 WHERE v.id = r.via_id;

WITH a AS (
  SELECT r.id, r.longitud_m AS m, v.highway AS t,
         lower(coalesce(v.access, '')) AS acc, lower(coalesce(v.foot, '')) AS foot,
         lower(coalesce(v.bicycle, '')) AS bici, lower(coalesce(v.motorcar, '')) AS car,
         lower(coalesce(v.motor_vehi, '')) AS motor, lower(coalesce(v.oneway_bic, '')) AS ow_bici,
         (lower(coalesce(v.oneway, '')) IN ('yes', 'true', '1')
            OR lower(coalesce(v.junction, '')) IN ('roundabout', 'circular')) AS ow_ida,
         lower(coalesce(v.oneway, '')) = '-1' AS ow_vuelta,
         CASE WHEN v.maxspeed ~ '^\d+$' THEN v.maxspeed::int END AS vmax
    FROM public.red_vial r JOIN public."ViasBucaramanga4326" v ON v.id = r.via_id
),
vel AS (  -- velocidad en m/s por modo (NULL = prohibido)
  SELECT a.*,
    -- A pie: 4,5 km/h; escaleras más lentas
    CASE WHEN t IN ('motorway', 'motorway_link') OR foot = 'no'
              OR (acc IN ('no', 'private') AND foot NOT IN ('yes', 'designated', 'permissive')) THEN NULL
         WHEN t = 'steps' THEN 0.6
         WHEN t = 'ladder' THEN 0.3
         ELSE 1.25 END AS v_pie,
    -- Bicicleta: 15 km/h en vías, 18 en ciclovía, 5 empujando en vías peatonales
    CASE WHEN t IN ('motorway', 'motorway_link', 'steps', 'ladder', 'busway') OR bici = 'no'
              OR (acc IN ('no', 'private') AND bici NOT IN ('yes', 'designated', 'permissive')) THEN NULL
         WHEN t = 'cycleway' OR bici = 'designated' THEN 5.0
         WHEN t IN ('footway', 'pedestrian', 'path', 'corridor', 'bridleway') AND bici <> 'yes' THEN 1.4
         WHEN t IN ('trunk', 'trunk_link') THEN 3.3
         ELSE 4.2 END AS v_bici,
    -- Carro: velocidades urbanas típicas (km/h), limitadas por maxspeed si existe
    --   (least() ignora los NULL: por eso se excluyen antes los tipos de vía no aptos para carro)
    CASE WHEN car = 'no' OR motor = 'no'
              OR (acc IN ('no', 'private') AND car NOT IN ('yes', 'designated', 'permissive'))
              OR t NOT IN ('trunk', 'trunk_link', 'primary', 'primary_link', 'secondary', 'secondary_link',
                           'tertiary', 'tertiary_link', 'unclassified', 'residential', 'living_street',
                           'service', 'track', 'road') THEN NULL
         ELSE least(CASE t WHEN 'trunk' THEN 60 WHEN 'trunk_link' THEN 40 WHEN 'primary' THEN 45
                           WHEN 'primary_link' THEN 30 WHEN 'secondary' THEN 40 WHEN 'secondary_link' THEN 30
                           WHEN 'tertiary' THEN 35 WHEN 'tertiary_link' THEN 25 WHEN 'unclassified' THEN 25
                           WHEN 'residential' THEN 25 WHEN 'living_street' THEN 10 WHEN 'service' THEN 15
                           WHEN 'track' THEN 10 WHEN 'road' THEN 25 END,
                    coalesce(vmax, 999)) / 3.6 END AS v_carro
    FROM a
)
UPDATE public.red_vial r SET
  costo_pie       = CASE WHEN v_pie IS NULL THEN -1 ELSE m / v_pie END,
  costo_pie_rev   = CASE WHEN v_pie IS NULL THEN -1 ELSE m / v_pie END,
  -- La bicicleta respeta el sentido salvo oneway:bicycle=no o cuando se empuja por vía peatonal
  costo_bici      = CASE WHEN v_bici IS NULL OR (ow_vuelta AND ow_bici <> 'no' AND v_bici > 1.4) THEN -1 ELSE m / v_bici END,
  costo_bici_rev  = CASE WHEN v_bici IS NULL OR (ow_ida AND ow_bici <> 'no' AND v_bici > 1.4) THEN -1 ELSE m / v_bici END,
  costo_carro     = CASE WHEN v_carro IS NULL OR ow_vuelta THEN -1 ELSE m / v_carro END,
  costo_carro_rev = CASE WHEN v_carro IS NULL OR ow_ida THEN -1 ELSE m / v_carro END
  FROM vel WHERE vel.id = r.id;

-- 5. Nodos del grafo y sentido de cada tramo (source = inicio de la geometría)
CREATE TABLE public.red_vial_vertices AS
SELECT id, in_edges, out_edges, geom
  FROM pgr_extractVertices('SELECT id, geom FROM public.red_vial ORDER BY id');
ALTER TABLE public.red_vial_vertices ADD PRIMARY KEY (id);

UPDATE public.red_vial e SET source = v.id
  FROM public.red_vial_vertices v, unnest(v.out_edges) AS o(eid) WHERE e.id = o.eid;
UPDATE public.red_vial e SET target = v.id
  FROM public.red_vial_vertices v, unnest(v.in_edges) AS i(eid) WHERE e.id = i.eid;

-- 6. Red principal por modo: se descartan "islas" desconectadas (andenes sueltos,
--    vías internas aisladas) para que el origen y el destino se ajusten a tramos alcanzables
DO $$
DECLARE
  modo text;
BEGIN
  FOREACH modo IN ARRAY ARRAY['pie', 'bici', 'carro'] LOOP
    EXECUTE format($q$
      WITH cc AS (
        SELECT component, node FROM pgr_connectedComponents(
          'SELECT id, source, target, costo_%1$s AS cost, costo_%1$s_rev AS reverse_cost
             FROM public.red_vial WHERE costo_%1$s > 0 OR costo_%1$s_rev > 0')),
      principal AS (SELECT component FROM cc GROUP BY component ORDER BY count(*) DESC LIMIT 1)
      UPDATE public.red_vial r SET ok_%1$s = true
        FROM cc JOIN principal p USING (component)
       WHERE cc.node = r.source AND (r.costo_%1$s > 0 OR r.costo_%1$s_rev > 0)$q$, modo);
  END LOOP;
END $$;

CREATE INDEX red_vial_geom_gix   ON public.red_vial USING gist (geom);
CREATE INDEX red_vial_source_idx ON public.red_vial (source);
CREATE INDEX red_vial_target_idx ON public.red_vial (target);
CREATE INDEX red_vial_vertices_gix ON public.red_vial_vertices USING gist (geom);
ANALYZE public.red_vial;
ANALYZE public.red_vial_vertices;
DROP TABLE IF EXISTS pg_temp._lineas, pg_temp._puntos, pg_temp._cortes;

COMMENT ON TABLE public.red_vial IS
  'Grafo enrutable (pgRouting) derivado de ViasBucaramanga4326: tramos entre cruces con costo en segundos por modo. Se regenera con database/schema/03_red_vial_rutas.sql';
COMMENT ON TABLE public.red_vial_vertices IS 'Nodos del grafo de rutas (pgr_extractVertices)';

-- Resumen
SELECT count(*) AS tramos,
       round(sum(longitud_m) / 1000) AS km,
       count(*) FILTER (WHERE ok_pie)   AS tramos_pie,
       count(*) FILTER (WHERE ok_bici)  AS tramos_bici,
       count(*) FILTER (WHERE ok_carro) AS tramos_carro,
       (SELECT count(*) FROM public.red_vial_vertices) AS nodos
  FROM public.red_vial;
