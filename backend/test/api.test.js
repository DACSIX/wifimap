// Pruebas de integración de la API REST contra la base de datos real:  npm test
//
// - Levanta la aplicación en un puerto libre (no usa el servidor que esté corriendo).
// - Crea dos cuentas temporales (prueba_<aleatorio>@wifimap.test) con contraseñas aleatorias,
//   promueve una a administrador y al final BORRA esas cuentas y los eventos que generaron.
// - No usa las cuentas de prueba de usuarios_demo.json ni ninguna credencial escrita aquí.
// - Si la base de datos no está disponible, las pruebas se omiten.
const { describe, test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const app = require('../src/app');
const env = require('../src/config/env');
const db = require('../src/config/db');
const usuarios = require('../src/services/usuarios.service');
const geoserver = require('../src/services/geoserver.service');

let base;
let servidor;
let bdLista = false;
let idInicial = 0;
const inicio = new Date();
const sufijo = crypto.randomBytes(4).toString('hex');
const cuentas = {
  usuario: { nombre: 'Prueba Usuario', correo: `prueba_u_${sufijo}@wifimap.test`, password: crypto.randomBytes(12).toString('base64url') },
  admin: { nombre: 'Prueba Admin', correo: `prueba_a_${sufijo}@wifimap.test`, password: crypto.randomBytes(12).toString('base64url') },
};
const tokens = {};
const ids = {};
let zona; // una zona WiFi real

async function api(metodo, ruta, { token, cuerpo, crudo } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (cuerpo !== undefined) headers['Content-Type'] = 'application/json';
  const r = await fetch(`${base}${ruta}`, { method: metodo, headers, body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo) });
  if (crudo) return r;
  const texto = await r.text();
  let datos;
  try { datos = JSON.parse(texto); } catch { datos = texto; }
  return { status: r.status, datos, headers: r.headers };
}
const esperar = (ms) => new Promise((r) => setTimeout(r, ms));

before(async () => {
  const estado = await db.checkConnection();
  bdLista = estado.conectada && estado.aplicacion.usuario && estado.aplicacion.reporte;
  if (!bdLista) return;
  await usuarios.iniciar();
  idInicial = (await db.query('SELECT coalesce(max(id), 0)::bigint AS m FROM public.reporte')).rows[0].m;
  await new Promise((ok) => { servidor = app.listen(0, '127.0.0.1', ok); });
  base = `http://127.0.0.1:${servidor.address().port}/api`;
});

after(async () => {
  if (bdLista) {
    await esperar(600); // los eventos se registran sin bloquear la respuesta
    const lista = Object.values(ids);
    await db.query(
      `DELETE FROM public.reporte WHERE id > $1 AND (usuario_id = ANY($2::int[])
         OR (usuario_id IS NULL AND (usuario_correo = ANY($3::text[]) OR (usuario_rol = 'invitado' AND fecha >= $4))))`,
      [idInicial, lista, Object.values(cuentas).map((c) => c.correo), inicio]);
    await db.query('DELETE FROM public.usuario WHERE id = ANY($1::int[])', [lista]);
  }
  if (servidor) await new Promise((ok) => servidor.close(ok));
  if (db.pool) await db.pool.end();
});

// La base de datos se comprueba en before(): la omisión se decide dentro de cada prueba
const prueba = (nombre, fn) => test(nombre, async (t) => {
  if (!bdLista) return t.skip('Base de datos no disponible');
  return fn(t);
});
const pruebaGs = (nombre, fn) => test(nombre, async (t) => {
  if (!bdLista) return t.skip('Base de datos no disponible');
  if (!geoserver.configurado) return t.skip('GeoServer no configurado');
  return fn(t);
});

