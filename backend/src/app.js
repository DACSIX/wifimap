// Configuración de la aplicación Express
const path = require('path');
const express = require('express');
const helmet = require('helmet');
const cors = require('cors');
const routes = require('./routes');
const env = require('./config/env');

const app = express();
const FRONTEND = path.join(__dirname, '..', '..', 'frontend');
const IMAGENES = path.join(__dirname, '..', '..', 'IMGCartas');

// Número de proxies inversos de confianza (para que req.ip y los límites por IP usen la IP real)
if (env.trustProxy) app.set('trust proxy', env.trustProxy);
app.disable('x-powered-by');

// Política de seguridad de contenidos: solo scripts propios y de cdnjs (Leaflet, plugins, Turf),
// teselas de OpenStreetMap y Esri, fuentes de Google. El visor no usa scripts en línea.
// 'unsafe-inline' en estilos: Leaflet y el visor asignan estilos con el atributo style.
// referrerPolicy: los servidores de teselas de OpenStreetMap exigen la cabecera Referer
// (con "no-referrer", el valor por defecto de helmet, responden 403 "Access blocked").
app.use(helmet({
  contentSecurityPolicy: {
    useDefaults: true,
    directives: {
      'default-src': ["'self'"],
      'script-src': ["'self'", 'https://cdnjs.cloudflare.com'],
      'style-src': ["'self'", "'unsafe-inline'", 'https://cdnjs.cloudflare.com', 'https://fonts.googleapis.com'],
      'font-src': ["'self'", 'https://fonts.gstatic.com'],
      'img-src': ["'self'", 'data:', 'blob:', 'https://*.tile.openstreetmap.org', 'https://server.arcgisonline.com',
        'https://cdnjs.cloudflare.com'],
      'connect-src': ["'self'"],
      'object-src': ["'none'"],
      'frame-ancestors': ["'none'"],
      'base-uri': ["'self'"],
      'form-action': ["'self'"],
      // Solo se fuerza HTTPS en producción (en local se usa http://localhost)
      'upgrade-insecure-requests': env.produccion ? [] : null,
    },
  },
  hsts: env.produccion,
  crossOriginEmbedderPolicy: false,
  referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
}));
// CORS solo para los orígenes declarados en CORS_ORIGINS (el visor se sirve desde el mismo origen)
if (env.corsOrigins.length) app.use(cors({ origin: env.corsOrigins }));
app.use(express.json({ limit: '1mb' }));

app.use('/api', routes);
app.use('/api', (req, res) => res.status(404).json({ error: 'Endpoint no encontrado' }));

// Imagen representativa de las zonas WiFi (carpeta IMGCartas de la raíz)
app.use('/imagenes', express.static(IMAGENES, { maxAge: '1d' }));

// Frontend estático (visor Leaflet + login)
app.use(express.static(FRONTEND));

// Manejo centralizado de errores
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  // Errores de validación (status 4xx) y JSON mal formado se devuelven al cliente
  if (err.status && err.status < 500) return res.status(err.status).json({ error: err.expose === false ? 'Solicitud inválida' : err.message });
  // GeoJSON inválido enviado a PostGIS
  if (err.code && /^22|^XX/.test(err.code) && /geojson|geometry/i.test(err.message)) return res.status(400).json({ error: 'Geometría inválida' });
  console.error('[api]', err);
  res.status(500).json({ error: 'Error interno del servidor' });
});

module.exports = app;
