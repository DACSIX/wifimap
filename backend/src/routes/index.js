// Rutas de la API REST
const express = require('express');
const env = require('../config/env');
const db = require('../config/db');
const auth = require('../controllers/auth.controller');
const { autenticar, autenticarOpcional, requiereAdmin } = require('../middlewares/auth');
const wifi = require('../services/wifi.service');
const usuarios = require('../services/usuarios.service');
const geoserver = require('../services/geoserver.service');
const busqueda = require('../services/busqueda.service');
const analisis = require('../services/analisis.service');
const rutas = require('../services/rutas.service');
const reportes = require('../services/reportes.service');
const { crearLimitador } = require('../utils/limitador');
const { version } = require('../../package.json');

const router = express.Router();

// Estado de la API, de PostGIS y de GeoServer
router.get('/health', async (req, res) => {
  const [baseDatos, servidorMapas] = await Promise.all([db.checkConnection(), geoserver.estado()]);
  res.json({
    estado: 'ok',
    servicio: 'WiFiMap Bucaramanga API',
    version,
    entorno: env.nodeEnv,
    modo: baseDatos.conectada ? 'postgis' : 'demostracion',
    almacenUsuarios: usuarios.modo,
    baseDatos,
    geoserver: servidorMapas,
    hora: new Date().toISOString(),
  });
});

// Configuración pública para el visor (nunca incluye credenciales ni la URL interna de GeoServer)
router.get('/config', (req, res) => {
  const g = env.geoserver;
  res.json({
    geoserver: {
      configurado: geoserver.configurado,
      workspace: g.workspace,
      wms: '/api/ogc/wms',
      wfs: '/api/ogc/wfs',
      capas: g.layers,
      grupo: g.grupo,
    },
    rutas: { configurado: Object.keys(rutas.modos()).length > 0, motor: rutas.motorNombre(), modos: Object.keys(rutas.modos()) },
    radioDefecto: env.radioDefecto,
    radioMax: env.radioMax,
    imagenZonaWifi: env.imagenZonaWifi,
  });
});

// Proxy de solo lectura hacia GeoServer: /api/ogc/wms?request=GetMap&layers=wifimap:...
router.get('/ogc/:servicio', (req, res, next) => {
  geoserver.proxy(req.params.servicio, req.query, res).catch(next);
});

// Autenticación
router.post('/auth/registro', auth.limiteRegistro.middleware, auth.registro);
router.post('/auth/login', auth.limiteLogin.bloqueo, auth.login);
router.get('/auth/perfil', autenticar, auth.perfil);

// Zonas WiFi (GeoJSON desde PostGIS, vista v_zonas_wifi)
//   /api/wifi?q=texto&zona=Norte&comuna=3&estado=verificado&barrio=Kennedy
router.get('/wifi', async (req, res, next) => {
  try {
    const { q, zona, comuna, estado, barrio } = req.query;
    res.json(await wifi.listar({ q, zona, comuna, estado, barrio }));
  } catch (err) {
    next(err);
  }
});

// Valores disponibles para los filtros (zona, comuna, estado) con su conteo
router.get('/wifi/filtros', async (req, res, next) => {
  try {
    if (!db.pool) return res.json({ zonas: [], comunas: [], estados: [] });
    res.json(await wifi.opcionesFiltro());
  } catch (err) {
    next(err);
  }
});

// Una zona WiFi por id
router.get('/wifi/:id', async (req, res, next) => {
  try {
    if (!db.pool) return res.status(503).json({ error: 'Base de datos no disponible' });
    const f = await wifi.obtener(req.params.id);
    if (!f) return res.status(404).json({ error: 'Zona WiFi no encontrada' });
    res.json(f);
  } catch (err) {
    next(err);
  }
});

// ---------- Búsqueda unificada y ficha de elementos (públicas) ----------
const requiereBD = (req, res, next) => (db.pool ? next() : res.status(503).json({ error: 'Base de datos no disponible' }));
const envolver = (fn) => (req, res, next) => Promise.resolve(fn(req, res)).catch(next);

// /api/buscar?q=cabecera -> zonas WiFi, barrios, comunas y vías
router.get('/buscar', requiereBD, envolver(async (req, res) => res.json(await busqueda.buscar(req.query.q))));

// Capa (tabla) de cada tipo de elemento, para el registro de eventos
const CAPA = { wifi: env.tablas.wifi, barrio: env.tablas.barrios, comuna: env.tablas.comunas, via: env.tablas.vias };

// /api/elementos/{wifi|barrio|comuna|via}/{id}  (se registra como consulta_elemento con su geometría)
router.get('/elementos/:tipo/:id', autenticarOpcional, requiereBD, envolver(async (req, res) => {
  const f = await busqueda.ficha(req.params.tipo, req.params.id);
  if (f === undefined) return res.status(400).json({ error: 'Tipo de elemento no soportado' });
  if (!f) return res.status(404).json({ error: 'Elemento no encontrado' });
  reportes.evento(req, {
    tipo: 'consulta_elemento', capa: CAPA[req.params.tipo], elementoId: f.properties.id ?? req.params.id,
    elementoNombre: f.properties.nombre, geometria: f.geometry, detalle: { tipo: req.params.tipo, origen: req.query.origen || 'ficha' },
  });
  res.json(f);
}));