describe('Estado y configuración', () => {
  prueba('GET /health informa PostGIS conectado', async () => {
    const { status, datos } = await api('GET', '/health');
    assert.equal(status, 200);
    assert.equal(datos.estado, 'ok');
    assert.equal(datos.baseDatos.conectada, true);
    assert.equal(datos.almacenUsuarios, 'postgis');
  });

  prueba('GET /config no expone credenciales ni la URL interna de GeoServer', async () => {
    const { status, datos } = await api('GET', '/config');
    assert.equal(status, 200);
    const texto = JSON.stringify(datos);
    assert.doesNotMatch(texto, /password|contrase/i);
    if (env.geoserver.password) assert.ok(!texto.includes(env.geoserver.password));
    if (env.geoserver.url) assert.ok(!texto.includes(env.geoserver.url));
    assert.equal(datos.geoserver.wms, '/api/ogc/wms');
  });

  prueba('cabeceras de seguridad (CSP, nosniff, sin X-Powered-By)', async () => {
    const r = await fetch(base.replace(/\/api$/, '/'));
    const csp = r.headers.get('content-security-policy') || '';
    assert.match(csp, /script-src 'self' https:\/\/cdnjs\.cloudflare\.com/);
    assert.match(csp, /object-src 'none'/);
    assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(r.headers.get('x-powered-by'), null);
  });

  prueba('endpoint inexistente → 404 JSON', async () => {
    const { status, datos } = await api('GET', '/no-existe');
    assert.equal(status, 404);
    assert.ok(datos.error);
  });
});

describe('Capa temática y búsqueda (públicas)', () => {
  prueba('GET /wifi devuelve un FeatureCollection con al menos 50 zonas', async () => {
    const { status, datos } = await api('GET', '/wifi');
    assert.equal(status, 200);
    assert.equal(datos.type, 'FeatureCollection');
    assert.ok(datos.features.length >= 50, `solo ${datos.features.length} zonas`);
    const f = datos.features[0];
    assert.equal(f.geometry.type, 'Point');
    assert.ok(f.properties.nombre);
    zona = f.properties.id;
  });

  prueba('GET /wifi/:id y 404 para una zona inexistente', async () => {
    assert.equal((await api('GET', `/wifi/${zona}`)).status, 200);
    assert.equal((await api('GET', '/wifi/999999')).status, 404);
  });

  prueba('GET /wifi/filtros', async () => {
    const { status, datos } = await api('GET', '/wifi/filtros');
    assert.equal(status, 200);
    assert.ok(datos.comunas.length > 0);
  });

  prueba('GET /buscar encuentra elementos de varias capas y /elementos devuelve su ficha', async () => {
    const { status, datos } = await api('GET', '/buscar?q=cabecera');
    assert.equal(status, 200);
    assert.ok(datos.resultados.length > 0);
    const r = datos.resultados.find((x) => x.tipo !== 'wifi') || datos.resultados[0];
    const ficha = await api('GET', `/elementos/${r.tipo}/${encodeURIComponent(r.id)}`);
    assert.equal(ficha.status, 200);
    assert.equal(ficha.datos.type, 'Feature');
    assert.equal((await api('GET', '/elementos/planeta/1')).status, 400);
  });

  prueba('POST /eventos: consulta y búsqueda de invitado; validaciones', async () => {
    assert.equal((await api('POST', '/eventos', { cuerpo: { tipo: 'consulta_elemento', zona } })).status, 201);
    assert.equal((await api('POST', '/eventos', { cuerpo: { tipo: 'busqueda', q: 'parque', total: 3 } })).status, 201);
    assert.equal((await api('POST', '/eventos', { cuerpo: { tipo: 'busqueda', q: 'x' } })).status, 400);
    assert.equal((await api('POST', '/eventos', { cuerpo: { tipo: 'ruta' } })).status, 400);
    assert.equal((await api('POST', '/eventos', { cuerpo: { tipo: 'consulta_elemento', zona: 999999 } })).status, 404);
  });
});

