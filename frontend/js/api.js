// Cliente de la API REST y manejo de la sesión (JWT en localStorage)
const Api = (() => {
  const KEY = 'wifimap.session';

  function getSession() {
    try { return JSON.parse(localStorage.getItem(KEY)); } catch { return null; }
  }
  function setSession(s) {
    try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* sin almacenamiento */ }
  }
  function clearSession() {
    try { localStorage.removeItem(KEY); } catch { /* sin almacenamiento */ }
  }

  async function request(path, { method = 'GET', body } = {}) {
    const headers = { 'Content-Type': 'application/json' };
    const s = getSession();
    if (s && s.token) headers.Authorization = `Bearer ${s.token}`;
    const res = await fetch(`/api${path}`, { method, headers, body: body ? JSON.stringify(body) : undefined });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err = new Error(data.error || `Error ${res.status}`);
      err.status = res.status;
      throw err;
    }
    return data;
  }

  return {
    getSession, setSession, clearSession,
    health: () => request('/health'),
    config: () => request('/config'),
    login: (correo, password) => request('/auth/login', { method: 'POST', body: { correo, password } }),
    registro: (nombre, correo, password) => request('/auth/registro', { method: 'POST', body: { nombre, correo, password } }),
    perfil: () => request('/auth/perfil'),
    // wifi('texto') o wifi({ q, zona, comuna, estado })
    wifi: (filtros) => request(`/wifi${consulta(typeof filtros === 'string' ? { q: filtros } : filtros)}`),
    wifiFiltros: () => request('/wifi/filtros'),
    // Búsqueda unificada y ficha de elementos
    buscar: (q) => request(`/buscar${consulta({ q })}`),
    elemento: (tipo, id) => request(`/elementos/${encodeURIComponent(tipo)}/${encodeURIComponent(id)}`),
    // Análisis espacial (PostGIS)
    buffer: (cuerpo) => request('/analisis/buffer', { method: 'POST', body: cuerpo }),
    cercanas: (params) => request(`/analisis/cercanas${consulta(params)}`),
    poligono: (geometry) => request('/analisis/poligono', { method: 'POST', body: { geometry } }),
    indicadorComunas: () => request('/analisis/comunas'),
    accesoBarrios: () => request('/analisis/barrios-acceso'),
    // Rutas por la red vial (pgRouting/OSRM + PostGIS)
    ruta: (cuerpo) => request('/rutas', { method: 'POST', body: cuerpo }),
    rutaCercana: (cuerpo) => request('/rutas/cercana', { method: 'POST', body: cuerpo }),
    // Registro de eventos y reportes (tabla REPORTE)
    evento: (cuerpo) => request('/eventos', { method: 'POST', body: cuerpo }),
    reportarZona: (id, cuerpo) => request(`/zonas/${encodeURIComponent(id)}/reportes`, { method: 'POST', body: cuerpo }),
    misReportes: (params) => request(`/reportes/mios${consulta(params)}`),
    reportes: (params) => request(`/reportes${consulta(params)}`),
    reportesResumen: (params) => request(`/reportes/resumen${consulta(params)}`),
    reportesGeojson: (params) => request(`/reportes/geojson${consulta(params)}`),
    reportesCsv: (params) => descargar(`/reportes/exportar.csv${consulta(params)}`),
    usuarios: () => request('/usuarios'),
    actualizarUsuario: (id, cambios) => request(`/usuarios/${encodeURIComponent(id)}`, { method: 'PATCH', body: cambios }),
    // Servicios OGC de GeoServer a través del proxy de la API
    ogc: (servicio, params) => request(`/ogc/${servicio}${consulta(params)}`),
    urlOgc: (servicio, params) => `/api/ogc/${servicio}${consulta(params)}`,
  };

  // Descarga autenticada (el token va en la cabecera, por eso no sirve un enlace directo)
  async function descargar(path) {
    const s = getSession();
    const res = await fetch(`/api${path}`, { headers: s && s.token ? { Authorization: `Bearer ${s.token}` } : {} });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw new Error(data.error || `Error ${res.status}`);
    }
    const nombre = (/filename="([^"]+)"/.exec(res.headers.get('Content-Disposition') || '') || [])[1] || 'descarga';
    return { blob: await res.blob(), nombre };
  }

  function consulta(params) {
    if (!params) return '';
    const p = new URLSearchParams();
    Object.entries(params).forEach(([k, v]) => { if (v !== undefined && v !== null && v !== '') p.set(k, v); });
    const s = p.toString();
    return s ? `?${s}` : '';
  }
})();
