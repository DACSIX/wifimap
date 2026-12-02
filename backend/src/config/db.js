// Conexión a PostgreSQL/PostGIS mediante un pool de la librería pg (node-postgres)
const { Pool } = require('pg');
const env = require('./env');

const pool = env.dbConfigured
  ? new Pool({
      host: env.db.host,
      port: env.db.port,
      database: env.db.database,
      user: env.db.user,
      password: env.db.password,
      ssl: env.db.ssl,
      max: 10,
      connectionTimeoutMillis: 5000,
      application_name: 'wifimap-api',
    })
  : null;

if (pool) {
  pool.on('error', (err) => console.error('[db] Error inesperado en el pool:', err.message));
}

async function query(text, params) {
  if (!pool) throw new Error('Base de datos no configurada (revise backend/.env)');
  return pool.query(text, params);
}

// Nombre calificado y entre comillas: "public"."ZonasWifi4326"
// (las tablas cargadas desde QGIS tienen mayúsculas). Los nombres ya se validan en env.js.
const tabla = (clave) => `"${env.schema}"."${env.tablas[clave] || clave}"`;

// Estado de la conexión y de las tablas para /api/health
async function checkConnection() {
  if (!pool) return { configurada: false, conectada: false };
  try {
    const { rows } = await pool.query(
      `SELECT current_database() AS bd,
              (SELECT extversion FROM pg_extension WHERE extname = 'postgis') AS postgis,
              (SELECT json_object_agg(c.relname, c.relkind)
                 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
                WHERE n.nspname = $1 AND c.relname = ANY($2)) AS objetos`,
      [env.schema, [...Object.values(env.tablas), 'usuario', 'reporte', 'v_zonas_wifi', 'v_wifi_por_comuna']]
    );
    const objetos = rows[0].objetos || {};
    const capas = Object.fromEntries(Object.entries(env.tablas).map(([k, t]) => [k, Boolean(objetos[t])]));
    const aplicacion = Object.fromEntries(
      ['usuario', 'reporte', 'v_zonas_wifi', 'v_wifi_por_comuna'].map((t) => [t, Boolean(objetos[t])])
    );
    return { configurada: true, conectada: true, baseDeDatos: rows[0].bd, postgis: rows[0].postgis || null, capas, aplicacion };
  } catch (err) {
    return { configurada: true, conectada: false, error: err.message };
  }
}

module.exports = { pool, query, tabla, checkConnection };
