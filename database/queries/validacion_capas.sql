-- =============================================================
--  WiFiMap Bucaramanga — Validación y depuración de las capas
--  Solo lectura. Ejecutar después de cargar las capas:
--    psql -d wifiBucaramanga -f database/queries/validacion_capas.sql
-- =============================================================

\echo '== 1. Tablas geográficas: tipo, SRID y número de registros'
SELECT g.f_table_name AS tabla, g.type AS tipo, g.srid,
       (xpath('/row/c/text()', query_to_xml(format('SELECT count(*) AS c FROM %I.%I', g.f_table_schema, g.f_table_name), false, true, '')))[1]::text::int AS registros
  FROM geometry_columns g
 WHERE g.f_table_schema = 'public'
 ORDER BY 1;

\echo '== 2. Geometrías inválidas o vacías (debe ser 0 en todas)'
SELECT 'Barrios' AS capa, count(*) FILTER (WHERE NOT ST_IsValid(geom)) AS invalidas, count(*) FILTER (WHERE ST_IsEmpty(geom) OR geom IS NULL) AS vacias FROM public."BarriosBucaramanga4326"
UNION ALL SELECT 'Comunas', count(*) FILTER (WHERE NOT ST_IsValid(geom)), count(*) FILTER (WHERE ST_IsEmpty(geom) OR geom IS NULL) FROM public."ComunasBucaramanga4326"
UNION ALL SELECT 'Limite',  count(*) FILTER (WHERE NOT ST_IsValid(geom)), count(*) FILTER (WHERE ST_IsEmpty(geom) OR geom IS NULL) FROM public."LimiteMunicipal4326"
UNION ALL SELECT 'Vias',    count(*) FILTER (WHERE NOT ST_IsValid(geom)), count(*) FILTER (WHERE ST_IsEmpty(geom) OR geom IS NULL) FROM public."ViasBucaramanga4326"
UNION ALL SELECT 'ZonasWifi', count(*) FILTER (WHERE NOT ST_IsValid(geom)), count(*) FILTER (WHERE ST_IsEmpty(geom) OR geom IS NULL) FROM public."ZonasWifi4326";

\echo '== 3. Zonas WiFi fuera del límite municipal (debe ser 0)'
SELECT w.id, w.nombre
  FROM public."ZonasWifi4326" w
 WHERE NOT EXISTS (SELECT 1 FROM public."LimiteMunicipal4326" l WHERE ST_Intersects(l.geom, w.geom));

\echo '== 4. Identificadores duplicados en zonas WiFi (debe estar vacío)'
SELECT id, count(*) FROM public."ZonasWifi4326" GROUP BY id HAVING count(*) > 1;

\echo '== 5. Zonas WiFi a menos de 30 m entre sí (posibles duplicados)'
SELECT a.id, a.nombre, b.id AS id_2, b.nombre AS nombre_2,
       round(ST_Distance(a.geom::geography, b.geom::geography)) AS metros
  FROM public."ZonasWifi4326" a
  JOIN public."ZonasWifi4326" b ON a.id < b.id AND ST_DWithin(a.geom::geography, b.geom::geography, 30);

\echo '== 6. Barrio de la fuente distinto del barrio por ubicación (sin contar mayúsculas ni tildes)'
SELECT id, nombre, barrio_fuente, barrio, dentro_de_barrio, dist_barrio_m
  FROM public.v_zonas_wifi
 WHERE position(translate(upper(coalesce(barrio_fuente, '')), 'ÁÉÍÓÚÜÑ', 'AEIOUUN')
                IN translate(upper(barrio), 'ÁÉÍÓÚÜÑ', 'AEIOUUN')) = 0
    OR coalesce(barrio_fuente, '') = ''
 ORDER BY id;

\echo '== 7. Depuración (solo si el punto 2 reporta inválidas): reparar geometrías'
\echo '   UPDATE public."BarriosBucaramanga4326" SET geom = ST_Multi(ST_CollectionExtract(ST_MakeValid(geom), 3)) WHERE NOT ST_IsValid(geom);'
