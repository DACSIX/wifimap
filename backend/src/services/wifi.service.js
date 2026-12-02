// Capa temática de zonas WiFi (GeoJSON) desde PostGIS.
//
// Fuente: vista v_zonas_wifi (tabla ZonasWifi4326 + barrio y comuna por relación espacial).
// Si la base de datos no está disponible se usa el GeoJSON de PRUEBA como respaldo,
// claramente marcado (fuente: 'PRUEBA'), para que el visor siga funcionando.
const fs = require('fs');
const path = require('path');
const env = require('../config/env');
const db = require('../config/db');
const { normalizar, sqlNorm, texto } = require('../utils/texto');

const ARCHIVO_PRUEBA = path.join(__dirname, '..', 'data', 'wifi_prueba.geojson');
const VISTA = `"${env.schema}".v_zonas_wifi`;

const PROPIEDADES = `json_build_object(
  'id', id::int, 'id_fuente', id_fuente::int, 'nombre', nombre, 'direccion', direccion, 'zona', zona,
  'barrio', barrio, 'barrio_fuente', barrio_fuente, 'dentro_de_barrio', dentro_de_barrio,
  'cod_comuna', cod_comuna, 'comuna', comuna,
  'estado', estado_geocodificacion, 'metodo', metodo_geocodificacion, 'precision_m', precision_m::int,
  'fuente', fuente, 'url_fuente', url_fuente, 'fecha_consulta', fecha_consulta,
  'latitud', latitud, 'longitud', longitud)`;

const FEATURE = `json_build_object('type', 'Feature', 'id', id::int, 'geometry', ST_AsGeoJSON(geom, 6)::json, 'properties', ${PROPIEDADES})`;

function conImagen(f) {
  f.properties.imagen = env.imagenZonaWifi;
  return f;
}

// Construye el WHERE a partir de los filtros del visor (todos parametrizados)
function filtrosSql({ q, zona, comuna, estado, barrio }) {
  const cond = [];
  const params = [];
  const t = texto(q);
  if (t) {
    params.push(`%${normalizar(t)}%`);
    const p = `$${params.length}`;
    cond.push(`(${['nombre', 'direccion', 'barrio', 'barrio_fuente', 'comuna', 'zona'].map((c) => `${sqlNorm(c)} LIKE ${p}`).join(' OR ')})`);
  }
  if (texto(zona)) { params.push(texto(zona)); cond.push(`zona = $${params.length}`); }
  if (texto(comuna, 10)) { params.push(texto(comuna, 10)); cond.push(`cod_comuna = $${params.length}`); }
  if (texto(estado, 20)) { params.push(texto(estado, 20)); cond.push(`estado_geocodificacion = $${params.length}`); }
  if (texto(barrio)) { params.push(normalizar(texto(barrio))); cond.push(`${sqlNorm('barrio')} = $${params.length}`); }
  return { where: cond.length ? `WHERE ${cond.join(' AND ')}` : '', params };
}

// ---------- Respaldo con datos de PRUEBA ----------
function listarPrueba({ q } = {}) {
  const fc = JSON.parse(fs.readFileSync(ARCHIVO_PRUEBA, 'utf8'));
  let features = fc.features.map((f) => ({
    ...f,
    properties: { ...f.properties, zona: f.properties.comuna, estado: 'prueba', barrio_fuente: f.properties.barrio },
  }));
  if (texto(q)) {
    const t = normalizar(q);
    features = features.filter((f) => ['nombre', 'direccion', 'barrio', 'comuna'].some((k) => normalizar(f.properties[k]).includes(t)));
  }
  return { type: 'FeatureCollection', fuente: 'PRUEBA', total: features.length, features: features.map(conImagen) };
}

// ---------- API pública del servicio ----------
async function listar(filtros = {}) {
  if (!db.pool) return listarPrueba(filtros);
  try {
    const { where, params } = filtrosSql(filtros);
    const { rows } = await db.query(`SELECT ${FEATURE} AS f FROM ${VISTA} ${where} ORDER BY nombre`, params);
    return {
      type: 'FeatureCollection',
      fuente: 'POSTGIS',
      origen: 'v_zonas_wifi',
      crs: 'EPSG:4326',
      total: rows.length,
      features: rows.map((r) => conImagen(r.f)),
    };
  } catch (err) {
    console.error('[wifi] Error consultando PostGIS, se usan datos de prueba:', err.message);
    return listarPrueba(filtros);
  }
}

async function obtener(id) {
  const n = Number.parseInt(id, 10);
  if (!Number.isInteger(n)) return null;
  const { rows } = await db.query(`SELECT ${FEATURE} AS f FROM ${VISTA} WHERE id = $1`, [n]);
  return rows[0] ? conImagen(rows[0].f) : null;
}

// Valores disponibles para los filtros del visor (con conteo)
async function opcionesFiltro() {
  const { rows } = await db.query(`
    SELECT 'zona' AS tipo, zona AS valor, zona AS etiqueta, count(*)::int AS total FROM ${VISTA} GROUP BY zona
    UNION ALL
    SELECT 'comuna', cod_comuna, comuna, count(*)::int FROM ${VISTA} GROUP BY cod_comuna, comuna
    UNION ALL
    SELECT 'estado', estado_geocodificacion, estado_geocodificacion, count(*)::int FROM ${VISTA} GROUP BY estado_geocodificacion`);
  const agrupar = (tipo, orden) => rows.filter((r) => r.tipo === tipo).sort(orden).map(({ valor, etiqueta, total }) => ({ valor, etiqueta, total }));
  return {
    zonas: agrupar('zona', (a, b) => a.etiqueta.localeCompare(b.etiqueta, 'es')),
    comunas: agrupar('comuna', (a, b) => Number(a.valor) - Number(b.valor)),
    estados: agrupar('estado', (a, b) => a.etiqueta.localeCompare(b.etiqueta, 'es')),
  };
}

module.exports = { listar, obtener, opcionesFiltro };
