// Módulo de rutas: recorrido real por la red vial, enriquecido con PostGIS.
//   Motor (RUTAS_MOTOR en backend/.env):
//     pgrouting (por defecto) -> motor PROPIO dentro de PostgreSQL sobre la capa de vías (rutas.pgrouting.js)
//     osrm                    -> servidor OSRM externo o propio (OSRM_URL, OSRM_URL_PIE, OSRM_URL_BICI)
//   PostGIS -> barrios y comunas que atraviesa la ruta, zonas WiFi en el camino,
//              distancia en línea recta y longitud geodésica (verificación).
const env = require('../config/env');
const db = require('../config/db');
const { punto, ErrorValidacion } = require('./analisis.service');
const pgr = require('./rutas.pgrouting');

const S = env.schema;
const T = (clave) => db.tabla(clave);
const TIMEOUT_MS = 12000;
const CANDIDATOS_CERCANA = 6;      // zonas candidatas (línea recta) para "la más cercana por calles"
const DIST_ZONAS_CAMINO_M = 150;   // zonas WiFi a esta distancia o menos de la ruta

class ErrorServicioRutas extends Error {
  constructor(msg, status = 502) { super(msg); this.status = status; }
}

const usaPgRouting = () => env.rutasMotor !== 'osrm';
const motorNombre = () => (usaPgRouting() ? 'pgRouting' : 'OSRM');

// Modos disponibles: con pgRouting los tres; con OSRM solo los que tienen URL en .env
function modos() {
  if (usaPgRouting()) return Object.fromEntries(pgr.MODOS.map((m) => [m, {}]));
  return Object.fromEntries(Object.entries(env.osrm.modos).filter(([, m]) => m.url));
}

function modoValido(modo) {
  const disponibles = modos();
  const m = modo || Object.keys(disponibles)[0];
  if (!m) throw new ErrorServicioRutas('El servicio de rutas no está configurado (RUTAS_MOTOR / OSRM_URL en backend/.env)', 503);
  if (!disponibles[m]) throw new ErrorValidacion(`Modo de transporte no disponible: ${m}`);
  return m;
}

