#!/usr/bin/env node
/* =====================================================================
 * WiFiMap Bucaramanga — Geocodificación de las zonas WiFi públicas
 * ---------------------------------------------------------------------
 * Entrada : data/fuente/wifi_fuente_bga.csv (transcripción literal del PDF
 *           "Bga-mas-conectada", Oficina Asesora TIC, Alcaldía de Bucaramanga)
 *           database/scripts/geocodificacion/correcciones_manuales.csv
 * Salida  : data/processed/wifi_bucaramanga.geojson  (EPSG:4326, Point)
 *           data/processed/wifi_bucaramanga.csv
 *           data/processed/wifi_revision.csv         (aproximados + pendientes)
 *           data/processed/wifi_bucaramanga.gpkg     (si ogr2ogr está disponible)
 *           data/processed/reporte_geocodificacion.md
 *
 * Métodos (independientes):
 *   1. Lugar por nombre  -> Nominatim (OpenStreetMap), limitado al municipio.
 *   2. Dirección         -> cruce de las vías de la dirección colombiana
 *                           (OSM vía Overpass) + desplazamiento según la placa.
 *   3. Corrección manual -> coordenadas confirmadas por el equipo en QGIS.
 * Estado:
 *   verificado  métodos 1 y 2 coinciden (<= 150 m) o corrección manual.
 *   aproximado  solo un método, o ambos difieren entre 150 y 400 m.
 *   pendiente   sin resultado, conflicto > 400 m o fuera del municipio (sin coordenadas).
 *
 * Uso:  node database/scripts/geocodificacion/geocodificar.js [--refrescar] [--sin-red]
 *   --refrescar  ignora la caché y vuelve a consultar los servicios.
 *   --sin-red    usa solo la caché (falla si falta algún dato).
 * Políticas: Nominatim máx. 1 petición/s con User-Agent propio; todo queda en caché.
 * Datos © OpenStreetMap contributors (ODbL 1.0).
 * ===================================================================== */
'use strict';
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

// ------------------------------------------------------------------ configuración
const ROOT = path.resolve(__dirname, '..', '..', '..');
const CFG = {
  fuente: path.join(ROOT, 'data', 'fuente', 'wifi_fuente_bga.csv'),
  correcciones: path.join(__dirname, 'correcciones_manuales.csv'),
  cacheDir: path.join(ROOT, 'data', 'raw', 'osm_cache'),
  salidaDir: path.join(ROOT, 'data', 'processed'),
  userAgent: 'WiFiMap-Bucaramanga-academic-geocoder/1.0 (proyecto universitario)',
  nominatim: 'https://nominatim.openstreetmap.org',
  overpass: [
    'https://overpass-api.de/api/interpreter',
    'https://overpass.private.coffee/api/interpreter',
    'https://overpass.kumi.systems/api/interpreter',
  ],
  relacionMunicipio: 1423498, // OSM: Bucaramanga (municipio)
  bbox: { s: 7.03, w: -73.2, n: 7.18, e: -73.05 },
  umbralVerificado: 150,
  umbralAproximado: 400,
  umbralDuplicado: 30,
  fuenteNombre: 'Alcaldía de Bucaramanga - Oficina Asesora TIC, "BGA +conectada" (PDF)',
  fuenteUrl: 'https://www.bucaramanga.gov.co/atencion-y-servicios-a-la-ciudadania/zonas-wifi/',
};
const ARGS = new Set(process.argv.slice(2));
const REFRESCAR = ARGS.has('--refrescar');
const SIN_RED = ARGS.has('--sin-red');

// ------------------------------------------------------------------ utilidades
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const norm = (s) =>
  String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();

function leerCSV(file) {
  const txt = fs.readFileSync(file, 'utf8').replace(/^﻿/, '');
  const filas = [];
  let fila = [], campo = '', comillas = false;
  for (let i = 0; i < txt.length; i++) {
    const c = txt[i];
    if (comillas) {
      if (c === '"' && txt[i + 1] === '"') { campo += '"'; i++; }
      else if (c === '"') comillas = false;
      else campo += c;
    } else if (c === '"') comillas = true;
    else if (c === ',') { fila.push(campo); campo = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && txt[i + 1] === '\n') i++;
      fila.push(campo); campo = '';
      if (fila.some((v) => v !== '')) filas.push(fila);
      fila = [];
    } else campo += c;
  }
  if (campo !== '' || fila.length) { fila.push(campo); if (fila.some((v) => v !== '')) filas.push(fila); }
  const [cab, ...datos] = filas;
  return datos.map((f) => Object.fromEntries(cab.map((k, i) => [k.trim(), (f[i] ?? '').trim()])));
}

