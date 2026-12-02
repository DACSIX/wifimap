// Análisis espacial con PostGIS.
// Las capas están en EPSG:4326 (grados): distancias, buffers y áreas se calculan con
// ::geography para obtener metros reales sobre el elipsoide.
const env = require('../config/env');
const db = require('../config/db');

const S = env.schema;
const T = (clave) => db.tabla(clave);

class ErrorValidacion extends Error {
  constructor(msg) { super(msg); this.status = 400; }
}

// Rango amplio alrededor de Bucaramanga (evita consultas con coordenadas absurdas)
const LIMITES = { latMin: 6.8, latMax: 7.5, lngMin: -73.4, lngMax: -72.8 };

function punto(lat, lng) {
  const la = Number(lat);
  const lo = Number(lng);
  if (!Number.isFinite(la) || !Number.isFinite(lo)) throw new ErrorValidacion('Coordenadas inválidas');
  if (la < LIMITES.latMin || la > LIMITES.latMax || lo < LIMITES.lngMin || lo > LIMITES.lngMax) {
    throw new ErrorValidacion('El punto está fuera del área de Bucaramanga');
  }
  return [lo, la];
}

function radio(r) {
  const v = r === undefined || r === null || r === '' ? env.radioDefecto : Number(r);
  if (!Number.isFinite(v) || v < 50 || v > env.radioMax) throw new ErrorValidacion(`El radio debe estar entre 50 y ${env.radioMax} m`);
  return Math.round(v);
}

// Coordenadas de una zona WiFi por id (para analizar alrededor de una zona)
async function puntoDeZona(id) {
  const n = Number.parseInt(id, 10);
  if (!Number.isInteger(n)) throw new ErrorValidacion('Zona inválida');
  const { rows } = await db.query(`SELECT ST_X(geom) AS lng, ST_Y(geom) AS lat, nombre FROM ${T('wifi')} WHERE id = $1`, [n]);
  if (!rows[0]) throw new ErrorValidacion('Zona WiFi no encontrada');
  return rows[0];
}

// Consultas reutilizadas: zonas, barrios y comunas que intersecan una geometría "g" (CTE)
const ZONAS_EN = (geomSql, puntoSql) => `
  (SELECT coalesce(json_agg(x ORDER BY x.distancia_m NULLS LAST, x.nombre), '[]') FROM (
     SELECT z.id::int, z.nombre, z.direccion, z.comuna, z.estado_geocodificacion AS estado, z.latitud, z.longitud,
            ${puntoSql ? `round(ST_Distance(z.geom::geography, ${puntoSql}::geography))::int` : 'NULL::int'} AS distancia_m
       FROM "${S}".v_zonas_wifi z WHERE ST_Intersects(z.geom, ${geomSql})) x)`;
const BARRIOS_EN = (geomSql) => `
  (SELECT coalesce(json_agg(x ORDER BY x.area_m2 DESC), '[]') FROM (
     SELECT b.id, b.nombre_bar AS nombre,
            round(ST_Area(ST_Intersection(b.geom, ${geomSql})::geography))::int AS area_m2,
            round(100 * ST_Area(ST_Intersection(b.geom, ${geomSql})::geography) / NULLIF(ST_Area(b.geom::geography), 0))::int AS pct_del_barrio,
            ST_AsGeoJSON(ST_SimplifyPreserveTopology(ST_Intersection(b.geom, ${geomSql}), 0.00001), 6)::json AS geometria
       FROM ${T('barrios')} b WHERE ST_Intersects(b.geom, ${geomSql})) x)`;
const COMUNAS_EN = (geomSql) => `
  (SELECT coalesce(json_agg(x ORDER BY x.area_m2 DESC), '[]') FROM (
     SELECT c.cod_comuna, c.nombre_com AS nombre,
            round(ST_Area(ST_Intersection(c.geom, ${geomSql})::geography))::int AS area_m2,
            round(100 * ST_Area(ST_Intersection(c.geom, ${geomSql})::geography) / NULLIF(ST_Area(c.geom::geography), 0))::int AS pct_de_la_comuna
       FROM ${T('comunas')} c WHERE ST_Intersects(c.geom, ${geomSql})) x)`;

