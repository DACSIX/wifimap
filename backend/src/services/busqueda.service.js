// Búsqueda unificada de elementos geográficos y ficha de cada elemento.
//   Tipos: wifi (zonas WiFi), barrio, comuna, via (vías agrupadas por nombre)
const env = require('../config/env');
const db = require('../config/db');
const wifi = require('./wifi.service');
const { normalizar, sqlNorm, texto } = require('../utils/texto');

const S = env.schema;
const T = (clave) => db.tabla(clave);
const POR_TIPO = 6;

// Caja envolvente [oeste, sur, este, norte] de una geometría o agregado
const BBOX = (g) => `ARRAY[ST_XMin(${g}), ST_YMin(${g}), ST_XMax(${g}), ST_YMax(${g})]`;

async function buscar(q) {
  const t = texto(q, 60);
  if (!t || normalizar(t).length < 2) return { q: t, total: 0, resultados: [] };
  const contiene = `%${normalizar(t)}%`;
  const empieza = `${normalizar(t)}%`;
  const { rows } = await db.query(
    `(SELECT 'wifi' AS tipo, id::text AS id, nombre, concat_ws(' · ', direccion, comuna) AS detalle,
             ST_Y(geom) AS lat, ST_X(geom) AS lng, NULL::float8[] AS bbox, ${sqlNorm('nombre')} LIKE $2 AS prefijo
        FROM "${S}".v_zonas_wifi
       WHERE ${sqlNorm('nombre')} LIKE $1 OR ${sqlNorm('direccion')} LIKE $1 OR ${sqlNorm('barrio_fuente')} LIKE $1
       ORDER BY prefijo DESC, nombre LIMIT ${POR_TIPO})
     UNION ALL
     (SELECT 'barrio', b.id::text, b.nombre_bar, 'Barrio · comuna ' || b.cod_comuna,
             ST_Y(ST_PointOnSurface(b.geom)), ST_X(ST_PointOnSurface(b.geom)), ${BBOX('b.geom')}, ${sqlNorm('b.nombre_bar')} LIKE $2
        FROM ${T('barrios')} b
       WHERE ${sqlNorm('b.nombre_bar')} LIKE $1
       ORDER BY 8 DESC, length(b.nombre_bar), b.nombre_bar LIMIT ${POR_TIPO})
     UNION ALL
     (SELECT 'comuna', c.cod_comuna, c.nombre_com, 'Comuna ' || c.cod_comuna || ' · ' || to_char(c.personas_s, 'FM999G999') || ' hab.',
             ST_Y(ST_PointOnSurface(c.geom)), ST_X(ST_PointOnSurface(c.geom)), ${BBOX('c.geom')}, ${sqlNorm('c.nombre_com')} LIKE $2
        FROM ${T('comunas')} c
       WHERE ${sqlNorm('c.nombre_com')} LIKE $1 OR c.cod_comuna = $3
       ORDER BY 8 DESC, c.nombre_com LIMIT ${POR_TIPO})
     UNION ALL
     (SELECT 'via', v.name, v.name, 'Vía · ' || string_agg(DISTINCT v.highway, ', '),
             ST_Y(ST_Centroid(ST_Collect(v.geom))), ST_X(ST_Centroid(ST_Collect(v.geom))), ${BBOX('ST_Extent(v.geom)')}, ${sqlNorm('v.name')} LIKE $2
        FROM ${T('vias')} v
       WHERE v.name IS NOT NULL AND ${sqlNorm('v.name')} LIKE $1
       GROUP BY v.name
       ORDER BY 8 DESC, length(v.name), v.name LIMIT ${POR_TIPO})`,
    [contiene, empieza, t]
  );
  const resultados = rows.map(({ prefijo, ...r }) => r);
  return { q: t, total: resultados.length, resultados };
}