function escribirCSV(file, filas, columnas) {
  const esc = (v) => {
    if (v === null || v === undefined) return '';
    if (typeof v === 'number') return String(v);
    return `"${String(v).replace(/"/g, '""')}"`;
  };
  const lineas = [columnas.join(','), ...filas.map((f) => columnas.map((c) => esc(f[c])).join(','))];
  fs.writeFileSync(file, '﻿' + lineas.join('\r\n') + '\r\n', 'utf8'); // BOM: Excel abre bien las tildes
}

function haversine(a, b) { // a, b: [lon, lat] -> metros
  const R = 6371008.8, rad = Math.PI / 180;
  const dLat = (b[1] - a[1]) * rad, dLon = (b[0] - a[0]) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a[1] * rad) * Math.cos(b[1] * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

// Proyección local equirectangular (suficiente para escalas urbanas)
const LAT0 = 7.11, LON0 = -73.12;
const KX = 111320 * Math.cos(LAT0 * Math.PI / 180), KY = 110574;
const aXY = ([lon, lat]) => [(lon - LON0) * KX, (lat - LAT0) * KY];
const aLL = ([x, y]) => [x / KX + LON0, y / KY + LAT0];
const redondear = (v, d = 6) => Math.round(v * 10 ** d) / 10 ** d;

function puntoEnAnillo(p, anillo) {
  let dentro = false;
  for (let i = 0, j = anillo.length - 1; i < anillo.length; j = i++) {
    const [xi, yi] = anillo[i], [xj, yj] = anillo[j];
    if ((yi > p[1]) !== (yj > p[1]) && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) dentro = !dentro;
  }
  return dentro;
}
function puntoEnGeometria(p, geom) {
  const polis = geom.type === 'Polygon' ? [geom.coordinates] : geom.type === 'MultiPolygon' ? geom.coordinates : [];
  return polis.some((poli) => puntoEnAnillo(p, poli[0]) && !poli.slice(1).some((h) => puntoEnAnillo(p, h)));
}

// ------------------------------------------------------------------ caché + red
fs.mkdirSync(CFG.cacheDir, { recursive: true });
fs.mkdirSync(CFG.salidaDir, { recursive: true });
const cachePath = (n) => path.join(CFG.cacheDir, n);
const nomCacheFile = cachePath('nominatim.json');
const nomCache = !REFRESCAR && fs.existsSync(nomCacheFile) ? JSON.parse(fs.readFileSync(nomCacheFile, 'utf8')) : {};
let ultimaPeticion = 0, peticionesRed = 0;

async function nominatim(ruta, params) {
  const qs = new URLSearchParams({ format: 'jsonv2', 'accept-language': 'es', ...params }).toString();
  const url = `${CFG.nominatim}${ruta}?${qs}`;
  if (url in nomCache) return nomCache[url];
  if (SIN_RED) throw new Error(`Sin caché para ${url}`);
  for (let intento = 1; intento <= 4; intento++) {
    const espera = ultimaPeticion + 1100 - Date.now(); // máx. 1 petición por segundo
    if (espera > 0) await sleep(espera);
    ultimaPeticion = Date.now();
    try {
      const r = await fetch(url, { headers: { 'User-Agent': CFG.userAgent } });
      if (r.status === 429 || r.status >= 500) throw new Error(`HTTP ${r.status}`);
      const data = await r.json();
      peticionesRed++;
      nomCache[url] = data;
      fs.writeFileSync(nomCacheFile, JSON.stringify(nomCache));
      return data;
    } catch (e) {
      if (intento === 4) throw e;
      await sleep(2000 * intento);
    }
  }
}

async function overpass(nombreCache, consulta) {
  const file = cachePath(nombreCache);
  if (!REFRESCAR && fs.existsSync(file)) return JSON.parse(fs.readFileSync(file, 'utf8'));
  if (SIN_RED) throw new Error(`Sin caché: ${file}`);
  for (const url of CFG.overpass) {
    for (let intento = 1; intento <= 2; intento++) {
      try {
        const ac = new AbortController();
        const t = setTimeout(() => ac.abort(), 180000);
        const r = await fetch(url, {
          method: 'POST', signal: ac.signal,
          headers: { 'User-Agent': CFG.userAgent, 'Content-Type': 'application/x-www-form-urlencoded' },
          body: 'data=' + encodeURIComponent(consulta),
        });
        clearTimeout(t);
        const txt = await r.text();
        if (!r.ok || !txt.startsWith('{')) throw new Error(`HTTP ${r.status}`);
        fs.writeFileSync(file, txt);
        peticionesRed++;
        return JSON.parse(txt);
      } catch (e) {
        console.warn(`  Overpass ${url} intento ${intento}: ${e.message}`);
        await sleep(5000 * intento);
      }
    }
  }
  throw new Error('No fue posible descargar datos de Overpass');
}

// ------------------------------------------------------------------ red vial OSM
// Clave canónica de una vía: tipo|número+letra|sufijo   (sufijo: n = norte, o = oeste, e = este)
const TIPOS = { calle: 'calle', cl: 'calle', cll: 'calle', cale: 'calle', carrera: 'carrera', cra: 'carrera', kr: 'carrera', cr: 'carrera',
  diagonal: 'diagonal', diag: 'diagonal', dg: 'diagonal', transversal: 'transversal', transv: 'transversal', tv: 'transversal' };

function claveVia(texto) {
  let t = norm(texto)
    .replace(/^avenida (calle|carrera)\b/, '$1')
    .replace(/(\d)\s*oe\b/g, '$1 oeste').replace(/(\d)\s*w\b/g, '$1 oeste')
    .replace(/(\d[a-z]?)\s*n\b/g, '$1 norte');
  const m = t.match(/^(calle|cl|cll|cale|carrera|cra|kr|cr|diagonal|diag|dg|transversal|transv|tv)\s+(\d+)\s*([a-z](?![a-z]))?\s*(bis)?\s*(norte|oeste|occidente|este)?\b/);
  if (!m) return null;
  const suf = { norte: 'n', oeste: 'o', occidente: 'o', este: 'e' }[m[5]] || '';
  return { tipo: TIPOS[m[1]], num: Number(m[2]), letra: (m[3] || '') + (m[4] ? 'bis' : ''), suf };
}
const k = (v) => `${v.tipo}|${v.num}${v.letra}|${v.suf}`;

function construirIndiceVias(osm) {
  const porClave = new Map(), porNombre = new Map();
  for (const w of osm.elements) {
    if (!w.geometry || w.geometry.length < 2) continue;
    const linea = w.geometry.map((g) => aXY([g.lon, g.lat]));
    const c = claveVia(w.tags.name);
    if (c) { const kk = k(c); if (!porClave.has(kk)) porClave.set(kk, []); porClave.get(kk).push(linea); }
    const n = norm(w.tags.name);
    if (!porNombre.has(n)) porNombre.set(n, []);
    porNombre.get(n).push(linea);
  }
  return { porClave, porNombre };
}

// Intersecciones (o aproximaciones < 15 m) entre dos conjuntos de polilíneas
function distSegSeg(p1, p2, q1, q2) {
  const d = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  const proy = (p, a, b) => {
    const dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy;
    const t = l2 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2)) : 0;
    return [a[0] + t * dx, a[1] + t * dy];
  };
  // intersección propia
  const r = [p2[0] - p1[0], p2[1] - p1[1]], s = [q2[0] - q1[0], q2[1] - q1[1]];
  const den = r[0] * s[1] - r[1] * s[0];
  if (den !== 0) {
    const t = ((q1[0] - p1[0]) * s[1] - (q1[1] - p1[1]) * s[0]) / den;
    const u = ((q1[0] - p1[0]) * r[1] - (q1[1] - p1[1]) * r[0]) / den;
    if (t >= 0 && t <= 1 && u >= 0 && u <= 1) return { d: 0, p: [p1[0] + t * r[0], p1[1] + t * r[1]] };
  }
  let mejor = { d: Infinity };
  for (const [a, b, c] of [[p1, q1, q2], [p2, q1, q2]]) { const pr = proy(a, b, c); const dd = d(a, pr); if (dd < mejor.d) mejor = { d: dd, p: [(a[0] + pr[0]) / 2, (a[1] + pr[1]) / 2] }; }
  for (const [a, b, c] of [[q1, p1, p2], [q2, p1, p2]]) { const pr = proy(a, b, c); const dd = d(a, pr); if (dd < mejor.d) mejor = { d: dd, p: [(a[0] + pr[0]) / 2, (a[1] + pr[1]) / 2] }; }
  return mejor;
}