// 1. Área de influencia (buffer) alrededor de un punto o de una zona WiFi
async function buffer({ lat, lng, zona, radio: r }) {
  let origen = null;
  if (zona !== undefined && zona !== null && zona !== '') origen = await puntoDeZona(zona);
  const [lo, la] = origen ? [origen.lng, origen.lat] : punto(lat, lng);
  const m = radio(r);
  const { rows } = await db.query(
    `WITH o AS (SELECT ST_SetSRID(ST_MakePoint($1, $2), 4326) AS p),
          buf AS (SELECT ST_Buffer(o.p::geography, $3, 'quad_segs=16')::geometry AS g FROM o)
     SELECT ST_AsGeoJSON(buf.g, 6)::json AS buffer,
            round(ST_Area(buf.g::geography))::int AS area_m2,
            EXISTS (SELECT 1 FROM ${T('limite')} l WHERE ST_Intersects(l.geom, o.p)) AS dentro_municipio,
            ${ZONAS_EN('buf.g', 'o.p')} AS zonas,
            ${BARRIOS_EN('buf.g')} AS barrios,
            ${COMUNAS_EN('buf.g')} AS comunas
       FROM o, buf`,
    [lo, la, m]
  );
  const res = rows[0];
  return {
    operacion: 'buffer',
    origen: { lat: la, lng: lo, zona: origen ? { id: Number(zona), nombre: origen.nombre } : null },
    radio_m: m,
    ...res,
    resumen: { zonas: res.zonas.length, barrios: res.barrios.length, comunas: res.comunas.length },
  };
}

// 2. Proximidad: las N zonas WiFi más cercanas (vecino más cercano con el índice espacial)
async function cercanas({ lat, lng, n }) {
  const [lo, la] = punto(lat, lng);
  const k = Math.min(Math.max(Number.parseInt(n, 10) || 5, 1), 20);
  // El operador <-> ordena por distancia en grados usando el índice GiST; se piden algunas
  // de más y se reordenan por la distancia geodésica real (metros).
  const { rows } = await db.query(
    `WITH o AS (SELECT ST_SetSRID(ST_MakePoint($1, $2), 4326) AS p),
          k AS (SELECT w.id FROM ${T('wifi')} w, o ORDER BY w.geom <-> o.p LIMIT $3 + 5)
     SELECT z.id::int, z.nombre, z.direccion, z.barrio, z.comuna, z.estado_geocodificacion AS estado,
            z.latitud, z.longitud, round(ST_Distance(z.geom::geography, o.p::geography))::int AS distancia_m,
            round(degrees(ST_Azimuth(o.p, z.geom)))::int AS rumbo_grados
       FROM "${S}".v_zonas_wifi z JOIN k ON k.id = z.id, o
      ORDER BY distancia_m
      LIMIT $3`,
    [lo, la, k]
  );
  return { operacion: 'proximidad', origen: { lat: la, lng: lo }, n: k, zonas: rows };
}

