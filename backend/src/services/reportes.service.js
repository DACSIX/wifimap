// Registro de eventos y reportes (tabla public.reporte).
// Cada evento guarda QUIÉN (usuario o invitado), QUÉ (tipo, capa, elemento, detalle) y DÓNDE (geometría).
// El registro nunca bloquea ni hace fallar la respuesta principal de la API.
const env = require('../config/env');
const db = require('../config/db');

const S = env.schema;
const TIPOS = ['consulta_elemento', 'busqueda', 'buffer', 'proximidad', 'interseccion', 'area', 'ruta',
  'inicio_sesion', 'registro', 'reporte_zona'];
const ZONA = /^[A-Za-z_]+(\/[A-Za-z_+-]+)*$/.test(env.zonaHoraria) ? env.zonaHoraria : 'America/Bogota';

const memoria = []; // modo demostración (sin base de datos)
let tablaOk = null;

class ErrorReporte extends Error {
  constructor(msg, status = 400) { super(msg); this.status = status; }
}

async function disponible() {
  if (!db.pool) return false;
  if (tablaOk === null) {
    try {
      const { rows } = await db.query('SELECT to_regclass($1) IS NOT NULL AS ok', [`${S}.reporte`]);
      tablaOk = rows[0].ok;
    } catch { return false; }
  }
  return tablaOk;
}

// ---------- Registro ----------
async function registrar(usuario, { tipo, capa = null, elementoId = null, elementoNombre = null, detalle = {}, geometria = null }) {
  if (!TIPOS.includes(tipo)) throw new ErrorReporte(`Tipo de evento inválido: ${tipo}`);
  const u = usuario && usuario.id ? usuario : null;
  const fila = {
    usuario_id: u ? u.id : null, usuario_nombre: u ? u.nombre : null, usuario_correo: u ? u.correo : null,
    usuario_rol: u ? u.rol : 'invitado', tipo_evento: tipo, capa, elemento_id: elementoId == null ? null : String(elementoId),
    elemento_nombre: elementoNombre ? String(elementoNombre).slice(0, 200) : null, detalle,
  };
  if (!(await disponible())) {
    memoria.unshift({ id: memoria.length + 1, ...fila, fecha: new Date().toISOString(), geometria });
    memoria.length = Math.min(memoria.length, 500);
    return;
  }
  await db.query(
    `INSERT INTO "${S}".reporte (usuario_id, usuario_nombre, usuario_correo, usuario_rol, tipo_evento, capa,
                                 elemento_id, elemento_nombre, detalle, geom)
     VALUES ((SELECT id FROM "${S}".usuario WHERE id = $1), $2, $3, $4, $5, $6, $7, $8, $9::jsonb,
             CASE WHEN $10::text IS NULL THEN NULL
                  ELSE ST_MakeValid(ST_SimplifyPreserveTopology(ST_Force2D(ST_SetSRID(ST_GeomFromGeoJSON($10), 4326)), 0.00001)) END)`,
    [fila.usuario_id, fila.usuario_nombre, fila.usuario_correo, fila.usuario_rol, tipo, capa, fila.elemento_id,
      fila.elemento_nombre, JSON.stringify(detalle || {}), geometria ? JSON.stringify(geometria) : null]
  );
}

// Versión "dispara y olvida" para usar desde las rutas
function evento(req, datos) {
  registrar(req.usuario, datos).catch((err) => console.warn('[reporte] No se pudo registrar el evento:', err.message));
}

// ---------- Consultas ----------
const fechaValida = (v) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null);

// Construye el WHERE a partir de los filtros (siempre parametrizado)
function filtrar({ tipo, desde, hasta, usuario, usuarioId, capa }, params) {
  const w = [];
  const p = (v) => { params.push(v); return `$${params.length}`; };
  if (tipo) {
    const tipos = String(tipo).split(',').filter((t) => TIPOS.includes(t));
    if (!tipos.length) throw new ErrorReporte('Tipo de evento inválido');
    w.push(`r.tipo_evento = ANY(${p(tipos)})`);
  }
  if (fechaValida(desde)) w.push(`r.fecha >= (${p(desde)}::date)::timestamp AT TIME ZONE '${ZONA}'`);
  if (fechaValida(hasta)) w.push(`r.fecha < ((${p(hasta)}::date) + 1)::timestamp AT TIME ZONE '${ZONA}'`);
  if (usuario) w.push(`(r.usuario_nombre ILIKE ${p(`%${usuario}%`)} OR r.usuario_correo ILIKE $${params.length})`);
  if (usuarioId != null) w.push(`r.usuario_id = ${p(Number(usuarioId))}`);
  if (capa) w.push(`r.capa = ${p(String(capa))}`);
  return w.length ? `WHERE ${w.join(' AND ')}` : '';
}