function cruces(lineasA, lineasB, tolerancia = 15) {
  const pts = [];
  for (const A of lineasA) for (const B of lineasB) {
    for (let i = 0; i < A.length - 1; i++) for (let j = 0; j < B.length - 1; j++) {
      const r = distSegSeg(A[i], A[i + 1], B[j], B[j + 1]);
      if (r.d <= tolerancia) pts.push(r.p);
    }
  }
  // agrupar puntos a menos de 60 m
  const grupos = [];
  for (const p of pts) {
    const g = grupos.find((gr) => Math.hypot(gr.c[0] - p[0], gr.c[1] - p[1]) < 60);
    if (g) { g.pts.push(p); g.c = [g.pts.reduce((s, q) => s + q[0], 0) / g.pts.length, g.pts.reduce((s, q) => s + q[1], 0) / g.pts.length]; }
    else grupos.push({ c: p, pts: [p] });
  }
  return grupos.map((g) => g.c);
}

// ------------------------------------------------------------------ direcciones colombianas
const OPUESTO = { calle: 'carrera', carrera: 'calle', diagonal: 'calle', transversal: 'calle', boulevard: 'carrera' };

function parsearVia(texto) {
  const t = norm(texto).replace(/\besquina\b/g, '').trim();
  const c = claveVia(t);
  if (c) return { ...c, texto: t };
  const nm = t.match(/^(av|avenida|bvr|bulevar|boulevard)\s+(.+)$/);
  if (nm) return { tipo: /^b/.test(nm[1]) ? 'boulevard' : 'avenida', nombre: nm[2].trim(), texto: t };
  return null;
}