// 3. Polígono dibujado: área, perímetro, centroide e intersección con las capas
async function poligono({ geometry }) {
  if (!geometry || !['Polygon', 'MultiPolygon'].includes(geometry.type) || !Array.isArray(geometry.coordinates)) {
    throw new ErrorValidacion('Se esperaba una geometría GeoJSON de tipo Polygon');
  }
  // Cada anillo: al menos 4 posiciones [lng, lat] dentro del área de Bucaramanga; máximo 5000 vértices
  const poligonos = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates;
  let vertices = 0;
  for (const pol of poligonos) {
    if (!Array.isArray(pol) || !pol.length) throw new ErrorValidacion('Polígono vacío');
    for (const anillo of pol) {
      if (!Array.isArray(anillo) || anillo.length < 4) throw new ErrorValidacion('Cada anillo del polígono necesita al menos 4 vértices');
      for (const c of anillo) {
        if (!Array.isArray(c) || c.length < 2) throw new ErrorValidacion('Coordenada inválida en el polígono');
        punto(c[1], c[0]);
      }
      vertices += anillo.length;
    }
  }
  if (vertices > 5000) throw new ErrorValidacion('El polígono tiene demasiados vértices');
  const { rows } = await db.query(
    `WITH dib0 AS (SELECT ST_SetSRID(ST_GeomFromGeoJSON($1), 4326) AS g),
          dib AS (SELECT ST_CollectionExtract(ST_MakeValid(g), 3) AS g FROM dib0)
     SELECT ST_IsValid((SELECT g FROM dib0)) AS valido_original,
            round(ST_Area(dib.g::geography))::bigint AS area_m2,
            round(ST_Perimeter(dib.g::geography))::int AS perimetro_m,
            ST_AsGeoJSON(ST_Centroid(dib.g), 6)::json AS centroide,
            ST_AsGeoJSON(ST_PointOnSurface(dib.g), 6)::json AS punto_interior,
            ${ZONAS_EN('dib.g', 'ST_Centroid(dib.g)')} AS zonas,
            ${BARRIOS_EN('dib.g')} AS barrios,
            ${COMUNAS_EN('dib.g')} AS comunas
       FROM dib`,
    [JSON.stringify(geometry)]
  );
  const res = rows[0];
  if (Number(res.area_m2) > 300e6) throw new ErrorValidacion('El área dibujada es demasiado grande (máx. 300 km²)');
  return {
    operacion: 'area',
    ...res,
    area_m2: Number(res.area_m2),
    resumen: { zonas: res.zonas.length, barrios: res.barrios.length, comunas: res.comunas.length },
  };
}

// 4. Indicador por comuna (intersección comunas × zonas, vista v_wifi_por_comuna)
async function indicadorComunas() {
  const { rows } = await db.query(
    `SELECT json_build_object('type', 'FeatureCollection', 'features', coalesce(json_agg(json_build_object(
              'type', 'Feature', 'id', cod_comuna,
              'geometry', ST_AsGeoJSON(ST_SimplifyPreserveTopology(geom, 0.00003), 6)::json,
              'properties', json_build_object('cod_comuna', cod_comuna, 'comuna', comuna, 'poblacion', poblacion,
                 'area_km2', area_km2, 'num_zonas', num_zonas, 'zonas_por_10k_hab', zonas_por_10k_hab))
            ORDER BY cod_comuna::int), '[]')) AS fc
       FROM "${S}".v_wifi_por_comuna`
  );
  return rows[0].fc;
}

// 5. Accesibilidad por barrio (distancia a la zona WiFi más cercana, vista v_barrios_acceso_wifi)
async function accesoBarrios() {
  const { rows } = await db.query(
    `SELECT json_build_object('type', 'FeatureCollection', 'features', coalesce(json_agg(json_build_object(
              'type', 'Feature', 'id', id,
              'geometry', ST_AsGeoJSON(ST_SimplifyPreserveTopology(geom, 0.00002), 6)::json,
              'properties', json_build_object('id', id, 'barrio', barrio, 'cod_comuna', cod_comuna, 'area_ha', area_ha,
                 'zonas_en_barrio', zonas_en_barrio, 'zona_mas_cercana', zona_mas_cercana,
                 'dist_zona_mas_cercana_m', dist_zona_mas_cercana_m, 'acceso', acceso))), '[]')) AS fc
       FROM "${S}".v_barrios_acceso_wifi`
  );
  return rows[0].fc;
}

module.exports = { buffer, cercanas, poligono, indicadorComunas, accesoBarrios, ErrorValidacion, punto };
