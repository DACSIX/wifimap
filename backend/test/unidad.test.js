// Pruebas unitarias (no requieren base de datos ni GeoServer):  npm run test:unit
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { crearLimitador } = require('../src/utils/limitador');
const geoserver = require('../src/services/geoserver.service');

// Respuesta mínima de Express para probar middlewares
function respuesta() {
  return {
    codigo: 200, cabeceras: {}, cuerpo: null,
    status(c) { this.codigo = c; return this; },
    set(k, v) { this.cabeceras[k] = v; return this; },
    json(b) { this.cuerpo = b; return this; },
  };
}

test('limitador: deja pasar hasta el máximo y luego responde 429 con Retry-After', () => {
  const lim = crearLimitador({ ventanaMs: 60000, max: 3 });
  const req = { ip: '10.0.0.1' };
  let pasaron = 0;
  for (let i = 0; i < 3; i++) lim.middleware(req, respuesta(), () => { pasaron += 1; });
  const res = respuesta();
  lim.middleware(req, res, () => { pasaron += 1; });
  assert.equal(pasaron, 3);
  assert.equal(res.codigo, 429);
  assert.ok(Number(res.cabeceras['Retry-After']) > 0);
  // Otra IP no se ve afectada
  let otra = false;
  lim.middleware({ ip: '10.0.0.2' }, respuesta(), () => { otra = true; });
  assert.ok(otra);
});

test('limitador: modo bloqueo solo cuenta los fallos y se reinicia con un acierto', () => {
  const lim = crearLimitador({ ventanaMs: 60000, max: 2 });
  const req = { ip: '10.0.0.3' };
  let pasa = 0;
  lim.bloqueo(req, respuesta(), () => { pasa += 1; });
  lim.sumar(req); lim.sumar(req);
  const res = respuesta();
  lim.bloqueo(req, res, () => { pasa += 1; });
  assert.equal(pasa, 1);
  assert.equal(res.codigo, 429);
  lim.reiniciar(req);
  lim.bloqueo(req, respuesta(), () => { pasa += 1; });
  assert.equal(pasa, 2);
});

test('limitador: la ventana expira', async () => {
  const lim = crearLimitador({ ventanaMs: 30, max: 1 });
  const req = { ip: '10.0.0.4' };
  lim.middleware(req, respuesta(), () => {});
  const res = respuesta();
  lim.middleware(req, res, () => {});
  assert.equal(res.codigo, 429);
  await new Promise((r) => setTimeout(r, 40));
  let paso = false;
  lim.middleware(req, respuesta(), () => { paso = true; });
  assert.ok(paso);
});

test('proxy OGC: solo operaciones de lectura', { skip: !geoserver.configurado && 'GeoServer no configurado' }, () => {
  const capa = geoserver.capasPublicadas[0];
  assert.ok(geoserver.construirUrl('wms', { request: 'GetMap', layers: capa }).url);
  assert.ok(geoserver.construirUrl('wfs', { request: 'GetFeature', typeNames: capa }).url);
  assert.equal(geoserver.construirUrl('wfs', { request: 'Transaction' }).status, 400);
  assert.equal(geoserver.construirUrl('wms', {}).status, 400);
  assert.equal(geoserver.construirUrl('wcs', { request: 'GetCoverage' }).status, 400);
});

test('proxy OGC: lista blanca de capas y parámetros bloqueados', { skip: !geoserver.configurado && 'GeoServer no configurado' }, () => {
  const capa = geoserver.capasPublicadas[0];
  assert.equal(geoserver.construirUrl('wms', { request: 'GetMap', layers: `${capa},otro:secreta` }).status, 403);
  assert.equal(geoserver.construirUrl('wms', { request: 'GetMap', layers: capa, sld: 'http://malicioso/x.sld' }).status, 400);
  assert.equal(geoserver.construirUrl('wms', { request: 'GetMap', layers: capa, SLD_BODY: '<x/>' }).status, 400);
  // El servicio siempre lo fija el backend
  const { url } = geoserver.construirUrl('wms', { request: 'GetMap', layers: capa, service: 'WFS' });
  assert.match(url, /service=WMS/);
  assert.doesNotMatch(url, /service=WFS/);
});