describe('Autenticación', () => {
  prueba('registro crea la cuenta (hash bcrypt) y devuelve un token', async () => {
    for (const [clave, c] of Object.entries(cuentas)) {
      const { status, datos } = await api('POST', '/auth/registro', { cuerpo: c });
      assert.equal(status, 201);
      assert.ok(datos.token);
      assert.equal(datos.usuario.rol, 'usuario');
      assert.equal(datos.usuario.password_hash, undefined);
      ids[clave] = datos.usuario.id;
    }
    const { rows } = await db.query('SELECT password_hash FROM public.usuario WHERE id = $1', [ids.usuario]);
    assert.match(rows[0].password_hash, /^\$2[aby]\$/);
    assert.ok(!rows[0].password_hash.includes(cuentas.usuario.password));
    // El administrador de prueba se promueve directamente en la base de datos
    await db.query("UPDATE public.usuario SET rol = 'admin' WHERE id = $1", [ids.admin]);
  });

  prueba('registro: validaciones y correo duplicado', async () => {
    assert.equal((await api('POST', '/auth/registro', { cuerpo: cuentas.usuario })).status, 409);
    assert.equal((await api('POST', '/auth/registro', { cuerpo: { ...cuentas.usuario, correo: cuentas.usuario.correo.toUpperCase() } })).status, 409);
    assert.equal((await api('POST', '/auth/registro', { cuerpo: { nombre: 'X', correo: 'no-es-correo', password: 'abcdefgh' } })).status, 400);
    assert.equal((await api('POST', '/auth/registro', { cuerpo: { nombre: 'X', correo: `x_${sufijo}@wifimap.test`, password: '123' } })).status, 400);
    assert.equal((await api('POST', '/auth/registro', { cuerpo: {} })).status, 400);
  });

  prueba('login correcto e incorrecto', async () => {
    for (const [clave, c] of Object.entries(cuentas)) {
      const { status, datos } = await api('POST', '/auth/login', { cuerpo: { correo: c.correo, password: c.password } });
      assert.equal(status, 200);
      tokens[clave] = datos.token;
    }
    assert.equal((await api('POST', '/auth/login', { cuerpo: { correo: cuentas.usuario.correo, password: 'incorrecta' } })).status, 401);
    assert.equal((await api('POST', '/auth/login', { cuerpo: { correo: `nadie_${sufijo}@wifimap.test`, password: 'x' } })).status, 401);
  });

  prueba('perfil: requiere token válido', async () => {
    assert.equal((await api('GET', '/auth/perfil')).status, 401);
    assert.equal((await api('GET', '/auth/perfil', { token: 'token.falso.x' })).status, 401);
    const { status, datos } = await api('GET', '/auth/perfil', { token: tokens.usuario });
    assert.equal(status, 200);
    assert.equal(datos.usuario.correo, cuentas.usuario.correo);
  });
});