async function osrm(modo, servicio, coords, params) {
  const { url, perfil } = env.osrm.modos[modo];
  const lista = coords.map(([lo, la]) => `${Number(lo).toFixed(6)},${Number(la).toFixed(6)}`).join(';');
  const qs = new URLSearchParams(params).toString();
  let resp;
  try {
    resp = await fetch(`${url}/${servicio}/v1/${perfil}/${lista}?${qs}`, {
      headers: { 'User-Agent': 'WiFiMap-Bucaramanga/0.3 (proyecto academico)' },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (err) {
    throw new ErrorServicioRutas(err.name === 'TimeoutError' ? 'El servicio de rutas tardó demasiado en responder' : 'No se pudo contactar el servicio de rutas');
  }
  const datos = await resp.json().catch(() => null);
  if (!datos) throw new ErrorServicioRutas(`El servicio de rutas respondió ${resp.status}`);
  if (datos.code === 'NoRoute' || datos.code === 'NoSegment') throw new ErrorServicioRutas('No se encontró una ruta por la red vial entre esos puntos', 422);
  if (datos.code !== 'Ok') throw new ErrorServicioRutas(`Error del servicio de rutas: ${datos.message || datos.code}`);
  return datos;
}

// ---------- Indicaciones en español a partir de las maniobras de OSRM ----------
const GIRO = {
  left: 'a la izquierda', right: 'a la derecha', 'slight left': 'ligeramente a la izquierda',
  'slight right': 'ligeramente a la derecha', 'sharp left': 'cerrado a la izquierda',
  'sharp right': 'cerrado a la derecha', straight: 'recto', uturn: 'en U',
};
const RUMBO = ['norte', 'noreste', 'este', 'sureste', 'sur', 'suroeste', 'oeste', 'noroeste'];
const rumbo = (g) => RUMBO[Math.round(((g % 360) + 360) % 360 / 45) % 8];

function instruccion(paso, esUltimo) {
  const { type, modifier, exit, bearing_after: rumboSalida } = paso.maneuver;
  const via = paso.name ? ` por ${paso.name}` : '';
  const hacia = paso.name ? ` hacia ${paso.name}` : '';
  const giro = GIRO[modifier] || '';
  switch (type) {
    case 'depart': return `Salga hacia el ${rumbo(rumboSalida || 0)}${via}`;
    case 'arrive': return esUltimo ? 'Llegó a la zona WiFi de destino' : 'Llegó al punto intermedio';
    case 'roundabout': case 'rotary':
      return `En la glorieta, tome la ${exit ? `${exit}.ª ` : ''}salida${hacia}`;
    case 'exit roundabout': case 'exit rotary': return `Salga de la glorieta${hacia}`;
    case 'fork': return `En la bifurcación, manténgase ${giro || 'en su carril'}${hacia}`;
    case 'merge': return `Incorpórese ${giro}${hacia}`.replace(/\s+/g, ' ');
    case 'on ramp': return `Tome la rampa ${giro}${hacia}`.replace(/\s+/g, ' ');
    case 'off ramp': return `Tome la salida ${giro}${hacia}`.replace(/\s+/g, ' ');
    case 'end of road': return `Al final de la vía, gire ${giro}${hacia}`;
    case 'new name': return `Continúe${via}`;
    case 'continue':
      return modifier === 'uturn' ? `Dé la vuelta en U${via}` : `Continúe ${giro === 'recto' || !giro ? 'recto' : giro}${via}`;
    case 'turn': default:
      if (modifier === 'uturn') return `Dé la vuelta en U${via}`;
      if (modifier === 'straight') return `Siga recto${via}`;
      return `Gire ${giro || ''}${hacia}`.replace(/\s+/g, ' ').trim();
  }
}

function pasos(ruta) {
  const todos = ruta.legs.flatMap((l) => l.steps);
  return todos.map((p, i) => ({
    instruccion: instruccion(p, i === todos.length - 1),
    via: p.name || null,
    tipo: p.maneuver.type,
    modificador: p.maneuver.modifier || null,
    distancia_m: Math.round(p.distance),
    duracion_s: Math.round(p.duration),
    lng: p.maneuver.location[0],
    lat: p.maneuver.location[1],
  }));
}

// ---------- Enriquecimiento espacial con PostGIS ----------
async function analizarRuta(geometria, [oLng, oLat], [dLng, dLat], idDestino) {
  const orden = (g) => `ST_LineLocatePoint(r.g, ST_ClosestPoint(${g}, ST_StartPoint(r.g)))`;
  const { rows } = await db.query(
    `WITH r AS (SELECT ST_SetSRID(ST_GeomFromGeoJSON($1), 4326) AS g),
          o AS (SELECT ST_SetSRID(ST_MakePoint($2, $3), 4326) AS p),
          d AS (SELECT ST_SetSRID(ST_MakePoint($4, $5), 4326) AS p)
     SELECT round(ST_Length(r.g::geography))::int AS longitud_postgis_m,
            round(ST_Distance(o.p::geography, d.p::geography))::int AS linea_recta_m,
            (SELECT bool_or(ST_Within(o.p, l.geom)) FROM ${T('limite')} l) AS origen_en_municipio,
            (SELECT coalesce(json_agg(x ORDER BY x.orden), '[]') FROM (
               SELECT b.id, b.nombre_bar AS nombre,
                      round(ST_Length(ST_Intersection(b.geom, r.g)::geography))::int AS metros,
                      ${orden('ST_Intersection(b.geom, r.g)')} AS orden
                 FROM ${T('barrios')} b WHERE ST_Intersects(b.geom, r.g)) x WHERE x.metros > 0) AS barrios,
            (SELECT coalesce(json_agg(x ORDER BY x.orden), '[]') FROM (
               SELECT c.cod_comuna, c.nombre_com AS nombre,
                      round(ST_Length(ST_Intersection(c.geom, r.g)::geography))::int AS metros,
                      ${orden('ST_Intersection(c.geom, r.g)')} AS orden
                 FROM ${T('comunas')} c WHERE ST_Intersects(c.geom, r.g)) x WHERE x.metros > 0) AS comunas,
            (SELECT coalesce(json_agg(x ORDER BY x.orden), '[]') FROM (
               SELECT z.id::int, z.nombre, ST_Y(z.geom) AS lat, ST_X(z.geom) AS lng,
                      round(ST_Distance(z.geom::geography, r.g::geography))::int AS distancia_m,
                      ST_LineLocatePoint(r.g, z.geom) AS orden
                 FROM "${S}".v_zonas_wifi z
                WHERE ST_DWithin(z.geom::geography, r.g::geography, $6)
                  AND z.id IS DISTINCT FROM $7) x) AS zonas_en_camino
       FROM r, o, d`,
    [JSON.stringify(geometria), oLng, oLat, dLng, dLat, DIST_ZONAS_CAMINO_M, idDestino ?? null]
  );
  const a = rows[0];
  const quitarOrden = (lista) => lista.map(({ orden: _o, ...resto }) => resto);
  return { ...a, barrios: quitarOrden(a.barrios), comunas: quitarOrden(a.comunas), zonas_en_camino: quitarOrden(a.zonas_en_camino) };
}

async function datosZona(id) {
  const n = Number.parseInt(id, 10);
  if (!Number.isInteger(n)) throw new ErrorValidacion('Zona inválida');
  const { rows } = await db.query(
    `SELECT id::int, nombre, direccion, barrio, comuna, ST_Y(geom) AS lat, ST_X(geom) AS lng FROM "${S}".v_zonas_wifi WHERE id = $1`, [n]);
  if (!rows[0]) throw new ErrorValidacion('Zona WiFi no encontrada');
  return rows[0];
}

// Ruta con OSRM, normalizada al mismo formato que el motor propio
async function trazarOsrm(modo, origen, destino) {
  const datos = await osrm(modo, 'route', [origen, destino], {
    overview: 'full', geometries: 'geojson', steps: 'true', alternatives: 'false',
  });
  const ruta = datos.routes[0];
  const [wO, wD] = datos.waypoints;
  return {
    distancia_m: Math.round(ruta.distance),
    duracion_s: Math.round(ruta.duration),
    geometria: ruta.geometry,
    pasos: pasos(ruta),
    ajusteOrigen: { lat: wO.location[1], lng: wO.location[0], distancia_m: Math.round(wO.distance) },
    ajusteDestino: { lat: wD.location[1], lng: wD.location[0], distancia_m: Math.round(wD.distance) },
  };
}

async function trazar(modo, origen, destino) {
  const fin = [destino.lng, destino.lat];
  const ruta = usaPgRouting() ? await pgr.trazar(modo, origen, fin, destino.id != null) : await trazarOsrm(modo, origen, fin);
  const analisis = await analizarRuta(ruta.geometria, origen, fin, destino.id);
  return {
    modo,
    motor: motorNombre(),
    origen: { lat: origen[1], lng: origen[0], ajustado: ruta.ajusteOrigen },
    destino: { ...destino, ajustado: ruta.ajusteDestino },
    distancia_m: ruta.distancia_m,
    duracion_s: ruta.duracion_s,
    ...analisis,
    pasos: ruta.pasos,
    geometria: ruta.geometria,
    fuente: usaPgRouting()
      ? 'Motor propio pgRouting sobre la capa de vías (datos © OpenStreetMap contributors)'
      : 'OSRM (datos © OpenStreetMap contributors)',
  };
}

// Tiempo y distancia por calles desde el origen hasta cada candidata
async function matriz(modo, origen, candidatas) {
  if (usaPgRouting()) return pgr.matriz(modo, origen, candidatas.map((c) => [Number(c.lng), Number(c.lat)]));
  const tabla = await osrm(modo, 'table', [origen, ...candidatas.map((c) => [c.lng, c.lat])], {
    sources: '0', annotations: 'duration,distance',
  });
  return candidatas.map((_, i) => ({
    por_calles_m: tabla.distances?.[0]?.[i + 1] == null ? null : Math.round(tabla.distances[0][i + 1]),
    duracion_s: tabla.durations?.[0]?.[i + 1] == null ? null : Math.round(tabla.durations[0][i + 1]),
  }));
}

// POST /api/rutas  { origen: {lat, lng}, zona: id | destino: {lat, lng}, modo }
async function calcular({ origen, zona, destino, modo }) {
  const m = modoValido(modo);
  if (!origen) throw new ErrorValidacion('Falta el punto de origen');
  const o = punto(origen.lat, origen.lng);
  let d;
  if (zona !== undefined && zona !== null && zona !== '') {
    d = await datosZona(zona);
  } else if (destino) {
    const [lo, la] = punto(destino.lat, destino.lng);
    d = { id: null, nombre: 'Punto seleccionado', lat: la, lng: lo };
  } else {
    throw new ErrorValidacion('Falta el destino (zona WiFi o punto)');
  }
  if (Math.abs(o[0] - d.lng) < 1e-6 && Math.abs(o[1] - d.lat) < 1e-6) throw new ErrorValidacion('El origen y el destino son el mismo punto');
  return { operacion: 'ruta', ...(await trazar(m, o, d)) };
}

// POST /api/rutas/cercana  { origen: {lat, lng}, modo }
// La zona más cercana en línea recta no siempre es la más cercana por calles: se toman las
// candidatas con el índice espacial (<->) y se comparan con la matriz de tiempos del motor de rutas.
async function cercana({ origen, modo }) {
  const m = modoValido(modo);
  if (!origen) throw new ErrorValidacion('Falta el punto de origen');
  const o = punto(origen.lat, origen.lng);
  const { rows: candidatas } = await db.query(
    `WITH o AS (SELECT ST_SetSRID(ST_MakePoint($1, $2), 4326) AS p),
          k AS (SELECT w.id FROM ${T('wifi')} w, o ORDER BY w.geom <-> o.p LIMIT $3 + 4)
     SELECT z.id::int, z.nombre, z.direccion, z.barrio, z.comuna, ST_Y(z.geom) AS lat, ST_X(z.geom) AS lng,
            round(ST_Distance(z.geom::geography, o.p::geography))::int AS linea_recta_m
       FROM "${S}".v_zonas_wifi z JOIN k ON k.id = z.id, o
      ORDER BY linea_recta_m LIMIT $3`,
    [o[0], o[1], CANDIDATOS_CERCANA]
  );
  if (!candidatas.length) throw new ErrorValidacion('No hay zonas WiFi registradas');
  const costos = await matriz(m, o, candidatas);
  const comparacion = candidatas.map((c, i) => ({ ...c, ...costos[i] }));
  const alcanzables = comparacion.filter((c) => c.duracion_s !== null);
  if (!alcanzables.length) throw new ErrorServicioRutas('Ninguna zona WiFi cercana es alcanzable por la red vial', 422);
  const mejor = alcanzables.reduce((a, b) => (b.duracion_s < a.duracion_s ? b : a));
  const { lat, lng, id, nombre, direccion, barrio, comuna } = mejor;
  const ruta = await trazar(m, o, { id, nombre, direccion, barrio, comuna, lat, lng });
  return {
    operacion: 'ruta_zona_mas_cercana',
    ...ruta,
    candidatas: comparacion.sort((a, b) => (a.duracion_s ?? Infinity) - (b.duracion_s ?? Infinity)),
    mas_cercana_linea_recta: candidatas[0].id,
  };
}

module.exports = { calcular, cercana, modos, motorNombre, ErrorServicioRutas };
