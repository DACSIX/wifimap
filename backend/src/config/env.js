// Carga y valida las variables de entorno de backend/.env
const path = require('path');
const crypto = require('crypto');
require('dotenv').config({ path: path.join(__dirname, '..', '..', '.env') });

// Un valor cuenta como configurado si existe y no es un marcador <...> de la plantilla
const isSet = (v) => typeof v === 'string' && v.trim() !== '' && !/<.*>/.test(v.trim());
const val = (name, defecto = null) => (isSet(process.env[name]) ? process.env[name].trim() : defecto);
const num = (name, defecto) => (val(name) !== null && !Number.isNaN(Number(val(name))) ? Number(val(name)) : defecto);
const bool = (name) => /^(1|true|si|sí|yes)$/i.test(val(name, ''));
const lista = (name) => (val(name, '') || '').split(',').map((s) => s.trim()).filter(Boolean);

// Identificadores SQL: solo letras, dígitos y _ (evita inyección en nombres de tabla)
const ident = (name, defecto) => {
  const v = val(name, defecto);
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(v)) throw new Error(`[env] ${name} no es un identificador SQL válido: ${v}`);
  return v;
};

const db = {
  host: val('DB_HOST'),
  port: num('DB_PORT', null),
  database: val('DB_NAME'),
  user: val('DB_USER'),
  password: val('DB_PASSWORD'),
  ssl: bool('DB_SSL') ? { rejectUnauthorized: false } : false,
};
const dbConfigured = Boolean(db.host && db.port && db.database && db.user && db.password);

const schema = ident('DB_SCHEMA', 'public');
const tablas = {
  limite: ident('TABLA_LIMITE', 'LimiteMunicipal4326'),
  comunas: ident('TABLA_COMUNAS', 'ComunasBucaramanga4326'),
  barrios: ident('TABLA_BARRIOS', 'BarriosBucaramanga4326'),
  vias: ident('TABLA_VIAS', 'ViasBucaramanga4326'),
  wifi: ident('TABLA_WIFI', 'ZonasWifi4326'),
};

const nodeEnv = val('NODE_ENV', 'development');
const produccion = nodeEnv === 'production';

let jwtSecret = val('JWT_SECRET');
if (produccion && (!jwtSecret || jwtSecret.length < 32)) {
  // En producción no se arranca con un secreto ausente o débil: cualquiera podría falsificar sesiones
  throw new Error('[env] Con NODE_ENV=production, JWT_SECRET es obligatorio y debe tener al menos 32 caracteres');
}
if (!jwtSecret) {
  // Solo para desarrollo: secreto temporal (las sesiones se pierden al reiniciar)
  jwtSecret = crypto.randomBytes(32).toString('hex');
  console.warn('[env] JWT_SECRET no configurado: usando un secreto temporal de desarrollo.');
}

// Detrás de un proxy inverso (Nginx, balanceador) la IP real llega en X-Forwarded-For.
// TRUST_PROXY = número de proxies de confianza (1 con Nginx en el mismo servidor). Vacío = ninguno.
const trustProxy = /^\d+$/.test(val('TRUST_PROXY', '')) ? Number(val('TRUST_PROXY')) : false;

const gsUrl = val('GEOSERVER_URL') ? val('GEOSERVER_URL').replace(/\/+$/, '') : null;
const gsWorkspace = val('GEOSERVER_WORKSPACE');

module.exports = {
  port: num('PORT', 3000),
  nodeEnv,
  produccion,
  trustProxy,
  publicUrl: val('PUBLIC_URL'),
  db,
  dbConfigured,
  schema,
  tablas,
  jwtSecret,
  jwtExpiresIn: val('JWT_EXPIRES_IN', '8h'),
  bcryptRounds: num('BCRYPT_ROUNDS', 10),
  // Carga en PostGIS los usuarios de prueba de src/data/usuarios_demo.json (solo desarrollo)
  usuariosDemo: bool('USUARIOS_DEMO'),
  zonaHoraria: val('REPORTES_ZONA_HORARIA', 'America/Bogota'),
  geoserver: {
    url: gsUrl,
    workspace: gsWorkspace,
    wmsUrl: val('GEOSERVER_WMS_URL') || (gsUrl && gsWorkspace ? `${gsUrl}/${gsWorkspace}/wms` : null),
    wfsUrl: val('GEOSERVER_WFS_URL') || (gsUrl && gsWorkspace ? `${gsUrl}/${gsWorkspace}/ows` : null),
    user: val('GEOSERVER_USER'),
    password: val('GEOSERVER_PASSWORD'),
    layers: {
      limite: val('LAYER_LIMITE'),
      comunas: val('LAYER_COMUNAS'),
      barrios: val('LAYER_BARRIOS'),
      vias: val('LAYER_VIAS'),
      wifi: val('LAYER_WIFI'),
    },
    grupo: val('LAYER_GROUP'),
  },
  // Motor de rutas: 'pgrouting' (propio, en PostgreSQL; por defecto) u 'osrm' (servidor externo)
  rutasMotor: val('RUTAS_MOTOR', 'pgrouting').toLowerCase() === 'osrm' ? 'osrm' : 'pgrouting',
  osrm: {
    url: val('OSRM_URL') ? val('OSRM_URL').replace(/\/+$/, '') : null,
    perfil: val('OSRM_PROFILE', 'driving'),
    // Un servidor OSRM por modo de transporte; los que no tengan URL no se ofrecen en el visor
    modos: {
      carro: { url: val('OSRM_URL') ? val('OSRM_URL').replace(/\/+$/, '') : null, perfil: val('OSRM_PROFILE', 'driving') },
      pie: { url: val('OSRM_URL_PIE') ? val('OSRM_URL_PIE').replace(/\/+$/, '') : null, perfil: val('OSRM_PROFILE_PIE', 'foot') },
      bici: { url: val('OSRM_URL_BICI') ? val('OSRM_URL_BICI').replace(/\/+$/, '') : null, perfil: val('OSRM_PROFILE_BICI', 'bike') },
    },
  },
  radioDefecto: num('ANALISIS_RADIO_DEFECTO_M', 500),
  radioMax: num('ANALISIS_RADIO_MAX_M', 5000),
  imagenZonaWifi: val('IMAGEN_ZONA_WIFI', '/imagenes/ImagenRepresentativa.png'),
  corsOrigins: lista('CORS_ORIGINS'),
};