describe('Análisis espacial (PostGIS)', () => {
  const P = { lat: 7.1193, lng: -73.1227 };

  prueba('los análisis requieren sesión', async () => {
    assert.equal((await api('POST', '/analisis/buffer', { cuerpo: { ...P, radio: 500 } })).status, 401);
    assert.equal((await api('GET', `/analisis/cercanas?lat=${P.lat}&lng=${P.lng}`)).status, 401);
  });

  prueba('buffer de 500 m: polígono, zonas y área coherente', async () => {
    const { status, datos } = await api('POST', '/analisis/buffer', { token: tokens.usuario, cuerpo: { ...P, radio: 500 } });
    assert.equal(status, 200);
    assert.match(datos.buffer.type, /Polygon/);
    assert.ok(Array.isArray(datos.zonas));
    const teorica = Math.PI * 500 * 500;
    assert.ok(Math.abs(datos.area_m2 - teorica) / teorica < 0.02, `área ${datos.area_m2}`);
  });

  prueba('buffer: radio fuera de rango o punto fuera del municipio → 400', async () => {
    assert.equal((await api('POST', '/analisis/buffer', { token: tokens.usuario, cuerpo: { ...P, radio: env.radioMax + 1 } })).status, 400);
    assert.equal((await api('POST', '/analisis/buffer', { token: tokens.usuario, cuerpo: { lat: 4.6, lng: -74.08, radio: 500 } })).status, 400);
  });

  prueba('proximidad: 3 zonas ordenadas por distancia', async () => {
    const { status, datos } = await api('GET', `/analisis/cercanas?lat=${P.lat}&lng=${P.lng}&n=3`, { token: tokens.usuario });
    assert.equal(status, 200);
    assert.equal(datos.zonas.length, 3);
    const d = datos.zonas.map((z) => z.distancia_m);
    assert.deepEqual([...d].sort((a, b) => a - b), d);
  });

  prueba('área de un polígono dibujado', async () => {
    const geometry = { type: 'Polygon', coordinates: [[[-73.125, 7.115], [-73.115, 7.115], [-73.115, 7.125], [-73.125, 7.125], [-73.125, 7.115]]] };
    const { status, datos } = await api('POST', '/analisis/poligono', { token: tokens.usuario, cuerpo: { geometry } });
    assert.equal(status, 200);
    assert.ok(datos.area_m2 > 1e6 && datos.area_m2 < 1.3e6, `área ${datos.area_m2}`);
    const malo = await api('POST', '/analisis/poligono', { token: tokens.usuario, cuerpo: { geometry: { type: 'Polygon', coordinates: 'x' } } });
    assert.equal(malo.status, 400);
  });

  prueba('indicadores por comuna y por barrio', async () => {
    const c = await api('GET', '/analisis/comunas', { token: tokens.usuario });
    assert.equal(c.status, 200);
    assert.ok(c.datos.features.length > 0);
    assert.equal((await api('GET', '/analisis/barrios-acceso', { token: tokens.usuario })).status, 200);
  });
});

describe('Rutas (pgRouting)', () => {
  const origen = { lat: 7.1193, lng: -73.1227 };

  prueba('ruta a pie y en carro hasta una zona WiFi', async () => {
    for (const modo of ['pie', 'carro']) {
      const { status, datos } = await api('POST', '/rutas', { token: tokens.usuario, cuerpo: { origen, zona, modo } });
      assert.equal(status, 200, JSON.stringify(datos));
      assert.equal(datos.modo, modo);
      assert.equal(datos.geometria.type, 'LineString');
      assert.ok(datos.distancia_m > 0 && datos.duracion_s > 0);
      assert.ok(datos.distancia_m >= datos.linea_recta_m * 0.95, 'la ruta no puede ser más corta que la línea recta');
      assert.ok(datos.pasos.length > 0);
    }
  });

  prueba('la zona más cercana por calles', async () => {
    const { status, datos } = await api('POST', '/rutas/cercana', { token: tokens.usuario, cuerpo: { origen, modo: 'pie' } });
    assert.equal(status, 200);
    assert.ok(datos.candidatas.length > 0);
    const menor = Math.min(...datos.candidatas.filter((c) => c.duracion_s != null).map((c) => c.duracion_s));
    assert.equal(datos.duracion_s, menor);
  });

  prueba('rutas: validaciones', async () => {
    assert.equal((await api('POST', '/rutas', { cuerpo: { origen, zona } })).status, 401);
    assert.equal((await api('POST', '/rutas', { token: tokens.usuario, cuerpo: { origen: { lat: 4.6, lng: -74.08 }, zona } })).status, 400);
    assert.equal((await api('POST', '/rutas', { token: tokens.usuario, cuerpo: { origen, zona, modo: 'avion' } })).status, 400);
    assert.equal((await api('POST', '/rutas', { token: tokens.usuario, cuerpo: { origen } })).status, 400);
  });
});