const CAMPOS = `r.id::int, r.fecha, to_char(r.fecha AT TIME ZONE '${ZONA}', 'YYYY-MM-DD HH24:MI:SS') AS fecha_local,
  r.tipo_evento, r.usuario_id, r.usuario_nombre, r.usuario_correo, r.usuario_rol, r.capa, r.elemento_id, r.elemento_nombre,
  r.detalle, GeometryType(r.geom) AS tipo_geometria,
  ST_Y(ST_PointOnSurface(r.geom)) AS lat, ST_X(ST_PointOnSurface(r.geom)) AS lng`;

// Lista paginada (antes_de = id del último elemento de la página anterior)
async function listar(filtros = {}) {
  const limite = Math.min(Math.max(Number.parseInt(filtros.limite, 10) || 50, 1), 500);
  if (!(await disponible())) {
    return { eventos: memoria.filter((e) => filtros.usuarioId == null || e.usuario_id === filtros.usuarioId).slice(0, limite), hay_mas: false };
  }
  const params = [];
  let where = filtrar(filtros, params);
  if (filtros.antes_de) {
    params.push(Number(filtros.antes_de));
    where += `${where ? ' AND' : 'WHERE'} r.id < $${params.length}`;
  }
  params.push(limite + 1);
  const { rows } = await db.query(
    `SELECT ${CAMPOS}${filtros.conGeometria ? ', ST_AsGeoJSON(r.geom, 6)::json AS geometria' : ''}
       FROM "${S}".reporte r ${where} ORDER BY r.id DESC LIMIT $${params.length}`, params);
  return { eventos: rows.slice(0, limite), hay_mas: rows.length > limite };
}

async function resumen(filtros = {}) {
  if (!(await disponible())) throw new ErrorReporte('Los reportes requieren la base de datos', 503);
  const params = [];
  const where = filtrar(filtros, params);
  const { rows } = await db.query(
    `WITH r AS (SELECT r.* FROM "${S}".reporte r ${where})
     SELECT
       (SELECT count(*)::int FROM r) AS total,
       (SELECT count(DISTINCT usuario_id)::int FROM r) AS usuarios,
       (SELECT count(*)::int FROM r WHERE usuario_rol = 'invitado') AS de_invitados,
       (SELECT count(*)::int FROM r WHERE geom IS NOT NULL) AS con_geometria,
       (SELECT count(*)::int FROM r WHERE fecha >= date_trunc('day', now() AT TIME ZONE '${ZONA}') AT TIME ZONE '${ZONA}') AS hoy,
       (SELECT coalesce(json_agg(x ORDER BY x.total DESC), '[]') FROM
          (SELECT tipo_evento AS tipo, count(*)::int AS total FROM r GROUP BY 1) x) AS por_tipo,
       (SELECT coalesce(json_agg(x ORDER BY x.dia), '[]') FROM
          (SELECT to_char(fecha AT TIME ZONE '${ZONA}', 'YYYY-MM-DD') AS dia, count(*)::int AS total
             FROM r WHERE fecha >= now() - interval '30 days' GROUP BY 1) x) AS por_dia,
       (SELECT coalesce(json_agg(x ORDER BY x.total DESC), '[]') FROM
          (SELECT elemento_id AS id, max(elemento_nombre) AS nombre, count(*)::int AS total
             FROM r WHERE capa = $${params.push(env.tablas.wifi)} AND elemento_id IS NOT NULL
             GROUP BY 1 ORDER BY 3 DESC LIMIT 10) x) AS zonas_mas_consultadas,
       (SELECT coalesce(json_agg(x ORDER BY x.total DESC), '[]') FROM
          (SELECT c.cod_comuna, c.nombre_com AS comuna, count(r.id)::int AS total
             FROM ${db.tabla('comunas')} c JOIN r ON r.geom IS NOT NULL AND ST_Intersects(c.geom, ST_PointOnSurface(r.geom))
            GROUP BY 1, 2) x) AS por_comuna,
       (SELECT coalesce(json_agg(x ORDER BY x.total DESC), '[]') FROM
          (SELECT usuario_id AS id, max(usuario_nombre) AS nombre, count(*)::int AS total
             FROM r WHERE usuario_id IS NOT NULL GROUP BY 1 ORDER BY 3 DESC LIMIT 8) x) AS usuarios_mas_activos,
       (SELECT coalesce(json_agg(x ORDER BY x.total DESC), '[]') FROM
          (SELECT elemento_id AS id, max(elemento_nombre) AS nombre, detalle->>'estado' AS estado, count(*)::int AS total
             FROM r WHERE tipo_evento = 'reporte_zona' GROUP BY 1, 3) x) AS reportes_zona`,
    params
  );
  return { zona_horaria: ZONA, ...rows[0] };
}

