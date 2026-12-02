// Motor de rutas PROPIO: pgRouting sobre la tabla public.red_vial (database/schema/03_red_vial_rutas.sql).
// No depende de servicios externos: el grafo se construye con la capa de vías de OpenStreetMap ya cargada.
//
//  1. El origen y el destino se ajustan al tramo más cercano de la red del modo (KNN con el índice GiST).
//  2. pgr_withPoints calcula el camino de menor tiempo empezando y terminando a mitad de tramo.
//  3. Los tramos del camino se recortan (ST_LineSubstring) y se orientan en el sentido del recorrido.
//  4. Las indicaciones se generan agrupando tramos por nombre de vía y midiendo el ángulo de giro.
const env = require('../config/env');
const db = require('../config/db');

const S = env.schema;
const MODOS = ['pie', 'bici', 'carro'];
const AJUSTE_MAX_M = 1000; // distancia máxima entre el punto elegido y la red vial

class ErrorMotor extends Error {
  constructor(msg, status = 422) { super(msg); this.status = status; }
}

// Consultas de aristas para pgRouting (el modo ya está validado contra MODOS)
const aristasTiempo = (m) =>
  `SELECT id, source, target, costo_${m} AS cost, costo_${m}_rev AS reverse_cost FROM "${S}".red_vial WHERE ok_${m}`;

async function consultar(sql, params) {
  try {
    return (await db.query(sql, params)).rows;
  } catch (err) {
    if (err.code === '42P01' || err.code === '42883') {
      throw new ErrorMotor('La red vial de rutas no está creada: ejecute bash database/scripts/crear_esquema.sh', 503);
    }
    throw err;
  }
}

// Ajusta cada punto [lng, lat] al tramo más cercano de la red del modo
async function ajustar(m, puntos) {
  const valores = puntos.map((_, i) => `($${2 * i + 1}::float8, $${2 * i + 2}::float8, ${i + 1})`).join(', ');
  const filas = await consultar(
    `WITH q AS (SELECT pid, ST_SetSRID(ST_MakePoint(lng, lat), 4326) AS g FROM (VALUES ${valores}) AS p(lng, lat, pid))
     SELECT q.pid, e.id AS edge_id, ST_LineLocatePoint(e.geom, q.g) AS fraction,
            ST_X(c.cp) AS lng, ST_Y(c.cp) AS lat, ST_Distance(c.cp::geography, q.g::geography) AS distancia_m
       FROM q
       CROSS JOIN LATERAL (SELECT id, geom FROM "${S}".red_vial WHERE ok_${m} ORDER BY geom <-> q.g LIMIT 1) e
       CROSS JOIN LATERAL (SELECT ST_ClosestPoint(e.geom, q.g) AS cp) c
      ORDER BY q.pid`,
    puntos.flat()
  );
  return filas.map((f) => ({
    pid: Number(f.pid), edge_id: Number(f.edge_id), fraction: Number(f.fraction),
    lng: Number(f.lng), lat: Number(f.lat), distancia_m: Math.round(Number(f.distancia_m)),
  }));
}

// Puntos para pgr_withPoints como texto SQL; solo contiene números ya validados
function sqlPuntos(ajustes) {
  const filas = ajustes.map((a) => {
    if (!Number.isInteger(a.pid) || !Number.isInteger(a.edge_id) || !Number.isFinite(a.fraction)) throw new Error('Ajuste inválido');
    return `(${a.pid}, ${a.edge_id}, ${Math.min(Math.max(a.fraction, 0), 1).toFixed(9)})`;
  });
  return `SELECT * FROM (VALUES ${filas.join(', ')}) AS t(pid, edge_id, fraction)`;
}

function validarAjuste(a, que) {
  if (!a) throw new ErrorMotor(`No hay red vial cerca del ${que}`);
  if (a.distancia_m > AJUSTE_MAX_M) throw new ErrorMotor(`El ${que} está a ${a.distancia_m} m de la red vial (máximo ${AJUSTE_MAX_M} m)`);
}

// ---------- Indicaciones ----------
const RUMBO = ['norte', 'noreste', 'este', 'sureste', 'sur', 'suroeste', 'oeste', 'noroeste'];
const rumboTxt = (g) => RUMBO[Math.round(((g % 360) + 360) % 360 / 45) % 8];
const GIRO = {
  right: 'a la derecha', left: 'a la izquierda', 'slight right': 'ligeramente a la derecha',
  'slight left': 'ligeramente a la izquierda', 'sharp right': 'cerrado a la derecha', 'sharp left': 'cerrado a la izquierda',
};
const DESCRIPCION = {
  footway: 'el andén o sendero peatonal', steps: 'las escaleras', cycleway: 'la ciclorruta', pedestrian: 'la vía peatonal',
  path: 'el sendero', service: 'la vía de servicio', residential: 'la calle', living_street: 'la calle compartida',
  track: 'el camino destapado', corridor: 'el pasillo', trunk: 'la vía principal', trunk_link: 'el enlace',
  primary_link: 'el enlace', secondary_link: 'el enlace', tertiary_link: 'el enlace', ladder: 'la escalera',
};
const por = (g) => (g.nombre ? ` por ${g.nombre}` : ` por ${DESCRIPCION[g.tipo] || 'la vía'}`);