describe('Reportes (tabla REPORTE)', () => {
  prueba('reporte ciudadano del estado de una zona', async () => {
    const ok = await api('POST', `/zonas/${zona}/reportes`, { token: tokens.usuario, cuerpo: { estado: 'lenta', comentario: 'Prueba automática' } });
    assert.equal(ok.status, 201);
    assert.equal((await api('POST', `/zonas/${zona}/reportes`, { cuerpo: { estado: 'lenta' } })).status, 401);
    assert.equal((await api('POST', `/zonas/${zona}/reportes`, { token: tokens.usuario, cuerpo: { estado: 'excelente' } })).status, 400);
    assert.equal((await api('POST', '/zonas/999999/reportes', { token: tokens.usuario, cuerpo: { estado: 'lenta' } })).status, 404);
  });

  prueba('mis consultas: cada acción quedó registrada con su geometría', async () => {
    await esperar(500);
    const { status, datos } = await api('GET', '/reportes/mios', { token: tokens.usuario });
    assert.equal(status, 200);
    const porTipo = Object.fromEntries(datos.eventos.map((e) => [e.tipo_evento, e]));
    for (const t of ['registro', 'inicio_sesion', 'buffer', 'proximidad', 'area', 'interseccion', 'ruta', 'reporte_zona']) {
      assert.ok(porTipo[t], `falta el evento ${t}`);
    }
    assert.equal(porTipo.buffer.tipo_geometria, 'POLYGON');
    assert.equal(porTipo.ruta.tipo_geometria, 'LINESTRING');
    assert.equal(porTipo.reporte_zona.tipo_geometria, 'POINT');
    assert.equal(porTipo.reporte_zona.detalle.estado, 'lenta');
    assert.ok(datos.eventos.every((e) => e.usuario_id === ids.usuario));
  });

  prueba('los eventos de invitado se guardan sin usuario', async () => {
    const { rows } = await db.query(
      `SELECT tipo_evento, usuario_id, GeometryType(geom) AS g FROM public.reporte
        WHERE id > $1 AND usuario_rol = 'invitado' AND tipo_evento = 'consulta_elemento'`, [idInicial]);
    assert.ok(rows.length > 0);
    assert.ok(rows.every((r) => r.usuario_id === null));
  });

  prueba('un usuario normal no accede a la administración', async () => {
    for (const ruta of ['/reportes', '/reportes/resumen', '/reportes/geojson', '/reportes/exportar.csv', '/usuarios']) {
      assert.equal((await api('GET', ruta, { token: tokens.usuario })).status, 403, ruta);
      assert.equal((await api('GET', ruta)).status, 401, ruta);
    }
  });

  prueba('admin: lista con filtros y paginación', async () => {
    const t = tokens.admin;
    const p1 = await api('GET', '/reportes?limite=2', { token: t });
    assert.equal(p1.status, 200);
    assert.equal(p1.datos.eventos.length, 2);
    const p2 = await api('GET', `/reportes?limite=2&antes_de=${p1.datos.eventos[1].id}`, { token: t });
    assert.ok(p2.datos.eventos.every((e) => e.id < p1.datos.eventos[1].id));
    const rutas = await api('GET', `/reportes?tipo=ruta&usuario=${encodeURIComponent(cuentas.usuario.correo)}`, { token: t });
    assert.ok(rutas.datos.eventos.length >= 2);
    assert.ok(rutas.datos.eventos.every((e) => e.tipo_evento === 'ruta'));
    assert.equal((await api('GET', '/reportes?tipo=hackeo', { token: t })).status, 400);
  });

  prueba('admin: resumen, GeoJSON y CSV', async () => {
    const t = tokens.admin;
    const r = await api('GET', '/reportes/resumen', { token: t });
    assert.equal(r.status, 200);
    assert.ok(r.datos.total > 0);
    assert.ok(r.datos.por_tipo.length > 0);
    const g = await api('GET', '/reportes/geojson', { token: t });
    assert.equal(g.datos.type, 'FeatureCollection');
    assert.ok(g.datos.features.every((f) => f.geometry.type === 'Point'));
    const csv = await api('GET', '/reportes/exportar.csv', { token: t, crudo: true });
    assert.equal(csv.status, 200);
    assert.match(csv.headers.get('content-type'), /text\/csv/);
    assert.match(csv.headers.get('content-disposition'), /reporte_wifimap_\d{8}\.csv/);
    const texto = await csv.text();
    assert.match(texto.replace(/^﻿/, ''), /^id;fecha;tipo_evento;/);
  });

  prueba('admin: gestión de usuarios y cuenta desactivada', async () => {
    const t = tokens.admin;
    const l = await api('GET', '/usuarios', { token: t });
    assert.equal(l.status, 200);
    assert.ok(l.datos.usuarios.some((u) => u.id === ids.usuario));
    assert.ok(l.datos.usuarios.every((u) => u.password_hash === undefined));
    assert.equal((await api('PATCH', `/usuarios/${ids.usuario}`, { token: t, cuerpo: { rol: 'superadmin' } })).status, 400);
    assert.equal((await api('PATCH', '/usuarios/999999', { token: t, cuerpo: { activo: false } })).status, 404);
    assert.equal((await api('PATCH', `/usuarios/${ids.usuario}`, { token: t, cuerpo: { activo: false } })).status, 200);
    // La cuenta desactivada pierde el acceso aunque su token siga vigente
    assert.equal((await api('GET', '/auth/perfil', { token: tokens.usuario })).status, 403);
    const c = cuentas.usuario;
    assert.equal((await api('POST', '/auth/login', { cuerpo: { correo: c.correo, password: c.password } })).status, 403);
    // Si al admin le quitan el rol, deja de ser admin de inmediato
    await db.query("UPDATE public.usuario SET rol = 'usuario' WHERE id = $1", [ids.admin]);
    assert.equal((await api('GET', '/reportes', { token: t })).status, 403);
  });
});