// Devuelve { principal, cruce, placa } o null
function parsearDireccion(dir) {
  const partes = String(dir).split(/\s*(?:#|&|\sy\s)\s*/i);
  if (partes.length < 2) return null;
  const principal = parsearVia(partes[0]);
  if (!principal) return null;
  const der = norm(partes[1]).replace(/\besquina\b/g, '').trim();
  const explicito = parsearVia(der);
  if (explicito && (explicito.tipo !== principal.tipo || explicito.nombre)) return { principal, cruce: explicito, placa: null };
  const m = der.match(/^(\d+)\s*([a-z]{0,2})\s*(?:(\d+))?$/) || der.replace(/\s+/g, ' ').match(/^(\d+)\s*([a-z]{0,2})\s+(\d+)$/);
  if (!m) return null;
  const tipoCruce = OPUESTO[principal.tipo] || 'calle';
  const c = claveVia(`${tipoCruce} ${m[1]}${m[2] ? ' ' + m[2] : ''}`) || { tipo: tipoCruce, num: Number(m[1]), letra: '', suf: '' };
  return { principal, cruce: c, placa: m[3] ? Number(m[3]) : null };
}

function lineasDe(via, indice, zona) {
  if (via.nombre) {
    const n = via.nombre;
    const out = [];
    for (const [nombre, lineas] of indice.porNombre) if (nombre.includes(n)) out.push(...lineas);
    return out;
  }
  const variantes = [via];
  if (!via.suf && zona === 'Norte' && via.tipo === 'calle') variantes.push({ ...via, suf: 'n' });
  if (via.letra === 'e') variantes.push({ ...via, letra: '', suf: 'e' });
  return variantes.flatMap((v) => indice.porClave.get(k(v)) || []);
}

function geocodificarDireccion(reg, indice) {
  const p = parsearDireccion(reg.direccion);
  if (!p) return { ok: false, motivo: 'Dirección sin cruce de vías interpretable' };
  const L1 = lineasDe(p.principal, indice, reg.zona);
  const L2 = lineasDe(p.cruce, indice, reg.zona);
  if (!L1.length) return { ok: false, motivo: `Vía principal no encontrada en OSM (${p.principal.texto})` };
  if (!L2.length) return { ok: false, motivo: 'Vía de cruce no encontrada en OSM' };
  let candidatos = cruces(L1, L2);
  let virtual = false;
  if (!candidatos.length) {
    // Las vías no llegan a tocarse: cruce "virtual" si se acercan a <= 120 m (menor precisión)
    candidatos = cruces(L1, L2, 120);
    virtual = candidatos.length > 0;
  }
  if (!candidatos.length) return { ok: false, motivo: 'Las vías de la dirección no se cruzan en OSM (separadas > 120 m)' };
  // desplazamiento según la placa, hacia el siguiente cruce (número + 1)
  const ajustar = (c) => {
    if (!p.placa || p.cruce.nombre) return { xy: c, desplazado: false };
    const sig = lineasDe({ tipo: p.cruce.tipo, num: p.cruce.num + 1, letra: '', suf: p.cruce.suf }, indice, reg.zona);
    const sigPts = sig.length ? cruces(L1, sig) : [];
    const cercano = sigPts.map((q) => ({ q, d: Math.hypot(q[0] - c[0], q[1] - c[1]) })).filter((x) => x.d > 5 && x.d < 300).sort((a, b) => a.d - b.d)[0];
    if (!cercano) return { xy: c, desplazado: false };
    const f = Math.min(p.placa, cercano.d) / cercano.d;
    return { xy: [c[0] + (cercano.q[0] - c[0]) * f, c[1] + (cercano.q[1] - c[1]) * f], desplazado: true };
  };
  return { ok: true, candidatos: candidatos.map((c) => { const a = ajustar(c); return { ll: aLL(a.xy), desplazado: a.desplazado, virtual }; }) };
}

// ------------------------------------------------------------------ lugar por nombre (Nominatim)
const STOP = new Set(['de', 'la', 'el', 'los', 'las', 'y', 'del', 'norte', 'bga', 'bucaramanga', 'fundacion', 'cordero']);
const ROMANOS = { i: '1', ii: '2', iii: '3', iv: '4', v: '5', vi: '6', vii: '7', viii: '8', ix: '9', x: '10' };
const tokens = (s) => new Set(norm(s).split(' ').filter((t) => t && !STOP.has(t)).map((t) => ROMANOS[t] || t));
function similitud(a, b) {
  const A = tokens(a), B = tokens(b);
  if (!A.size || !B.size) return 0;
  let inter = 0; for (const t of A) if (B.has(t)) inter++;
  return (2 * inter) / (A.size + B.size);
}
const CATEGORIAS_EXCLUIDAS = new Set(['highway', 'boundary', 'place', 'landuse', 'railway']);

function variantesNombre(nombre) {
  const v = new Set([nombre]);
  v.add(nombre.replace(/\s+norte$/i, ''));
  for (const parte of nombre.split(/\s+-\s+/)) v.add(parte);
  return [...v].filter((x) => x.trim().length > 3);
}

async function buscarLugar(reg, limite) {
  const { s, w, n, e } = CFG.bbox;
  let mejor = null;
  for (const q of variantesNombre(reg.nombre)) {
    const res = await nominatim('/search', { q: `${q}, Bucaramanga, Santander, Colombia`, limit: 8, countrycodes: 'co', viewbox: `${w},${n},${e},${s}`, bounded: 1 });
    for (const r of res || []) {
      if (CATEGORIAS_EXCLUIDAS.has(r.category)) continue;
      const ll = [Number(r.lon), Number(r.lat)];
      if (!puntoEnGeometria(ll, limite)) continue;
      const sim = similitud(reg.nombre, r.name || r.display_name.split(',')[0]);
      if (sim < 0.6) continue;
      if (!mejor || sim > mejor.sim) {
        const bb = (r.boundingbox || []).map(Number);
        const tam = bb.length === 4 ? haversine([bb[2], bb[0]], [bb[3], bb[1]]) / 2 : 30;
        mejor = { ll, sim: redondear(sim, 2), nombre: r.name, tipo: `${r.category}/${r.type}`, osm: `${r.osm_type}/${r.osm_id}`, precision: Math.max(25, Math.round(tam)) };
      }
    }
    if (mejor && mejor.sim >= 0.99) break;
  }
  return mejor;
}

async function buscarBarrio(barrio, limite) {
  if (!barrio) return null;
  const res = await nominatim('/search', { q: `${barrio}, Bucaramanga, Santander, Colombia`, limit: 5, countrycodes: 'co' });
  for (const r of res || []) {
    const ll = [Number(r.lon), Number(r.lat)];
    if (!puntoEnGeometria(ll, limite)) continue;
    if (!['place', 'boundary', 'landuse'].includes(r.category)) continue;
    if (similitud(barrio, r.name || '') >= 0.6) return { ll, nombre: r.name };
  }
  return null;
}

async function barrioOSM(ll) {
  const r = await nominatim('/reverse', { lat: ll[1].toFixed(6), lon: ll[0].toFixed(6), zoom: 17, addressdetails: 1 });
  const a = (r && r.address) || {};
  return a.neighbourhood || a.suburb || a.quarter || a.residential || null;
}

// ------------------------------------------------------------------ proceso principal
async function main() {
  console.log('WiFiMap Bucaramanga — geocodificación de zonas WiFi\n');
  const registros = leerCSV(CFG.fuente);
  const correcciones = new Map(leerCSV(CFG.correcciones).filter((c) => c.id_fuente && c.latitud && c.longitud).map((c) => [Number(c.id_fuente), c]));
  console.log(`  Registros en la fuente: ${registros.length}  ·  correcciones manuales: ${correcciones.size}`);

  console.log('  Límite municipal (OSM relación ' + CFG.relacionMunicipio + ')…');
  const lim = await nominatim('/lookup', { osm_ids: `R${CFG.relacionMunicipio}`, polygon_geojson: 1, polygon_threshold: 0.0001 });
  const limite = lim[0].geojson;

  console.log('  Red vial con nombre (Overpass)…');
  const { s, w, n, e } = CFG.bbox;
  const osmVias = await overpass('vias_bucaramanga.json', `[out:json][timeout:120];way["highway"]["name"](${s},${w},${n},${e});out tags geom;`);
  const indice = construirIndiceVias(osmVias);
  console.log(`  Vías indexadas: ${osmVias.elements.length}\n`);

  const resultados = [];
  for (const reg of registros) {
    const id = Number(reg.id_fuente);
    process.stdout.write(`  [${String(id).padStart(2)}] ${reg.nombre.slice(0, 48).padEnd(48)} `);
    const obs = reg.observaciones_fuente ? [reg.observaciones_fuente] : [];
    const lugar = await buscarLugar(reg, limite);
    const barrioRef = await buscarBarrio(reg.barrio, limite);
    const dir = geocodificarDireccion(reg, indice);

    // elegir el cruce: el más cercano al lugar encontrado o al centro del barrio
    let puntoDir = null;
    if (dir.ok) {
      const dentro = dir.candidatos.filter((c) => puntoEnGeometria(c.ll, limite));
      const ref = lugar?.ll || barrioRef?.ll;
      if (dentro.length === 1) puntoDir = dentro[0];
      else if (dentro.length > 1 && ref) puntoDir = dentro.map((c) => ({ ...c, d: haversine(c.ll, ref) })).sort((a, b) => a.d - b.d)[0];
      else if (dentro.length > 1) obs.push(`Cruce ambiguo: ${dentro.length} ubicaciones posibles`);
      else obs.push('El cruce de vías cae fuera del municipio');
    } else obs.push(dir.motivo);

    let estado, metodo, ll = null, precision = null, distMetodos = null;
    const corr = correcciones.get(id);
    if (lugar && puntoDir) distMetodos = Math.round(haversine(lugar.ll, puntoDir.ll));

    if (corr) {
      estado = 'verificado'; metodo = 'manual_qgis'; ll = [Number(corr.longitud), Number(corr.latitud)]; precision = 10;
      obs.push(`Corrección manual: ${corr.verificado_por || 's/d'} ${corr.fecha || ''} ${corr.nota || ''}`.trim());
    } else if (lugar && puntoDir) {
      if (distMetodos <= CFG.umbralVerificado) { estado = 'verificado'; metodo = 'lugar_osm+direccion'; ll = lugar.ll; precision = Math.min(lugar.precision, 50); }
      else if (distMetodos <= CFG.umbralAproximado) { estado = 'aproximado'; metodo = 'lugar_osm+direccion'; ll = lugar.ll; precision = distMetodos; obs.push(`Lugar y dirección difieren ${distMetodos} m`); }
      else { estado = 'pendiente'; metodo = 'conflicto'; obs.push(`Conflicto: lugar OSM y dirección difieren ${distMetodos} m`); }
    } else if (lugar) {
      estado = 'aproximado'; metodo = 'lugar_osm'; ll = lugar.ll; precision = lugar.precision;
    } else if (puntoDir) {
      estado = 'aproximado'; metodo = puntoDir.desplazado ? 'direccion_placa' : 'direccion_cruce'; ll = puntoDir.ll;
      precision = puntoDir.virtual ? 120 : puntoDir.desplazado ? 40 : 80;
      if (puntoDir.virtual) obs.push('Cruce virtual: las vías no se tocan en OSM');
    } else {
      estado = 'pendiente'; metodo = 'sin_resultado';
    }
    if (ll && !puntoEnGeometria(ll, limite)) { obs.push('Coordenada fuera del municipio: descartada'); ll = null; estado = 'pendiente'; }

    let barrio_osm = null, coincide_barrio = null, dist_barrio_m = null;
    if (ll) {
      barrio_osm = await barrioOSM(ll);
      coincide_barrio = reg.barrio && barrio_osm ? similitud(reg.barrio, barrio_osm) >= 0.6 : null;
      if (barrioRef) dist_barrio_m = Math.round(haversine(ll, barrioRef.ll));
      if (dist_barrio_m !== null && dist_barrio_m > 1500) obs.push(`A ${dist_barrio_m} m del centro del barrio indicado`);
      // Solo dirección y cae en otro barrio lejano (o sin referencia del barrio): no es confiable
      if (metodo.startsWith('direccion_') && coincide_barrio === false && (dist_barrio_m === null || dist_barrio_m > 1000)) {
        obs.push(`Dirección ubicada en el barrio "${barrio_osm}" y no en "${reg.barrio}": se descarta`);
        estado = 'pendiente'; metodo = 'inconsistencia_barrio'; ll = null; precision = null;
      }
    }

    resultados.push({
      id, id_fuente: id, nombre: reg.nombre, direccion: reg.direccion, barrio: reg.barrio, zona: reg.zona,
      latitud: ll ? redondear(ll[1]) : null, longitud: ll ? redondear(ll[0]) : null,
      fuente: CFG.fuenteNombre, url_fuente: CFG.fuenteUrl, fecha_consulta: new Date().toISOString().slice(0, 10),
      estado_geocodificacion: estado, metodo_geocodificacion: metodo, precision_m: precision,
      dist_metodos_m: distMetodos, lugar_osm: lugar ? `${lugar.nombre} (${lugar.tipo}, ${lugar.osm})` : null,
      barrio_osm, coincide_barrio, dist_barrio_m, observaciones: obs.join(' | '),
    });
    console.log(estado);
  }

  // ---------------------------------------------------------------- validaciones
  const val = [];
  const ids = resultados.map((r) => r.id);
  val.push(['Identificadores únicos', new Set(ids).size === ids.length]);
  const conCoord = resultados.filter((r) => r.latitud !== null);
  val.push(['Sin coordenadas nulas en verificados/aproximados', resultados.filter((r) => r.estado_geocodificacion !== 'pendiente').every((r) => r.latitud !== null && r.longitud !== null)]);
  val.push(['Pendientes sin coordenadas', resultados.filter((r) => r.estado_geocodificacion === 'pendiente').every((r) => r.latitud === null)]);
  val.push(['Todos los puntos dentro del municipio de Bucaramanga', conCoord.every((r) => puntoEnGeometria([r.longitud, r.latitud], limite))]);

  const porDir = new Map();
  for (const r of resultados) { const kd = norm(r.direccion); porDir.set(kd, [...(porDir.get(kd) || []), r.id]); }
  const dupDir = [...porDir.values()].filter((v) => v.length > 1);
  const dupPts = [];
  for (let i = 0; i < conCoord.length; i++) for (let j = i + 1; j < conCoord.length; j++) {
    const d = haversine([conCoord[i].longitud, conCoord[i].latitud], [conCoord[j].longitud, conCoord[j].latitud]);
    if (d < CFG.umbralDuplicado) dupPts.push([conCoord[i].id, conCoord[j].id, Math.round(d)]);
  }
  for (const [a, b, d] of dupPts) for (const r of resultados.filter((x) => x.id === a || x.id === b)) {
    r.observaciones = [r.observaciones, `Posible duplicado espacial con ${r.id === a ? b : a} (${d} m)`].filter(Boolean).join(' | ');
  }

  // ---------------------------------------------------------------- salidas
  const COLS = ['id', 'id_fuente', 'nombre', 'direccion', 'barrio', 'zona', 'latitud', 'longitud', 'fuente', 'url_fuente', 'fecha_consulta',
    'estado_geocodificacion', 'metodo_geocodificacion', 'precision_m', 'dist_metodos_m', 'lugar_osm', 'barrio_osm', 'coincide_barrio', 'dist_barrio_m', 'observaciones'];
  const out = (f) => path.join(CFG.salidaDir, f);

  const geojson = {
    type: 'FeatureCollection', name: 'wifi_bucaramanga',
    metadata: { descripcion: 'Ubicaciones puntuales de zonas WiFi públicas de Bucaramanga. No representan área de cobertura.',
      fuente: CFG.fuenteNombre, url: CFG.fuenteUrl, crs: 'EPSG:4326', geocodificacion: 'OpenStreetMap (Nominatim + Overpass), © OpenStreetMap contributors, ODbL 1.0',
      generado: new Date().toISOString() },
    features: conCoord.map((r) => ({ type: 'Feature', id: r.id, geometry: { type: 'Point', coordinates: [r.longitud, r.latitud] },
      properties: Object.fromEntries(COLS.map((c) => [c, r[c]])) })),
  };
  fs.writeFileSync(out('wifi_bucaramanga.geojson'), JSON.stringify(geojson, null, 2));
  escribirCSV(out('wifi_bucaramanga.csv'), resultados, COLS);
  const revision = resultados.filter((r) => r.estado_geocodificacion !== 'verificado');
  escribirCSV(out('wifi_revision.csv'), revision, ['id', 'nombre', 'direccion', 'barrio', 'zona', 'estado_geocodificacion', 'metodo_geocodificacion', 'latitud', 'longitud', 'precision_m', 'lugar_osm', 'barrio_osm', 'observaciones']);

  let gpkg = 'no generado';
  try {
    const gp = out('wifi_bucaramanga.gpkg');
    if (fs.existsSync(gp)) fs.unlinkSync(gp);
    execFileSync('ogr2ogr', ['-f', 'GPKG', gp, out('wifi_bucaramanga.geojson'), '-nln', 'wifi_zonas', '-a_srs', 'EPSG:4326'], { stdio: 'pipe' });
    gpkg = 'generado';
  } catch (e) { gpkg = `no generado (ogr2ogr: ${String(e.message).split('\n')[0]})`; }

  // ---------------------------------------------------------------- reporte
  const cuenta = (est) => resultados.filter((r) => r.estado_geocodificacion === est).length;
  const nV = cuenta('verificado'), nA = cuenta('aproximado'), nP = cuenta('pendiente');
  const tabla = (filas) => ['| ID | Nombre | Dirección | Estado | Método | Observaciones |', '|---|---|---|---|---|---|',
    ...filas.map((r) => `| ${r.id} | ${r.nombre} | ${r.direccion} | ${r.estado_geocodificacion} | ${r.metodo_geocodificacion} | ${r.observaciones || ''} |`)].join('\n');
  const md = `# Reporte de geocodificación — zonas WiFi de Bucaramanga

Generado: ${new Date().toISOString()}
Fuente: ${CFG.fuenteNombre} — ${CFG.fuenteUrl}
Geocodificación: OpenStreetMap (Nominatim + Overpass) · © OpenStreetMap contributors (ODbL 1.0)

> Esta capa representa **ubicaciones puntuales**, no áreas de cobertura WiFi.

## Resumen

| Concepto | Cantidad |
|---|---|
| Registros extraídos de la fuente | ${resultados.length} |
| Verificados | ${nV} |
| Aproximados | ${nA} |
| Pendientes (sin coordenadas) | ${nP} |
| **Con coordenadas (verificados + aproximados)** | **${conCoord.length}** |
| Mínimo exigido por la rúbrica | 50 |

GeoPackage: ${gpkg}. Peticiones de red en esta ejecución: ${peticionesRed} (el resto desde caché).

## Validaciones

| Validación | Resultado |
|---|---|
${val.map(([t, ok]) => `| ${t} | ${ok ? '✅ Cumple' : '❌ No cumple'} |`).join('\n')}
| Direcciones repetidas en la fuente | ${dupDir.length ? dupDir.map((v) => v.join(' y ')).join('; ') : 'Ninguna'} |
| Puntos a menos de ${CFG.umbralDuplicado} m entre sí | ${dupPts.length ? dupPts.map(([a, b, d]) => `${a}-${b} (${d} m)`).join('; ') : 'Ninguno'} |

## Criterios

- **verificado**: el lugar encontrado por nombre en OSM y el cruce de la dirección coinciden a ≤ ${CFG.umbralVerificado} m, o hay corrección manual.
- **aproximado**: un solo método dio resultado, o ambos difieren entre ${CFG.umbralVerificado} y ${CFG.umbralAproximado} m.
- **pendiente**: sin resultado, conflicto > ${CFG.umbralAproximado} m o fuera del municipio. No se le asignan coordenadas.

## Pendientes (${nP})

${tabla(resultados.filter((r) => r.estado_geocodificacion === 'pendiente'))}

## Aproximados (${nA})

${tabla(resultados.filter((r) => r.estado_geocodificacion === 'aproximado'))}

## Verificados (${nV})

${tabla(resultados.filter((r) => r.estado_geocodificacion === 'verificado'))}

## Cómo corregir

1. Abrir \`wifi_bucaramanga.gpkg\` en QGIS sobre OpenStreetMap o imagen satelital.
2. Ubicar el lugar real y copiar sus coordenadas (EPSG:4326).
3. Agregar una fila en \`database/scripts/geocodificacion/correcciones_manuales.csv\`.
4. Volver a ejecutar el script (usa la caché, no repite consultas).
`;
  fs.writeFileSync(out('reporte_geocodificacion.md'), md);

  console.log(`\n  Verificados: ${nV} · Aproximados: ${nA} · Pendientes: ${nP} · Con coordenadas: ${conCoord.length}`);
  console.log(`  Validaciones: ${val.map(([t, ok]) => `${ok ? 'OK' : 'FALLA'} ${t}`).join(' | ')}`);
  console.log(`  GeoPackage: ${gpkg}`);
  console.log(`  Salidas en ${CFG.salidaDir}`);
}

main().catch((e) => { console.error('\nERROR:', e.message); process.exit(1); });
