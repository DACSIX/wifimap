// Integración con GeoServer (servicios OGC WMS/WFS del workspace del proyecto)
//
// El navegador NO llama a GeoServer directamente: pasa por /api/ogc/{wms|wfs}.
// Así (1) se evita el bloqueo CORS de WFS, (2) GeoServer puede quedar privado en el
// despliegue y (3) el backend controla qué capas y operaciones se permiten (solo lectura).
const env = require('../config/env');

const g = env.geoserver;
const configurado = Boolean(g.url && g.workspace);

// Capas permitidas (nombre corto y calificado con el workspace)
const capasPublicadas = Object.values(g.layers).filter(Boolean);
const nombreCorto = (n) => String(n).trim().replace(new RegExp(`^${g.workspace}:`), '');
const capaPermitida = (n) => capasPublicadas.includes(nombreCorto(n)) || (g.grupo && nombreCorto(n) === g.grupo);

const OPERACIONES = {
  wms: ['getcapabilities', 'getmap', 'getfeatureinfo', 'getlegendgraphic'],
  wfs: ['getcapabilities', 'describefeaturetype', 'getfeature'],
};
// Parámetros que podrían hacer que GeoServer descargue recursos externos
const PARAMS_BLOQUEADOS = ['sld', 'sld_body', 'remote_ows_url', 'remote_ows_type'];
// Parámetros que nombran capas y deben estar en la lista blanca
const PARAMS_CAPA = ['layers', 'query_layers', 'layer', 'typename', 'typenames'];

function cabecerasAuth() {
  if (!g.user || !g.password) return {};
  return { Authorization: 'Basic ' + Buffer.from(`${g.user}:${g.password}`).toString('base64') };
}

// Valida y construye la URL de GeoServer para una petición del visor
function construirUrl(servicio, query) {
  const svc = String(servicio).toLowerCase();
  if (!OPERACIONES[svc]) return { error: 'Servicio no soportado (use wms o wfs)', status: 400 };

  const params = new URLSearchParams();
  let operacion = null;
  for (const [k, v] of Object.entries(query)) {
    const clave = k.toLowerCase();
    const valor = Array.isArray(v) ? v[0] : String(v);
    if (PARAMS_BLOQUEADOS.includes(clave)) return { error: `Parámetro no permitido: ${k}`, status: 400 };
    if (clave === 'service') continue;
    if (clave === 'request') operacion = valor.toLowerCase();
    if (PARAMS_CAPA.includes(clave)) {
      const capas = valor.split(',').filter(Boolean);
      const noPermitida = capas.find((c) => !capaPermitida(c));
      if (noPermitida) return { error: `Capa no publicada para el visor: ${noPermitida}`, status: 403 };
    }
    params.set(k, valor);
  }
  if (!operacion || !OPERACIONES[svc].includes(operacion)) {
    return { error: `Operación ${svc.toUpperCase()} no permitida: ${operacion || '(vacía)'}`, status: 400 };
  }
  params.set('service', svc.toUpperCase());
  const base = svc === 'wms' ? g.wmsUrl : g.wfsUrl;
  return { url: `${base}?${params.toString()}` };
}

// Reenvía la petición a GeoServer y devuelve la respuesta tal cual (imagen, XML o JSON)
async function proxy(servicio, query, res) {
  if (!configurado) return res.status(503).json({ error: 'GeoServer no configurado (revise backend/.env)' });
  const r = construirUrl(servicio, query);
  if (r.error) return res.status(r.status).json({ error: r.error });

  let resp;
  try {
    resp = await fetch(r.url, { headers: cabecerasAuth(), signal: AbortSignal.timeout(30000) });
  } catch (err) {
    return res.status(502).json({ error: 'GeoServer no responde', detalle: err.message });
  }
  const tipo = resp.headers.get('content-type') || 'application/octet-stream';
  const cuerpo = Buffer.from(await resp.arrayBuffer());
  res.status(resp.status).set('Content-Type', tipo);
  if (/^image\//.test(tipo)) res.set('Cache-Control', 'public, max-age=300');
  return res.send(cuerpo);
}

// Comprueba WMS y WFS (GetCapabilities) y que las capas configuradas estén publicadas
async function estado() {
  if (!configurado) return { configurado: false };
  const resultado = { configurado: true, workspace: g.workspace, wms: false, wfs: false, capas: {} };
  try {
    const [wms, wfs] = await Promise.all([
      fetch(`${g.wmsUrl}?service=WMS&version=1.3.0&request=GetCapabilities`, { headers: cabecerasAuth(), signal: AbortSignal.timeout(8000) }),
      fetch(`${g.wfsUrl}?service=WFS&version=2.0.0&request=GetCapabilities`, { headers: cabecerasAuth(), signal: AbortSignal.timeout(8000) }),
    ]);
    const xmlWms = wms.ok ? await wms.text() : '';
    const xmlWfs = wfs.ok ? await wfs.text() : '';
    resultado.wms = wms.ok;
    resultado.wfs = wfs.ok;
    for (const [clave, capa] of Object.entries(g.layers)) {
      if (!capa) continue;
      const estilo = xmlWms.match(new RegExp(`<Name>(?:${g.workspace}:)?${capa}</Name>[\\s\\S]*?<Style>\\s*<Name>([^<]+)</Name>`));
      resultado.capas[clave] = {
        nombre: `${g.workspace}:${capa}`,
        wms: new RegExp(`<Name>(${g.workspace}:)?${capa}</Name>`).test(xmlWms),
        wfs: new RegExp(`<Name>(${g.workspace}:)?${capa}</Name>`).test(xmlWfs),
        estilo: estilo ? estilo[1] : null,
        // polygon/line/point = estilos genéricos de GeoServer (aún no se publicó el SLD del proyecto)
        estiloGenerico: estilo ? ['polygon', 'line', 'point', 'generic'].includes(estilo[1]) : null,
      };
    }
  } catch (err) {
    resultado.error = err.message;
  }
  return resultado;
}

module.exports = { configurado, proxy, estado, construirUrl, capasPublicadas };