// ---------- Eventos enviados por el visor (zona WiFi abierta en el mapa, resultado de búsqueda elegido) ----------
// Límite sencillo por IP para evitar que se llene la tabla con peticiones automáticas
const limitarEventos = crearLimitador({ ventanaMs: 60000, max: 120, mensaje: 'Demasiados eventos, intente más tarde' }).middleware;

router.post('/eventos', limitarEventos, autenticarOpcional, requiereBD, envolver(async (req, res) => {
  const { tipo, zona, q, total, resultado } = req.body || {};
  if (tipo === 'consulta_elemento') {
    const f = await wifi.obtener(zona);
    if (!f) return res.status(404).json({ error: 'Zona WiFi no encontrada' });
    await reportes.registrar(req.usuario, {
      tipo, capa: env.tablas.wifi, elementoId: f.properties.id, elementoNombre: f.properties.nombre,
      geometria: f.geometry, detalle: { origen: 'mapa', comuna: f.properties.comuna, barrio: f.properties.barrio },
    });
  } else if (tipo === 'busqueda') {
    const texto = String(q || '').trim().slice(0, 100);
    if (texto.length < 2) return res.status(400).json({ error: 'Texto de búsqueda inválido' });
    const r = resultado && typeof resultado === 'object' ? resultado : null;
    let geometria = null;
    if (r && r.lat != null && r.lng != null) {
      const [lo, la] = analisis.punto(r.lat, r.lng);
      geometria = { type: 'Point', coordinates: [lo, la] };
    }
    await reportes.registrar(req.usuario, {
      tipo, capa: r && CAPA[r.tipo] ? CAPA[r.tipo] : null, elementoId: r ? String(r.id ?? '').slice(0, 60) || null : null,
      elementoNombre: r ? r.nombre : null, geometria,
      detalle: { q: texto, total: Number.isFinite(Number(total)) ? Number(total) : null, tipo_resultado: r ? r.tipo : null },
    });
  } else {
    return res.status(400).json({ error: 'Tipo de evento no admitido desde el visor' });
  }
  res.status(201).json({ ok: true });
}));

// Reporte ciudadano del estado de una zona WiFi (usuarios registrados)
const ESTADOS_ZONA = { funciona: 'Funciona bien', lenta: 'Conexión lenta', sin_servicio: 'Sin servicio', no_encontrada: 'No encontré la zona' };
router.post('/zonas/:id/reportes', autenticar, requiereBD, envolver(async (req, res) => {
  const { estado, comentario } = req.body || {};
  if (!ESTADOS_ZONA[estado]) return res.status(400).json({ error: 'Estado inválido' });
  const f = await wifi.obtener(req.params.id);
  if (!f) return res.status(404).json({ error: 'Zona WiFi no encontrada' });
  await reportes.registrar(req.usuario, {
    tipo: 'reporte_zona', capa: env.tablas.wifi, elementoId: f.properties.id, elementoNombre: f.properties.nombre,
    geometria: f.geometry,
    detalle: { estado, estado_texto: ESTADOS_ZONA[estado], comentario: String(comentario || '').trim().slice(0, 300) || null },
  });
  res.status(201).json({ ok: true, mensaje: 'Gracias, tu reporte quedó registrado' });
}));

// ---------- Análisis espacial con PostGIS (usuarios autenticados; cada análisis se registra) ----------
router.post('/analisis/buffer', autenticar, requiereBD, envolver(async (req, res) => {
  const r = await analisis.buffer(req.body || {});
  reportes.evento(req, {
    tipo: 'buffer', capa: r.origen.zona ? env.tablas.wifi : null, elementoId: r.origen.zona?.id, elementoNombre: r.origen.zona?.nombre,
    geometria: r.buffer,
    detalle: { radio_m: r.radio_m, origen: { lat: r.origen.lat, lng: r.origen.lng }, resumen: r.resumen, area_m2: r.area_m2,
      zonas: r.zonas.map((z) => z.id) },
  });
  res.json(r);
}));
router.get('/analisis/cercanas', autenticar, requiereBD, envolver(async (req, res) => {
  const r = await analisis.cercanas(req.query);
  reportes.evento(req, {
    tipo: 'proximidad', elementoId: r.zonas[0]?.id, elementoNombre: r.zonas[0]?.nombre,
    geometria: { type: 'Point', coordinates: [r.origen.lng, r.origen.lat] },
    detalle: { n: r.n, zonas: r.zonas.map((z) => ({ id: z.id, distancia_m: z.distancia_m })) },
  });
  res.json(r);
}));
router.post('/analisis/poligono', autenticar, requiereBD, envolver(async (req, res) => {
  const r = await analisis.poligono(req.body || {});
  reportes.evento(req, {
    tipo: 'area', geometria: req.body.geometry,
    detalle: { area_m2: r.area_m2, perimetro_m: r.perimetro_m, valido_original: r.valido_original, resumen: r.resumen,
      zonas: r.zonas.map((z) => z.id) },
  });
  res.json(r);
}));
router.get('/analisis/comunas', autenticar, requiereBD, envolver(async (req, res) => {
  const r = await analisis.indicadorComunas();
  reportes.evento(req, { tipo: 'interseccion', capa: env.tablas.comunas, detalle: { indicador: 'zonas_por_comuna', elementos: r.features.length } });
  res.json(r);
}));
router.get('/analisis/barrios-acceso', autenticar, requiereBD, envolver(async (req, res) => {
  const r = await analisis.accesoBarrios();
  reportes.evento(req, { tipo: 'interseccion', capa: env.tablas.barrios, detalle: { indicador: 'acceso_barrios', elementos: r.features.length } });
  res.json(r);
}));