describe('Proxy OGC hacia GeoServer', () => {
  pruebaGs('GetMap devuelve una imagen PNG (el backend se autentica ante GeoServer)', async () => {
    const capa = `${env.geoserver.workspace}:${geoserver.capasPublicadas[0]}`;
    const r = await fetch(`${base}/ogc/wms?request=GetMap&version=1.1.1&layers=${capa}&styles=&srs=EPSG:4326`
      + '&bbox=-73.2,7.0,-73.0,7.2&width=64&height=64&format=image/png&transparent=true');
    assert.equal(r.status, 200);
    assert.match(r.headers.get('content-type'), /image\/png/);
  });

  pruebaGs('GetFeature por WFS devuelve GeoJSON', async () => {
    const capa = `${env.geoserver.workspace}:${geoserver.capasPublicadas[0]}`;
    const { status, datos } = await api('GET', `/ogc/wfs?request=GetFeature&version=2.0.0&typeNames=${capa}&count=1&outputFormat=application/json`);
    assert.equal(status, 200);
    assert.equal(datos.type, 'FeatureCollection');
  });

  pruebaGs('operaciones de escritura y capas ajenas se rechazan', async () => {
    assert.equal((await api('GET', '/ogc/wfs?request=Transaction')).status, 400);
    assert.equal((await api('GET', '/ogc/wms?request=GetMap&layers=topp:states')).status, 403);
  });
});

describe('Protección contra fuerza bruta', () => {
  prueba('tras 10 intentos fallidos el inicio de sesión responde 429', async () => {
    const c = cuentas.admin;
    // Un inicio de sesión correcto reinicia el contador (las pruebas anteriores ya sumaron fallos)
    assert.equal((await api('POST', '/auth/login', { cuerpo: { correo: c.correo, password: c.password } })).status, 200);
    let ultimo;
    for (let i = 0; i < 10; i++) ultimo = await api('POST', '/auth/login', { cuerpo: { correo: c.correo, password: `mala${i}` } });
    assert.equal(ultimo.status, 401);
    const bloqueado = await api('POST', '/auth/login', { cuerpo: { correo: c.correo, password: c.password } });
    assert.equal(bloqueado.status, 429);
    assert.ok(Number(bloqueado.headers.get('retry-after')) > 0);
  });
});