// Eventos como GeoJSON (punto representativo de cada geometría) para verlos en el mapa
async function geojson(filtros = {}) {
  if (!(await disponible())) throw new ErrorReporte('Los reportes requieren la base de datos', 503);
  const params = [];
  const where = filtrar(filtros, params);
  const { rows } = await db.query(
    `SELECT json_build_object('type', 'FeatureCollection', 'features', coalesce(json_agg(json_build_object(
              'type', 'Feature', 'id', r.id,
              'geometry', ST_AsGeoJSON(ST_PointOnSurface(r.geom), 6)::json,
              'properties', json_build_object('id', r.id, 'tipo', r.tipo_evento, 'usuario', coalesce(r.usuario_nombre, 'Invitado'),
                 'elemento', r.elemento_nombre, 'fecha', to_char(r.fecha AT TIME ZONE '${ZONA}', 'YYYY-MM-DD HH24:MI'),
                 'geometria_original', GeometryType(r.geom)))), '[]'::json)) AS fc
       FROM (SELECT * FROM "${S}".reporte r ${where ? `${where} AND` : 'WHERE'} r.geom IS NOT NULL ORDER BY r.id DESC LIMIT 2000) r`,
    params
  );
  return rows[0].fc;
}

// CSV (separado por ; y con BOM para que Excel respete las tildes)
async function csv(filtros = {}) {
  if (!(await disponible())) throw new ErrorReporte('Los reportes requieren la base de datos', 503);
  const params = [];
  const where = filtrar(filtros, params);
  const { rows } = await db.query(
    `SELECT r.id, to_char(r.fecha AT TIME ZONE '${ZONA}', 'YYYY-MM-DD HH24:MI:SS') AS fecha, r.tipo_evento,
            r.usuario_nombre, r.usuario_correo, r.usuario_rol, r.capa, r.elemento_id, r.elemento_nombre,
            round(ST_Y(ST_PointOnSurface(r.geom))::numeric, 6) AS lat, round(ST_X(ST_PointOnSurface(r.geom))::numeric, 6) AS lng,
            GeometryType(r.geom) AS tipo_geometria, ST_AsText(r.geom, 6) AS geometria_wkt, r.detalle::text AS detalle
       FROM "${S}".reporte r ${where} ORDER BY r.id DESC LIMIT 20000`, params);
  const columnas = ['id', 'fecha', 'tipo_evento', 'usuario_nombre', 'usuario_correo', 'usuario_rol', 'capa', 'elemento_id',
    'elemento_nombre', 'lat', 'lng', 'tipo_geometria', 'geometria_wkt', 'detalle'];
  const celda = (v) => {
    if (v === null || v === undefined) return '';
    let s = String(v);
    if (/^[=+\-@]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) s = `'${s}`; // evita fórmulas al abrir en Excel (no afecta números)
    return /[";\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return `﻿${columnas.join(';')}\r\n${rows.map((f) => columnas.map((c) => celda(f[c])).join(';')).join('\r\n')}\r\n`;
}

module.exports = { TIPOS, registrar, evento, listar, resumen, geojson, csv, disponible, ErrorReporte };