// Rumbo (grados desde el norte, sentido horario) entre dos coordenadas [lng, lat]
function rumbo(a, b) {
  const y = (b[0] - a[0]) * Math.cos((a[1] * Math.PI) / 180);
  return ((Math.atan2(y, b[1] - a[1]) * 180) / Math.PI + 360) % 360;
}
const rumboInicio = (c) => { const j = c.findIndex((p, i) => i > 0 && (p[0] !== c[0][0] || p[1] !== c[0][1])); return j > 0 ? rumbo(c[0], c[j]) : 0; };
const rumboFin = (c) => {
  const u = c[c.length - 1];
  for (let i = c.length - 2; i >= 0; i -= 1) if (c[i][0] !== u[0] || c[i][1] !== u[1]) return rumbo(c[i], u);
  return 0;
};
const giro = (desde, hacia) => { let d = hacia - desde; while (d > 180) d -= 360; while (d <= -180) d += 360; return d; };

function agrupar(tramos) {
  let grupos = [];
  for (const t of tramos) {
    if (t.metros <= 0 || t.coords.length < 2) continue;
    const g = grupos[grupos.length - 1];
    const ini = rumboInicio(t.coords);
    const mismoNombre = g && (g.nombre || '') === (t.nombre || '');
    if (g && mismoNombre && (g.nombre || Math.abs(giro(g.rFin, ini)) < 50)) {
      g.metros += t.metros; g.segundos += t.segundos; g.coords.push(...t.coords.slice(1)); g.rFin = rumboFin(t.coords);
    } else {
      grupos.push({ nombre: t.nombre, tipo: t.tipo, metros: t.metros, segundos: t.segundos, coords: [...t.coords], rIni: ini, rFin: rumboFin(t.coords) });
    }
  }
  // Tramos cortos (cruces de calle, conectores) se unen al anterior y se vuelven a juntar los de igual nombre
  for (let cambio = true; cambio;) {
    cambio = false;
    for (let i = 1; i < grupos.length; i += 1) {
      const a = grupos[i - 1];
      const b = grupos[i];
      if (b.metros < 15 || ((a.nombre || '') === (b.nombre || '') && a.nombre)) {
        a.metros += b.metros; a.segundos += b.segundos; a.coords.push(...b.coords.slice(1)); a.rFin = b.rFin;
        grupos.splice(i, 1);
        cambio = true;
        break;
      }
    }
  }
  return grupos;
}

function pasos(tramos, destinoEsZona) {
  const grupos = agrupar(tramos);
  const lista = grupos.map((g, i) => {
    let instruccion;
    let modificador = null;
    if (i === 0) {
      instruccion = `Salga hacia el ${rumboTxt(g.rIni)}${por(g)}`;
    } else {
      const d = giro(grupos[i - 1].rFin, g.rIni);
      const a = Math.abs(d);
      const lado = d > 0 ? 'right' : 'left';
      if (a < 25) modificador = 'straight';
      else if (a < 60) modificador = `slight ${lado}`;
      else if (a < 140) modificador = lado;
      else if (a < 170) modificador = `sharp ${lado}`;
      else modificador = 'uturn';
      instruccion = modificador === 'straight' ? `Continúe${por(g)}`
        : modificador === 'uturn' ? `Dé la vuelta en U${por(g)}`
          : `Gire ${GIRO[modificador]}${por(g)}`;
    }
    return {
      instruccion, via: g.nombre || null, tipo: i === 0 ? 'depart' : 'turn', modificador,
      distancia_m: Math.round(g.metros), duracion_s: Math.round(g.segundos), lng: g.coords[0][0], lat: g.coords[0][1],
    };
  });
  const ultimo = tramos.length ? tramos[tramos.length - 1].coords.slice(-1)[0] : null;
  if (ultimo) {
    lista.push({ instruccion: destinoEsZona ? 'Llegó a la zona WiFi de destino' : 'Llegó al destino', via: null, tipo: 'arrive',
      modificador: null, distancia_m: 0, duracion_s: 0, lng: ultimo[0], lat: ultimo[1] });
  }
  return lista;
}