// ---------- Ficha de un elemento (Feature GeoJSON con atributos y relaciones espaciales) ----------
async function fichaBarrio(id) {
  const n = Number.parseInt(id, 10);
  if (!Number.isInteger(n)) return null;
  const { rows } = await db.query(
    `SELECT json_build_object('type', 'Feature', 'id', b.id,
              'geometry', ST_AsGeoJSON(b.geom, 6)::json,
              'properties', json_build_object(
                'tipo', 'barrio', 'id', b.id, 'nombre', b.nombre_bar, 'cod_comuna', b.cod_comuna,
                'comuna', (SELECT c.nombre_com FROM ${T('comunas')} c ORDER BY c.geom <-> ST_PointOnSurface(b.geom) LIMIT 1),
                'area_ha', a.area_ha, 'zonas_en_barrio', a.zonas_en_barrio,
                'zona_mas_cercana', a.zona_mas_cercana, 'dist_zona_mas_cercana_m', a.dist_zona_mas_cercana_m,
                'acceso', a.acceso,
                'zonas', (SELECT coalesce(json_agg(json_build_object('id', w.id::int, 'nombre', w.nombre) ORDER BY w.nombre), '[]')
                            FROM ${T('wifi')} w WHERE ST_Intersects(b.geom, w.geom)))) AS f
       FROM ${T('barrios')} b
       JOIN "${S}".v_barrios_acceso_wifi a ON a.id = b.id
      WHERE b.id = $1`,
    [n]
  );
  return rows[0] ? rows[0].f : null;
}

async function fichaComuna(cod) {
  const c = texto(cod, 5);
  if (!c) return null;
  const { rows } = await db.query(
    `SELECT json_build_object('type', 'Feature', 'id', v.cod_comuna,
              'geometry', ST_AsGeoJSON(v.geom, 6)::json,
              'properties', json_build_object(
                'tipo', 'comuna', 'id', v.cod_comuna, 'nombre', v.comuna, 'cod_comuna', v.cod_comuna,
                'poblacion', v.poblacion, 'area_km2', v.area_km2, 'num_zonas', v.num_zonas,
                'zonas_por_10k_hab', v.zonas_por_10k_hab,
                'num_barrios', (SELECT count(*) FROM ${T('barrios')} b WHERE ST_Intersects(v.geom, ST_PointOnSurface(b.geom)))::int,
                'zonas', (SELECT coalesce(json_agg(json_build_object('id', w.id::int, 'nombre', w.nombre) ORDER BY w.nombre), '[]')
                            FROM ${T('wifi')} w WHERE ST_Intersects(v.geom, w.geom)))) AS f
       FROM "${S}".v_wifi_por_comuna v
      WHERE v.cod_comuna = $1`,
    [c]
  );
  return rows[0] ? rows[0].f : null;
}

// Una vía es el conjunto de tramos con el mismo nombre
async function fichaVia(nombre, radioZonas = 150) {
  const n = texto(nombre, 120);
  if (!n) return null;
  const { rows } = await db.query(
    `WITH v AS (SELECT ST_Collect(geom) AS g, string_agg(DISTINCT highway, ', ') AS tipos, count(*)::int AS tramos,
                       round(sum(ST_Length(geom::geography)))::int AS longitud_m
                  FROM ${T('vias')} WHERE name = $1)
     SELECT CASE WHEN v.g IS NULL THEN NULL ELSE json_build_object('type', 'Feature', 'id', $1::text,
              'geometry', ST_AsGeoJSON(v.g, 6)::json,
              'properties', json_build_object(
                'tipo', 'via', 'id', $1::text, 'nombre', $1::text, 'clases', v.tipos, 'tramos', v.tramos,
                'longitud_m', v.longitud_m, 'radio_zonas_m', $2::int,
                'zonas', (SELECT coalesce(json_agg(json_build_object('id', w.id::int, 'nombre', w.nombre,
                                    'distancia_m', round(ST_Distance(w.geom::geography, v.g::geography))::int) ORDER BY w.nombre), '[]')
                            FROM ${T('wifi')} w WHERE ST_DWithin(w.geom::geography, v.g::geography, $2)))) END AS f
       FROM v`,
    [n, radioZonas]
  );
  return rows[0] ? rows[0].f : null;
}

async function ficha(tipo, id) {
  switch (tipo) {
    case 'wifi': {
      const f = await wifi.obtener(id);
      if (f) f.properties.tipo = 'wifi';
      return f;
    }
    case 'barrio': return fichaBarrio(id);
    case 'comuna': return fichaComuna(id);
    case 'via': return fichaVia(id);
    default: return undefined;
  }
}

module.exports = { buscar, ficha };