// ---------- Rutas por la red vial: pgRouting (u OSRM) + PostGIS (usuarios autenticados) ----------
const registrarRuta = (req, r) => reportes.evento(req, {
  tipo: 'ruta', capa: r.destino.id ? env.tablas.wifi : null, elementoId: r.destino.id, elementoNombre: r.destino.nombre,
  geometria: r.geometria,
  detalle: { modo: r.modo, motor: r.motor, distancia_m: r.distancia_m, duracion_s: r.duracion_s, linea_recta_m: r.linea_recta_m,
    origen: { lat: r.origen.lat, lng: r.origen.lng }, mas_cercana: r.operacion === 'ruta_zona_mas_cercana',
    barrios: r.barrios.map((b) => b.nombre) },
});
router.post('/rutas', autenticar, requiereBD, envolver(async (req, res) => {
  const r = await rutas.calcular(req.body || {});
  registrarRuta(req, r);
  res.json(r);
}));
router.post('/rutas/cercana', autenticar, requiereBD, envolver(async (req, res) => {
  const r = await rutas.cercana(req.body || {});
  registrarRuta(req, r);
  res.json(r);
}));

// ---------- Reportes (tabla REPORTE) ----------
// Mis consultas: cualquier usuario autenticado ve solo las suyas
router.get('/reportes/mios', autenticar, envolver(async (req, res) => {
  res.json(await reportes.listar({ usuarioId: req.usuario.id, limite: req.query.limite || 100, antes_de: req.query.antes_de, conGeometria: true }));
}));

// Administración: todos los eventos con filtros (?tipo=&desde=YYYY-MM-DD&hasta=&usuario=&limite=&antes_de=)
const filtrosDe = (q) => ({ tipo: q.tipo, desde: q.desde, hasta: q.hasta, usuario: q.usuario ? String(q.usuario).slice(0, 80) : null });
router.get('/reportes', autenticar, requiereAdmin, envolver(async (req, res) => {
  res.json(await reportes.listar({ ...filtrosDe(req.query), limite: req.query.limite, antes_de: req.query.antes_de,
    conGeometria: req.query.geometria === '1' }));
}));
router.get('/reportes/resumen', autenticar, requiereAdmin, envolver(async (req, res) => res.json(await reportes.resumen(filtrosDe(req.query)))));
router.get('/reportes/geojson', autenticar, requiereAdmin, envolver(async (req, res) => res.json(await reportes.geojson(filtrosDe(req.query)))));
router.get('/reportes/exportar.csv', autenticar, requiereAdmin, envolver(async (req, res) => {
  const contenido = await reportes.csv(filtrosDe(req.query));
  const hoy = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="reporte_wifimap_${hoy}.csv"`);
  res.send(contenido);
}));

// ---------- Usuarios (administración) ----------
router.get('/usuarios', autenticar, requiereAdmin, envolver(async (req, res) => res.json({ almacen: usuarios.modo, usuarios: await usuarios.listar() })));
router.patch('/usuarios/:id', autenticar, requiereAdmin, envolver(async (req, res) => {
  const id = Number.parseInt(req.params.id, 10);
  if (!Number.isInteger(id)) return res.status(400).json({ error: 'Usuario inválido' });
  const { rol, activo } = req.body || {};
  const objetivo = await usuarios.buscarPorId(id);
  if (!objetivo) return res.status(404).json({ error: 'Usuario no encontrado' });
  // No se puede dejar el sistema sin administradores activos
  const pierdeAdmin = objetivo.rol === 'admin' && objetivo.activo && (rol === 'usuario' || activo === false);
  if (pierdeAdmin && (await usuarios.contarAdmins()) <= 1) return res.status(409).json({ error: 'Debe quedar al menos un administrador activo' });
  if (id === req.usuario.id && activo === false) return res.status(409).json({ error: 'No puede desactivar su propia cuenta' });
  res.json({ usuario: await usuarios.actualizar(id, { rol, activo }) });
}));

module.exports = router;