// ---------- Ruta ----------
async function trazar(m, origen, destino, destinoEsZona) {
  if (!MODOS.includes(m)) throw new ErrorMotor('Modo no soportado', 400);
  const [aO, aD] = await ajustar(m, [origen, destino]);
  validarAjuste(aO, 'origen');
  validarAjuste(aD, 'destino');
  aO.pid = 1; aD.pid = 2;

  const filas = await consultar(
    `WITH ruta AS (SELECT path_seq, node, edge, cost FROM pgr_withPoints($1, $2, -1::bigint, -2::bigint, directed => true, details => false)),
          r AS (SELECT *, lead(node) OVER (ORDER BY path_seq) AS sig FROM ruta),
          t AS (SELECT r.path_seq, r.node, r.sig, r.cost, e.nombre, e.tipo, e.geom,
                       CASE WHEN r.node = -1 AND r.sig = -2 THEN $3::float8 <= $4::float8
                            WHEN r.node = -1 THEN r.sig = e.target
                            ELSE r.node = e.source END AS adelante
                  FROM r JOIN "${S}".red_vial e ON e.id = r.edge),
          g AS (SELECT path_seq, cost, nombre, tipo, adelante,
                       CASE WHEN node = -1 AND sig = -2 THEN ST_LineSubstring(geom, least($3::float8, $4::float8), greatest($3::float8, $4::float8))
                            WHEN node = -1 THEN CASE WHEN adelante THEN ST_LineSubstring(geom, $3::float8, 1) ELSE ST_LineSubstring(geom, 0, $3::float8) END
                            WHEN sig = -2 THEN CASE WHEN adelante THEN ST_LineSubstring(geom, 0, $4::float8) ELSE ST_LineSubstring(geom, $4::float8, 1) END
                            ELSE geom END AS g0
                  FROM t)
     SELECT path_seq, cost, nombre, tipo, ST_Length(g0::geography) AS metros,
            ST_AsGeoJSON(CASE WHEN adelante THEN g0 ELSE ST_Reverse(g0) END, 7)::json AS geometria
       FROM g ORDER BY path_seq`,
    [aristasTiempo(m), sqlPuntos([aO, aD]), aO.fraction, aD.fraction]
  );
  if (!filas.length) throw new ErrorMotor('No se encontró una ruta por la red vial entre esos puntos');

  const tramos = filas.map((f) => ({
    nombre: f.nombre, tipo: f.tipo, metros: Number(f.metros), segundos: Number(f.cost),
    coords: f.geometria.type === 'Point' ? [f.geometria.coordinates] : f.geometria.coordinates,
  }));
  const coords = [];
  tramos.forEach((t) => t.coords.forEach((p) => {
    const u = coords[coords.length - 1];
    if (!u || u[0] !== p[0] || u[1] !== p[1]) coords.push(p);
  }));
  if (coords.length < 2) coords.push([aD.lng, aD.lat]);

  return {
    distancia_m: Math.round(tramos.reduce((s, t) => s + t.metros, 0)),
    duracion_s: Math.round(tramos.reduce((s, t) => s + t.segundos, 0)),
    geometria: { type: 'LineString', coordinates: coords },
    pasos: pasos(tramos, destinoEsZona),
    ajusteOrigen: { lat: aO.lat, lng: aO.lng, distancia_m: aO.distancia_m },
    ajusteDestino: { lat: aD.lat, lng: aD.lng, distancia_m: aD.distancia_m },
  };
}

// ---------- Matriz origen -> candidatas (tiempo y distancia por calles) ----------
async function matriz(m, origen, destinos) {
  if (!MODOS.includes(m)) throw new ErrorMotor('Modo no soportado', 400);
  const ajustes = await ajustar(m, [origen, ...destinos]);
  validarAjuste(ajustes[0], 'origen');
  const validos = ajustes.filter((a, i) => i === 0 || a.distancia_m <= AJUSTE_MAX_M);
  const fin = validos.slice(1).map((a) => -a.pid);
  if (!fin.length) return destinos.map(() => ({ duracion_s: null, por_calles_m: null }));
  // Un solo cálculo uno-a-varios: tiempo del camino más rápido y su longitud
  // (en los tramos parciales la longitud es proporcional al costo recorrido)
  const filas = await consultar(
    `SELECT r.end_vid, sum(r.cost) AS segundos,
            sum(e.longitud_m * r.cost / NULLIF(greatest(e.costo_${m}, e.costo_${m}_rev), 0)) AS metros
       FROM pgr_withPoints($1, $2, -1::bigint, $3::bigint[], directed => true, details => false) r
       JOIN "${S}".red_vial e ON e.id = r.edge
      GROUP BY r.end_vid`,
    [aristasTiempo(m), sqlPuntos(validos), fin]
  );
  const res = new Map(filas.map((f) => [Number(f.end_vid), f]));
  return destinos.map((_, i) => {
    const f = res.get(-(i + 2));
    return { duracion_s: f ? Math.round(Number(f.segundos)) : null, por_calles_m: f ? Math.round(Number(f.metros)) : null };
  });
}

module.exports = { MODOS, trazar, matriz, ErrorMotor };
