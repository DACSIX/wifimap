// Punto de entrada: inicia el servidor HTTP
const app = require('./app');
const env = require('./config/env');
const db = require('./config/db');
const usuarios = require('./services/usuarios.service');
const geoserver = require('./services/geoserver.service');

// Cierre ordenado (systemd, Docker o Ctrl+C): deja de aceptar conexiones y cierra el pool de PostgreSQL
function cerrar(senal) {
  console.log(`\n  ${senal} recibido: cerrando la API…`);
  servidor.close(async () => {
    if (db.pool) await db.pool.end().catch(() => {});
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 10000).unref();
}
process.on('SIGTERM', () => cerrar('SIGTERM'));
process.on('SIGINT', () => cerrar('SIGINT'));

const servidor = app.listen(env.port, async () => {
  console.log(`\n  WiFiMap Bucaramanga API escuchando en http://localhost:${env.port} (${env.nodeEnv})`);
  const estado = await db.checkConnection();
  if (!estado.configurada) {
    console.log('  Base de datos: NO configurada -> modo demostración (complete backend/.env)');
  } else if (!estado.conectada) {
    console.log(`  Base de datos: error de conexión -> ${estado.error}`);
  } else {
    console.log(`  Base de datos: conectada a "${estado.baseDeDatos}" (PostGIS ${estado.postgis || 'no instalado'})`);
    const faltan = Object.entries({ ...estado.capas, ...estado.aplicacion }).filter(([, ok]) => !ok).map(([k]) => k);
    console.log(`  Tablas/vistas faltantes: ${faltan.length ? faltan.join(', ') : 'ninguna'}`);
  }
  const gs = await geoserver.estado();
  if (!gs.configurado) {
    console.log('  GeoServer: NO configurado (complete backend/.env)');
  } else if (gs.error || !gs.wms || !gs.wfs) {
    console.log(`  GeoServer: sin respuesta completa (WMS ${gs.wms ? 'ok' : 'falla'}, WFS ${gs.wfs ? 'ok' : 'falla'}) ${gs.error || ''}`);
  } else {
    const capas = Object.values(gs.capas);
    console.log(`  GeoServer: workspace "${gs.workspace}" · capas publicadas ${capas.filter((c) => c.wms && c.wfs).length}/${capas.length}`);
  }
  const almacen = await usuarios.iniciar();
  console.log(`  Usuarios: ${almacen === 'postgis' ? 'tabla usuario de PostGIS (bcrypt)' : 'en memoria (modo demostración)'}`);
  const n = await usuarios.cargarDemo();
  if (n) console.log(`  Usuarios de prueba agregados: ${n} (src/data/usuarios_demo.json${almacen === 'postgis' ? ', USUARIOS_DEMO=true' : ''})`);
  console.log('');
});
