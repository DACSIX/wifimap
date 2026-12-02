// Visor Web GIS — WiFiMap Bucaramanga
(() => {
  const $ = (id) => document.getElementById(id);
  const BUCARAMANGA = [7.1193, -73.1227];
  const COLOR_ESTADO = { verificado: '#16a34a', aproximado: '#f59e0b', prueba: '#64748b' };
  const ETIQUETA_ESTADO = { verificado: 'Ubicación verificada', aproximado: 'Ubicación aproximada', prueba: 'Dato de prueba' };
  const RESALTE = '#e11d48';
  const ESTADOS_ZONA = [['funciona', '✅ Funciona bien'], ['lenta', '🐢 Lenta'], ['sin_servicio', '❌ Sin servicio'], ['no_encontrada', '❓ No la encontré']];
  const PALETA = ['#0f766e', '#2563eb', '#7c3aed', '#db2777', '#ea580c', '#65a30d', '#0891b2', '#a16207', '#475569'];

  // Escapa texto antes de insertarlo como HTML (los datos vienen de la BD y de GeoServer)
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  // "VILLAS DE SAN IGNACIO" -> "Villas de San Ignacio"
  const titulo = (s) => String(s ?? '').toLowerCase().replace(/(^|\s|\()(\p{L})/gu, (m, a, b) => a + b.toUpperCase())
    .replace(/\b(De|Del|La|Las|Los|El|Y)\b/g, (w) => w.toLowerCase()).replace(/^./, (c) => c.toUpperCase());
  const urlSegura = (u) => (/^https?:\/\//i.test(u || '') ? u : null);
  const miles = (n) => Number(n || 0).toLocaleString('es-CO');

  // ---------- Sesión ----------
  const session = Api.getSession();
  if (!session) { location.href = 'login.html'; return; }
  const esInvitado = !!session.invitado;
  const usuario = session.usuario || { nombre: 'Invitado' };
  $('userName').textContent = `${usuario.nombre}${esInvitado ? '' : ` · ${usuario.rol}`}`;
  $('avatar').textContent = (usuario.nombre || '?').charAt(0).toUpperCase();
  $('authBtn').textContent = esInvitado ? 'Iniciar sesión' : 'Salir';
  $('authBtn').addEventListener('click', () => { Api.clearSession(); location.href = 'login.html'; });
  if (!esInvitado) Api.perfil().catch(() => { Api.clearSession(); location.href = 'login.html'; });

  function toast(texto) {
    const t = $('toast');
    t.textContent = texto;
    t.classList.add('show');
    clearTimeout(toast._t);
    toast._t = setTimeout(() => t.classList.remove('show'), 2800);
  }

  // ---------- Mapa y mapas base ----------
  const map = L.map('map', { zoomControl: false }).setView(BUCARAMANGA, 14);
  L.control.zoom({ position: 'topright' }).addTo(map);
  // Panel propio para las capas WMS: por encima de los mapas base y por debajo de los vectores
  map.createPane('wms').style.zIndex = 350;

  const bases = {
    osm: L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '&copy; OpenStreetMap contributors' }),
    sat: L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', {
      maxZoom: 19, attribution: 'Imagery &copy; Esri, Maxar, Earthstar Geographics' }),
  };
  let baseActual = bases.osm.addTo(map);
  document.querySelectorAll('input[name="base"]').forEach((r) =>
    r.addEventListener('change', () => {
      map.removeLayer(baseActual);
      baseActual = bases[r.value].addTo(map);
      baseActual.bringToBack();
    })
  );

  // ---------- Controles cartográficos ----------
  L.control.scale({ position: 'bottomright', metric: true, imperial: false }).addTo(map);

  new L.Control.MiniMap(
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19 }),
    { position: 'bottomleft', toggleDisplay: true, zoomLevelOffset: -5, width: 170, height: 130 }
  ).addTo(map);

  const legend = L.control({ position: 'bottomright' });
  legend.onAdd = () => {
    const d = L.DomUtil.create('div', 'legend');
    d.innerHTML = '<h4><span>Leyenda</span><button type="button" class="legend-toggle" title="Contraer">–</button></h4><div id="legendBody"></div>';
    L.DomEvent.disableClickPropagation(d);
    L.DomEvent.disableScrollPropagation(d);
    d.querySelector('.legend-toggle').onclick = (e) => {
      d.classList.toggle('collapsed');
      e.target.textContent = d.classList.contains('collapsed') ? '+' : '–';
    };
    return d;
  };
  legend.addTo(map);

  const coords = L.control({ position: 'bottomleft' });
  coords.onAdd = () => { const d = L.DomUtil.create('div', 'coords-box'); d.id = 'coords'; d.textContent = 'Lat —, Lng —'; return d; };
  coords.addTo(map);
  map.on('mousemove', (e) => { $('coords').textContent = `Lat ${e.latlng.lat.toFixed(5)}, Lng ${e.latlng.lng.toFixed(5)}`; });

  const tools = L.control({ position: 'topright' });
  tools.onAdd = () => {
    const d = L.DomUtil.create('div', 'map-tools');
    d.innerHTML = `<button class="map-tool" id="toolHome" title="Vista inicial">🏠</button>
                   <button class="map-tool" id="toolLocate" title="Mi ubicación">🎯</button>`;
    L.DomEvent.disableClickPropagation(d);
    return d;
  };
  tools.addTo(map);
  $('toolHome').onclick = () => map.flyTo(BUCARAMANGA, 14);
  $('toolLocate').onclick = () => ubicarUsuario();

  // ---------- Paneles ----------
  const PROTEGIDOS = ['analisis', 'rutas', 'reportes'];
  document.querySelectorAll('.rail-btn').forEach((b) => {
    if (esInvitado && PROTEGIDOS.includes(b.dataset.panel)) b.insertAdjacentHTML('beforeend', '<span class="lock">🔒</span>');
    b.addEventListener('click', () => abrirPanel(b.dataset.panel));
  });
  document.querySelectorAll('.panel .close').forEach((c) => c.addEventListener('click', () => abrirPanel(null)));

  function abrirPanel(nombre) {
    if (nombre && esInvitado && PROTEGIDOS.includes(nombre)) {
      toast('🔒 Inicia sesión para usar esta función');
      return;
    }
    const yaAbierto = nombre && $(`panel-${nombre}`).classList.contains('open');
    document.querySelectorAll('.panel').forEach((p) => p.classList.remove('open'));
    document.querySelectorAll('.rail-btn').forEach((b) => b.classList.remove('active'));
    if (nombre && !yaAbierto) {
      $(`panel-${nombre}`).classList.add('open');
      document.querySelector(`.rail-btn[data-panel="${nombre}"]`).classList.add('active');
    }
  }

  // Capa para resaltar entidades consultadas (WFS / GetFeatureInfo)
  const capaSeleccion = L.geoJSON(null, {
    style: { color: RESALTE, weight: 3, fillColor: RESALTE, fillOpacity: 0.08, dashArray: '6 4' },
    pointToLayer: (f, ll) => L.circleMarker(ll, { radius: 12, color: RESALTE, weight: 3, fill: false }),
    interactive: false,
  }).addTo(map);

  // =====================================================================
  //  Capa temática: zonas WiFi (GeoJSON desde la API / PostGIS)
  // =====================================================================
  const cluster = L.markerClusterGroup({ showCoverageOnHover: false, maxClusterRadius: 40 });
  const grupoSimple = L.featureGroup();
  const marcadores = new Map();
  let features = [];        // zonas que cumplen los filtros actuales
  let todas = [];           // todas las zonas (para conteos)
  let fuenteDatos = null;
  let opciones = { zonas: [], comunas: [], estados: [] };
  let modoColor = 'estado';
  const colorZona = {};

  const capaWifi = () => ($('chkCluster').checked ? cluster : grupoSimple);

  function colorDe(f) {
    const p = f.properties;
    if (modoColor === 'zona') return colorZona[p.zona] || PALETA[PALETA.length - 1];
    return COLOR_ESTADO[p.estado] || COLOR_ESTADO.prueba;
  }

  function estilo(f, resaltado) {
    return {
      radius: resaltado ? 10 : 8,
      color: resaltado ? RESALTE : '#fff',
      weight: resaltado ? 3 : 2,
      fillColor: colorDe(f),
      fillOpacity: 0.95,
      bubblingMouseEvents: false,
    };
  }

  function popupHtml(f) {
    const p = f.properties;
    const [lng, lat] = f.geometry.coordinates;
    const barrioOficial = titulo(p.barrio);
    const difiere = p.barrio_fuente && barrioOficial && !barrioOficial.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
      .includes(String(p.barrio_fuente).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, ''));
    const url = urlSegura(p.url_fuente);
    return `<div class="popup" data-zona-id="${p.id}">
      ${p.imagen ? `<img class="popup-img" src="${esc(p.imagen)}" alt="Zona WiFi BGA +conectada" width="260" height="84" />` : ''}
      <h4>${esc(p.nombre)}</h4>
      <div class="kv">
        <span>Dirección</span><span>${esc(p.direccion)}</span>
        <span>Barrio</span><span>${esc(barrioOficial || p.barrio_fuente || '—')}${difiere ? `<br><small>Según la fuente: ${esc(p.barrio_fuente)}</small>` : ''}</span>
        <span>Comuna</span><span>${esc(p.comuna || '—')}</span>
        <span>Zona</span><span>${esc(p.zona || '—')}</span>
        <span>Ubicación</span><span><span class="badge ${p.estado === 'verificado' ? 'on' : 'warn'}">${esc(ETIQUETA_ESTADO[p.estado] || p.estado)}</span>${p.precision_m ? ` <small>± ${p.precision_m} m</small>` : ''}</span>
        <span>Coordenadas</span><span>${lat.toFixed(5)}, ${lng.toFixed(5)}</span>
      </div>
      ${p.fuente ? `<small class="popup-src">Fuente: ${esc(p.fuente)}${url ? ` · <a href="${esc(url)}" target="_blank" rel="noopener">ver</a>` : ''}</small>` : ''}
      <div class="popup-acciones">
        <button class="btn btn-primary" data-reportar="${p.id}">📝 Reportar estado</button>
        ${esInvitado ? '' : `<button class="btn btn-ghost" data-ruta-zona="${p.id}">🧭 Cómo llegar</button>
        <button class="btn btn-ghost" data-analizar-zona="${p.id}">🎯 Analizar alrededor</button>`}
      </div>
      <form class="popup-reporte" hidden>
        <b>¿Cómo funciona el WiFi aquí?</b>
        <div class="estado-opc">${ESTADOS_ZONA.map(([v, t], i) =>
          `<label><input type="radio" name="estado-${p.id}" value="${v}"${i === 0 ? ' checked' : ''} /> ${t}</label>`).join('')}</div>
        <textarea class="input" maxlength="300" rows="2" placeholder="Comentario (opcional, máx. 300 caracteres)"></textarea>
        <div class="btn-par"><button class="btn btn-primary" type="submit">Enviar reporte</button>
        <button class="btn btn-ghost" type="button" data-cancelar>Cancelar</button></div>
      </form>
    </div>`;
  }

  function dibujarWifi() {
    cluster.clearLayers();
    grupoSimple.clearLayers();
    marcadores.clear();
    const destino = capaWifi();
    features.forEach((f) => {
      const [lng, lat] = f.geometry.coordinates;
      const m = L.circleMarker([lat, lng], estilo(f)).bindPopup(popupHtml(f), { maxWidth: 300, minWidth: 260, autoPanPaddingTopLeft: [40, 40], autoPanPaddingBottomRight: [40, 20] });
      m.bindTooltip(f.properties.nombre, { direction: 'top', offset: [0, -6] });
      // Mientras se elige el origen o el destino de una ruta, el clic en una zona la selecciona
      m.on('click', () => { if (modoClick === 'origen' || modoClick === 'destino') { m.closePopup(); elegirZonaParaRuta(f); } });
      marcadores.set(f.properties.id, m);
      destino.addLayer(m);
    });
    [cluster, grupoSimple].forEach((g) => { if (g !== destino) map.removeLayer(g); });
    if ($('chkWifi').checked) map.addLayer(destino);
  }

  function filtrosActuales() {
    return { q: $('fTexto').value.trim(), zona: $('fZona').value, comuna: $('fComuna').value, estado: $('fEstado').value };
  }

  async function cargarWifi() {
    try {
      const fc = await Api.wifi(filtrosActuales());
      features = fc.features;
      fuenteDatos = fc.fuente;
      if (!todas.length || !Object.values(filtrosActuales()).some(Boolean)) todas = fc.features;
      $('testBanner').hidden = fc.fuente !== 'PRUEBA';
      $('tagWifi').textContent = fc.fuente === 'PRUEBA' ? 'Prueba' : 'PostGIS';
      $('tagWifi').className = `tag ${fc.fuente === 'PRUEBA' ? '' : 'tag-ok'}`;
      dibujarWifi();
      pintarListaZonas();
      actualizarLeyenda();
    } catch (err) {
      toast(`No se pudo cargar la capa WiFi: ${err.message}`);
    }
  }

  $('chkWifi').addEventListener('change', (e) => {
    if (e.target.checked) map.addLayer(capaWifi()); else { map.removeLayer(cluster); map.removeLayer(grupoSimple); }
    actualizarLeyenda();
  });
  $('chkCluster').addEventListener('change', dibujarWifi);

  function irAZona(id) {
    const m = marcadores.get(Number(id));
    if (!m) { toast('La zona no está visible con los filtros actuales'); return; }
    if (!$('chkWifi').checked) { $('chkWifi').checked = true; map.addLayer(capaWifi()); }
    if ($('chkCluster').checked) cluster.zoomToShowLayer(m, () => m.openPopup());
    else { map.flyTo(m.getLatLng(), 17); setTimeout(() => m.openPopup(), 400); }
  }

  function pintarListaZonas() {
    const total = todas.length;
    $('zonasResumen').textContent = features.length === total ? `${total} zonas` : `${features.length} de ${total} zonas`;
    $('zonasList').innerHTML = features.length
      ? features.map((f) => {
          const p = f.properties;
          return `<div class="card search-item zona-item" data-id="${p.id}">
            <span class="legend-dot" style="background:${colorDe(f)}"></span>
            <div><b>${esc(p.nombre)}</b><small>${esc(titulo(p.barrio) || p.barrio_fuente || '')} · ${esc(p.comuna || p.zona || '')}</small></div></div>`;
        }).join('')
      : '<div class="empty">Ninguna zona cumple los filtros.</div>';
    $('zonasList').querySelectorAll('[data-id]').forEach((el) => el.addEventListener('click', () => irAZona(el.dataset.id)));
  }

  // ---------- Filtros y variable manipulable ----------
  async function cargarOpcionesFiltro() {
    try { opciones = await Api.wifiFiltros(); } catch { return; }
    const llenar = (sel, lista, etiqueta = (o) => o.etiqueta) => {
      sel.insertAdjacentHTML('beforeend', lista.map((o) => `<option value="${esc(o.valor)}">${esc(etiqueta(o))} (${o.total})</option>`).join(''));
    };
    llenar($('fZona'), opciones.zonas);
    llenar($('fComuna'), opciones.comunas, (o) => `${o.valor}. ${o.etiqueta.replace(/^Comuna\s+/i, '')}`);
    llenar($('fEstado'), opciones.estados, (o) => ETIQUETA_ESTADO[o.valor] || o.etiqueta);
    opciones.zonas.forEach((z, i) => { colorZona[z.valor] = PALETA[i % PALETA.length]; });
  }

  let tFiltro;
  $('fTexto').addEventListener('input', () => { clearTimeout(tFiltro); tFiltro = setTimeout(cargarWifi, 300); });
  ['fZona', 'fEstado'].forEach((id) => $(id).addEventListener('change', cargarWifi));
  $('fComuna').addEventListener('change', () => { cargarWifi(); resaltarComuna($('fComuna').value); });
  $('fColor').addEventListener('change', (e) => {
    modoColor = e.target.value;
    marcadores.forEach((m, id) => { const f = features.find((x) => x.properties.id === id); if (f) m.setStyle(estilo(f)); });
    pintarListaZonas();
    actualizarLeyenda();
  });
  $('btnLimpiarFiltros').onclick = () => {
    ['fTexto', 'fZona', 'fComuna', 'fEstado'].forEach((id) => { $(id).value = ''; });
    capaSeleccion.clearLayers();
    cargarWifi();
  };

  // =====================================================================
  //  Búsqueda unificada: zonas WiFi, barrios, comunas y vías (API /buscar → PostGIS)
  // =====================================================================
  const TIPOS_BUSQUEDA = {
    wifi: { titulo: 'Zonas WiFi', icono: '📶' },
    barrio: { titulo: 'Barrios', icono: '🏘️' },
    comuna: { titulo: 'Comunas', icono: '🗺️' },
    via: { titulo: 'Vías', icono: '🛣️' },
  };
  let tBusqueda;
  let ultimaBusqueda = 0;
  let resultadosBusqueda = [];

  $('searchInput').addEventListener('input', (e) => {
    clearTimeout(tBusqueda);
    const q = e.target.value.trim();
    if (q.length < 2) { $('searchResults').classList.remove('show'); return; }
    tBusqueda = setTimeout(() => buscar(q), 250);
  });
  $('searchInput').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && resultadosBusqueda.length) seleccionarResultado(resultadosBusqueda[0]);
    if (e.key === 'Escape') $('searchResults').classList.remove('show');
  });
  document.addEventListener('click', (e) => { if (!e.target.closest('.header-search')) $('searchResults').classList.remove('show'); });

  async function buscar(q) {
    const n = ++ultimaBusqueda;
    let r;
    try { r = await Api.buscar(q); } catch (err) { toast(`Búsqueda: ${err.message}`); return; }
    if (n !== ultimaBusqueda) return; // llegó una respuesta de una búsqueda anterior
    resultadosBusqueda = r.resultados;
    const grupos = Object.keys(TIPOS_BUSQUEDA)
      .map((tipo) => [tipo, r.resultados.filter((x) => x.tipo === tipo)])
      .filter(([, lista]) => lista.length);
    $('searchResults').innerHTML = grupos.length
      ? grupos.map(([tipo, lista]) => `<div class="search-group">${TIPOS_BUSQUEDA[tipo].icono} ${TIPOS_BUSQUEDA[tipo].titulo}</div>` +
          lista.map((x) => `<div class="search-item" data-i="${r.resultados.indexOf(x)}">${esc(x.tipo === 'barrio' ? titulo(x.nombre) : x.nombre)}<small>${esc(x.detalle || '')}</small></div>`).join('')).join('')
      : '<div class="search-item"><small>Sin resultados para esa búsqueda</small></div>';
    $('searchResults').classList.add('show');
    $('searchResults').querySelectorAll('[data-i]').forEach((el) =>
      el.addEventListener('click', () => seleccionarResultado(r.resultados[Number(el.dataset.i)])));
  }

  function seleccionarResultado(x) {
    const q = $('searchInput').value.trim();
    Api.evento({ tipo: 'busqueda', q, total: resultadosBusqueda.length,
      resultado: { tipo: x.tipo, id: x.id, nombre: x.nombre, lat: x.lat, lng: x.lng } }).catch(() => { /* sin registro */ });
    $('searchResults').classList.remove('show');
    $('searchInput').value = x.tipo === 'barrio' ? titulo(x.nombre) : x.nombre;
    if (x.tipo === 'wifi') {
      const id = Number(x.id);
      // Si la zona quedó oculta por un filtro, se limpian los filtros para mostrarla
      if (!marcadores.has(id)) { $('btnLimpiarFiltros').click(); setTimeout(() => irAZona(id), 600); } else irAZona(id);
      return;
    }
    mostrarElemento(x.tipo, x.id, L.latLng(x.lat, x.lng));
  }

  // Dibuja un barrio, comuna o vía con su ficha (atributos + relaciones espaciales calculadas en PostGIS)
  async function mostrarElemento(tipo, id, puntoPopup) {
    let f;
    try { f = await Api.elemento(tipo, id); } catch (err) { toast(err.message); return; }
    capaSeleccion.clearLayers();
    capaSeleccion.addData(f);
    const b = capaSeleccion.getBounds();
    const ll = puntoPopup || (b.isValid() ? b.getCenter() : map.getCenter());
    const abrir = () => L.popup({ maxWidth: 320, minWidth: 250, autoPanPaddingTopLeft: [40, 70] })
      .setLatLng(ll).setContent(fichaHtml(f.properties, ll)).openOn(map);
    if (!b.isValid()) { abrir(); return; }
    map.once('moveend', abrir);
    map.flyToBounds(b, { padding: [60, 60], maxZoom: 17, duration: 0.8 });
  }

  const listaZonasHtml = (zonas, conDistancia) => (zonas && zonas.length
    ? `<div class="ficha-zonas">${zonas.map((z) => `<a href="#" data-zona="${z.id}">📶 ${esc(z.nombre)}${conDistancia && z.distancia_m != null ? ` <small>· ${miles(z.distancia_m)} m</small>` : ''}</a>`).join('')}</div>`
    : '<small class="popup-src">Sin zonas WiFi.</small>');

  function fichaHtml(p, ll) {
    const analizar = esInvitado ? '' :
      `<button class="btn btn-ghost" data-analizar-lat="${ll.lat}" data-analizar-lng="${ll.lng}">🎯 Analizar alrededor</button>`;
    if (p.tipo === 'barrio') {
      return `<div class="popup"><h4>${esc(titulo(p.nombre))} <small>(barrio)</small></h4><div class="kv">
        <span>Comuna</span><span>${esc(p.comuna || p.cod_comuna || '—')}</span>
        <span>Área</span><span>${esc(p.area_ha)} ha</span>
        <span>Zonas WiFi</span><span>${p.zonas_en_barrio}</span>
        <span>Más cercana</span><span>${esc(p.zona_mas_cercana || '—')}${p.dist_zona_mas_cercana_m != null ? ` <small>· ${miles(p.dist_zona_mas_cercana_m)} m</small>` : ''}</span>
        <span>Acceso</span><span><span class="badge ${p.zonas_en_barrio > 0 ? 'on' : 'warn'}">${esc(p.acceso)}</span></span>
        </div>${listaZonasHtml(p.zonas)}${analizar}</div>`;
    }
    if (p.tipo === 'comuna') {
      return `<div class="popup"><h4>${esc(p.nombre)} <small>(comuna ${esc(p.cod_comuna)})</small></h4><div class="kv">
        <span>Población</span><span>${miles(p.poblacion)} hab.</span>
        <span>Área</span><span>${esc(p.area_km2)} km²</span>
        <span>Barrios</span><span>${p.num_barrios}</span>
        <span>Zonas WiFi</span><span>${p.num_zonas} <small>(${esc(p.zonas_por_10k_hab)} por cada 10 000 hab.)</small></span>
        </div>${listaZonasHtml(p.zonas)}${analizar}</div>`;
    }
    if (p.tipo === 'via') {
      return `<div class="popup"><h4>${esc(p.nombre)} <small>(vía)</small></h4><div class="kv">
        <span>Tipo</span><span>${esc(p.clases || '—')}</span>
        <span>Tramos</span><span>${p.tramos}</span>
        <span>Longitud</span><span>${miles(p.longitud_m)} m</span>
        <span>Zonas a ≤ ${p.radio_zonas_m} m</span><span>${p.zonas.length}</span>
        </div>${listaZonasHtml(p.zonas, true)}${analizar}</div>`;
    }
    return `<div class="popup"><h4>${esc(p.nombre)}</h4></div>`;
  }

  // ---------- Registro de consultas de zonas WiFi (tabla REPORTE) ----------
  // Abrir la ficha de una zona registra un evento "consulta_elemento" (como máximo uno por zona cada minuto).
  const ultimaConsulta = new Map();
  function registrarConsultaZona(id) {
    const ahora = Date.now();
    if (ahora - (ultimaConsulta.get(id) || 0) < 60000) return;
    ultimaConsulta.set(id, ahora);
    Api.evento({ tipo: 'consulta_elemento', zona: id }).catch(() => { /* el registro nunca interrumpe el visor */ });
  }
  map.on('popupopen', (e) => {
    const raiz = e.popup.getElement().querySelector('[data-zona-id]');
    if (!raiz) return;
    const id = Number(raiz.dataset.zonaId);
    registrarConsultaZona(id);
    const form = raiz.querySelector('.popup-reporte');
    const acciones = raiz.querySelector('.popup-acciones');
    // popup.update() volvería a pintar el HTML original (y perdería estos manejadores): solo se recalcula el tamaño
    const mostrarForm = (v) => {
      form.hidden = !v; acciones.hidden = v;
      if (e.popup._updateLayout) { e.popup._updateLayout(); e.popup._updatePosition(); e.popup._adjustPan(); }
    };
    form.hidden = true; acciones.hidden = false;
    raiz.querySelector('[data-reportar]').onclick = () => {
      if (esInvitado) { toast('🔒 Inicia sesión para reportar el estado de una zona'); return; }
      mostrarForm(true);
    };
    form.querySelector('[data-cancelar]').onclick = () => mostrarForm(false);
    form.onsubmit = async (ev) => {
      ev.preventDefault();
      const boton = form.querySelector('[type="submit"]');
      boton.disabled = true;
      try {
        await Api.reportarZona(id, { estado: form.querySelector('input[type="radio"]:checked').value, comentario: form.querySelector('textarea').value.trim() });
        form.querySelector('textarea').value = '';
        mostrarForm(false);
        toast('✅ Reporte guardado en la tabla REPORTE. ¡Gracias!');
      } catch (err) { toast(`No se pudo guardar el reporte: ${err.message}`); }
      boton.disabled = false;
    };
  });

  // =====================================================================
  //  GeoServer: capas WMS, leyenda (GetLegendGraphic), consulta (GetFeatureInfo) y WFS
  // =====================================================================
  let gs = null; // configuración de GeoServer publicada por /api/config
  const CAPAS_WMS = [
    { key: 'limite', nombre: 'Límite municipal', activa: true, opacidad: 1, color: '#1e293b' },
    { key: 'comunas', nombre: 'Comunas', activa: true, opacidad: 0.85, color: '#7c3aed' },
    { key: 'barrios', nombre: 'Barrios', activa: false, opacidad: 0.85, color: '#0891b2' },
    { key: 'vias', nombre: 'Vías', activa: false, opacidad: 0.9, color: '#f97316' },
    { key: 'wifi', nombre: 'Zonas WiFi (WMS)', activa: false, opacidad: 1, color: '#16a34a' },
  ];
  const nombreCapa = (c) => `${gs.workspace}:${gs.capas[c.key]}`;

  function iniciarWms(estadoGs) {
    const disponibles = CAPAS_WMS.filter((c) => gs && gs.configurado && gs.capas[c.key]);
    if (!disponibles.length) {
      $('wmsList').innerHTML = '<div class="empty">GeoServer no está configurado.</div>';
      return;
    }
    // Si GeoServer aún usa su estilo genérico (relleno gris opaco), se baja la opacidad inicial
    disponibles.forEach((c) => {
      const info = estadoGs && estadoGs.capas && estadoGs.capas[c.key];
      c.estiloGenerico = !!(info && info.estiloGenerico);
      if (c.estiloGenerico && c.key !== 'wifi') c.opacidad = Math.min(c.opacidad, 0.35);
    });
    $('wmsList').innerHTML = disponibles.map((c) => `
      <div class="layer-row layer-wms">
        <label><input type="checkbox" data-wms="${c.key}" ${c.activa ? 'checked' : ''} />
        <span class="swatch" style="background:${c.color}"></span> ${esc(c.nombre)}
        ${c.estiloGenerico ? '<span class="tag" title="Publique los SLD con geoserver/publicar_estilos.sh">Estilo genérico</span>' : ''}</label>
        <input type="range" class="opacity" data-op="${c.key}" min="0" max="1" step="0.05" value="${c.opacidad}" title="Transparencia" />
      </div>`).join('');

    disponibles.forEach((c) => {
      c.capa = L.tileLayer.wms(gs.wms, {
        layers: nombreCapa(c), styles: '', format: 'image/png', transparent: true, version: '1.1.1',
        opacity: c.opacidad, pane: 'wms', maxZoom: 20, attribution: 'GeoServer · wifimap',
      });
      c.capa.on('tileerror', () => { if (!c.errorAvisado) { c.errorAvisado = true; toast(`GeoServer no respondió para "${c.nombre}"`); } });
      if (c.activa) c.capa.addTo(map);
    });
    document.querySelectorAll('[data-wms]').forEach((chk) => chk.addEventListener('change', () => {
      const c = CAPAS_WMS.find((x) => x.key === chk.dataset.wms);
      if (chk.checked) c.capa.addTo(map); else map.removeLayer(c.capa);
      actualizarLeyenda();
    }));
    document.querySelectorAll('[data-op]').forEach((r) => r.addEventListener('input', () => {
      CAPAS_WMS.find((x) => x.key === r.dataset.op).capa.setOpacity(Number(r.value));
    }));
  }

  const capasWmsActivas = () => CAPAS_WMS.filter((c) => c.capa && map.hasLayer(c.capa));

  // Atributos que se muestran al consultar cada capa con GetFeatureInfo
  const CAMPOS_INFO = {
    limite: { titulo: 'Límite municipal', campos: [['mpnombre', 'Municipio'], ['depto', 'Departamento'], ['mpcodigo', 'Código DANE'], ['mparea', 'Área (km²)']] },
    comunas: { titulo: 'Comuna', campos: [['nombre_com', 'Nombre'], ['cod_comuna', 'Código'], ['personas_s', 'Población']] },
    barrios: { titulo: 'Barrio', campos: [['nombre_bar', 'Nombre'], ['cod_comuna', 'Comuna']] },
    vias: { titulo: 'Vía', campos: [['name', 'Nombre'], ['highway', 'Tipo'], ['maxspeed', 'Velocidad máx.'], ['oneway', 'Sentido único'], ['surface', 'Superficie']] },
    wifi: { titulo: 'Zona WiFi (WMS)', campos: [['nombre', 'Nombre'], ['direccion', 'Dirección'], ['estado_geo', 'Ubicación']] },
  };

  async function consultarWms(latlng) {
    const activas = capasWmsActivas();
    if (!activas.length) return;
    const size = map.getSize();
    const b = map.getBounds();
    const sw = map.options.crs.project(b.getSouthWest());
    const ne = map.options.crs.project(b.getNorthEast());
    const p = map.latLngToContainerPoint(latlng).round();
    const capas = activas.map(nombreCapa).reverse().join(','); // la de arriba primero
    let fc;
    try {
      fc = await Api.ogc('wms', {
        request: 'GetFeatureInfo', version: '1.1.1', layers: capas, query_layers: capas, styles: '',
        srs: 'EPSG:3857', bbox: `${sw.x},${sw.y},${ne.x},${ne.y}`, width: size.x, height: size.y, x: p.x, y: p.y,
        info_format: 'application/json', feature_count: 10, buffer: 8,
      });
    } catch (err) { toast(`Consulta WMS: ${err.message}`); return; }
    if (!fc.features || !fc.features.length) return;

    // Una entidad por capa (la primera que devuelve GeoServer)
    const porCapa = new Map();
    fc.features.forEach((f) => {
      const tipo = String(f.id || '').split('.')[0];
      const c = activas.find((x) => gs.capas[x.key] === tipo);
      if (c && !porCapa.has(c.key)) porCapa.set(c.key, f);
    });
    if (!porCapa.size) return;

    capaSeleccion.clearLayers();
    const primera = porCapa.values().next().value;
    if (primera.geometry) capaSeleccion.addData(primera);
    const html = [...porCapa.entries()].map(([key, f]) => {
      const def = CAMPOS_INFO[key];
      const filas = def.campos
        .filter(([campo]) => f.properties[campo] !== null && f.properties[campo] !== undefined && f.properties[campo] !== '')
        .map(([campo, etiqueta]) => {
          let v = f.properties[campo];
          if (campo === 'personas_s') v = miles(v);
          if (campo === 'mparea') v = Number(v).toFixed(2);
          if (campo === 'nombre_bar') v = titulo(v);
          return `<span>${esc(etiqueta)}</span><span>${esc(v)}</span>`;
        }).join('');
      return `<div class="info-capa"><div class="info-titulo">${esc(def.titulo)}</div><div class="kv">${filas || '<span>—</span><span>Sin atributos</span>'}</div></div>`;
    }).join('');
    L.popup({ maxWidth: 300 }).setLatLng(latlng)
      .setContent(`<div class="popup"><h4>Consulta de capas <small>(GetFeatureInfo)</small></h4>${html}</div>`)
      .openOn(map);
  }

  // ---------- WFS: comunas como entidades vectoriales (coroplético por población) ----------
  let capaWfsComunas = null;
  const CLASES_POB = [
    { hasta: 15000, color: '#ede9fe' }, { hasta: 25000, color: '#c4b5fd' }, { hasta: 35000, color: '#a78bfa' },
    { hasta: 45000, color: '#7c3aed' }, { hasta: Infinity, color: '#4c1d95' },
  ];
  const colorPoblacion = (n) => CLASES_POB.find((c) => n <= c.hasta).color;
  const zonasEnComuna = (cod) => todas.filter((f) => String(f.properties.cod_comuna) === String(cod)).length;

  async function activarWfsComunas(activar) {
    if (!activar) { if (capaWfsComunas) map.removeLayer(capaWfsComunas); actualizarLeyenda(); return; }
    if (!capaWfsComunas) {
      try {
        const fc = await Api.ogc('wfs', {
          request: 'GetFeature', version: '2.0.0', typeNames: `${gs.workspace}:${gs.capas.comunas}`,
          outputFormat: 'application/json', srsName: 'EPSG:4326', propertyName: 'cod_comuna,nombre_com,personas_s,geom',
        });
        capaWfsComunas = L.geoJSON(fc, {
          style: (f) => ({ color: '#ffffff', weight: 1.5, fillColor: colorPoblacion(f.properties.personas_s), fillOpacity: 0.6 }),
          onEachFeature: (f, lyr) => {
            const p = f.properties;
            lyr.options.bubblingMouseEvents = false;
            lyr.bindTooltip(`<b>${esc(p.nombre_com)}</b><br>${miles(p.personas_s)} habitantes`, { sticky: true });
            lyr.bindPopup(() => `<div class="popup"><h4>${esc(p.nombre_com)} <small>(WFS)</small></h4><div class="kv">
              <span>Código</span><span>${esc(p.cod_comuna)}</span>
              <span>Población</span><span>${miles(p.personas_s)} hab.</span>
              <span>Zonas WiFi</span><span>${zonasEnComuna(p.cod_comuna)}</span></div>
              <button class="btn btn-ghost" data-filtro-comuna="${esc(p.cod_comuna)}">Ver sus zonas WiFi</button></div>`);
            lyr.on('mouseover', () => lyr.setStyle({ weight: 3, color: '#1e1b4b' }));
            lyr.on('mouseout', () => capaWfsComunas.resetStyle(lyr));
          },
        });
      } catch (err) {
        toast(`WFS: ${err.message}`);
        $('chkWfsComunas').checked = false;
        return;
      }
    }
    capaWfsComunas.addTo(map);
    actualizarLeyenda();
  }
  $('chkWfsComunas').addEventListener('change', (e) => activarWfsComunas(e.target.checked));

  map.on('popupopen', (e) => {
    const btn = e.popup.getElement().querySelector('[data-filtro-comuna]');
    if (!btn) return;
    btn.onclick = () => {
      $('fComuna').value = btn.dataset.filtroComuna;
      $('fComuna').dispatchEvent(new Event('change'));
      map.closePopup();
      abrirPanel('zonas');
    };
  });

  // Resalta y encuadra una comuna obtenida por WFS (filtro CQL por código)
  async function resaltarComuna(cod) {
    capaSeleccion.clearLayers();
    if (!cod || !gs || !gs.configurado) return;
    try {
      const fc = await Api.ogc('wfs', {
        request: 'GetFeature', version: '2.0.0', typeNames: `${gs.workspace}:${gs.capas.comunas}`,
        outputFormat: 'application/json', srsName: 'EPSG:4326', cql_filter: `cod_comuna='${String(cod).replace(/'/g, "''")}'`,
      });
      if (fc.features && fc.features.length) {
        capaSeleccion.addData(fc);
        map.flyToBounds(capaSeleccion.getBounds(), { padding: [40, 40], maxZoom: 16 });
      }
    } catch (err) { toast(`WFS: ${err.message}`); }
  }

  // ---------- Leyenda dinámica ----------
  function actualizarLeyenda() {
    const partes = [];
    if ($('chkWifi').checked) {
      const items = modoColor === 'zona'
        ? opciones.zonas.map((z) => [colorZona[z.valor], z.etiqueta, todas.filter((f) => f.properties.zona === z.valor).length])
        : Object.keys(COLOR_ESTADO).map((k) => [COLOR_ESTADO[k], ETIQUETA_ESTADO[k], todas.filter((f) => f.properties.estado === k).length]).filter((x) => x[2] > 0);
      partes.push(`<div class="legend-sec">Zonas WiFi (GeoJSON)</div>` +
        items.map(([c, n, t]) => `<div class="legend-item"><span class="legend-dot" style="background:${c}"></span>${esc(n)} <small>${t}</small></div>`).join(''));
    }
    partes.push(`<div class="legend-item"><span class="legend-area" style="border-color:${RESALTE};background:${RESALTE}22"></span>Selección / análisis</div>`);
    if (capaAnalisis.getLayers().some((l) => l.options && l.options.esBarrio)) {
      partes.push(`<div class="legend-item"><span class="legend-area" style="border-color:${AZUL};background:${AZUL}22"></span>Barrio intersectado</div>`);
    }
    if (capaRuta.getLayers().length && ruta.dibujada) {
      const m = MODOS_RUTA[ruta.dibujada];
      partes.push(`<div class="legend-sec">Ruta (${esc(motorRutas)})</div>
        <div class="legend-item"><span class="legend-line" style="border-color:${m.color}"></span>Recorrido ${esc(m.etiqueta.toLowerCase())}</div>
        <div class="legend-item"><span class="legend-line dash" style="border-color:#475569"></span>Línea recta</div>
        <div class="legend-item"><span class="legend-dot" style="background:#16a34a"></span>Origen (A) · <span class="legend-dot" style="background:${RESALTE};margin-left:4px"></span>Destino (B)</div>`);
    }
    if (rep.capa) {
      partes.push('<div class="legend-sec">Eventos registrados (REPORTE)</div>' + Object.entries(GRUPOS_EVENTO).map(([k, g]) =>
        `<div class="legend-item"><span class="legend-dot" style="background:${g.color}"></span>${esc(g.etiqueta)} <small>${miles((rep.conteoGrupos || {})[k] || 0)}</small></div>`).join(''));
    }
    if (capaIndicador && map.hasLayer(capaIndicador)) {
      partes.push(`<div class="legend-sec">${esc(INDICADORES[indicador].titulo)}</div>` + clasesInd.map((c) =>
        `<div class="legend-item"><span class="legend-area" style="background:${c.color};border-color:#fff"></span>${esc(c.etiqueta)} <small>${c.total}</small></div>`).join(''));
    }
    if (capaWfsComunas && map.hasLayer(capaWfsComunas)) {
      let desde = 0;
      partes.push('<div class="legend-sec">Comunas por población (WFS)</div>' + CLASES_POB.map((c) => {
        const t = c.hasta === Infinity ? `Más de ${miles(desde)}` : `${miles(desde)} – ${miles(c.hasta)}`;
        desde = c.hasta;
        return `<div class="legend-item"><span class="legend-area" style="background:${c.color};border-color:#fff"></span>${t}</div>`;
      }).join(''));
    }
    capasWmsActivas().slice().reverse().forEach((c) => {
      const src = Api.urlOgc('wms', {
        request: 'GetLegendGraphic', version: '1.1.1', format: 'image/png', layer: nombreCapa(c), width: 16, height: 16,
        legend_options: 'fontName:Arial;fontAntiAliasing:true;fontSize:11;dpi:96;forceLabels:on',
      });
      partes.push(`<div class="legend-sec">${esc(c.nombre)} (WMS)</div><img class="legend-img" src="${src}" alt="Leyenda ${esc(c.nombre)}" />`);
    });
    $('legendBody').innerHTML = partes.join('');
  }

  // =====================================================================
  //  Análisis espacial: PostGIS (vía API) + verificación en el navegador con Turf.js
  //    Buffer · Proximidad (vecino más cercano) · Área dibujada (Leaflet.draw) · Indicadores
  // =====================================================================
  const AZUL = '#2563eb';
  const SIN_ANALISIS = '<div class="empty">Aún no hay análisis.</div>';
  // Panes propios: los resultados quedan por encima de las capas WMS y por debajo de los puntos WiFi
  map.createPane('indicador').style.zIndex = 380;
  map.createPane('analisis').style.zIndex = 390;
  const capaAnalisis = L.featureGroup().addTo(map);
  let tLeyenda;
  capaAnalisis.on('layeradd layerremove', () => { clearTimeout(tLeyenda); tLeyenda = setTimeout(actualizarLeyenda, 50); });
  let modoClick = null;  // 'buffer' | 'cercanas' mientras se espera un clic en el mapa
  let dibujo = null;      // manejador activo de Leaflet.draw
  let dibujando = false;

  $('radio').addEventListener('input', (e) => { $('radioVal').textContent = e.target.value; });

  document.querySelectorAll('#segAnalisis button').forEach((b) => b.addEventListener('click', () => elegirHerramienta(b.dataset.tool)));
  function elegirHerramienta(tool) {
    document.querySelectorAll('#segAnalisis button').forEach((x) => x.classList.toggle('active', x.dataset.tool === tool));
    document.querySelectorAll('#panel-analisis .tool-sec').forEach((s) => { s.hidden = s.dataset.sec !== tool; });
    cancelarModo();
  }
  function mostrarPanel(nombre) {
    if (!$(`panel-${nombre}`).classList.contains('open')) abrirPanel(nombre);
  }

  function restaurarEstilos() {
    features.forEach((f) => { const m = marcadores.get(f.properties.id); if (m) m.setStyle(estilo(f)); });
  }
  function resaltarZonas(ids) {
    restaurarEstilos();
    ids.forEach((id) => {
      const f = features.find((x) => x.properties.id === id);
      if (f) marcadores.get(id).setStyle(estilo(f, true));
    });
  }
  // Ubica una zona aunque esté oculta por los filtros de la capa
  function verZona(id) {
    const n = Number(id);
    if (!marcadores.has(n)) { $('btnLimpiarFiltros').click(); setTimeout(() => irAZona(n), 600); } else irAZona(n);
  }

  function esperarClic(modo, mensaje) {
    cancelarModo();
    modoClick = modo;
    map.getContainer().style.cursor = 'crosshair';
    toast(mensaje || 'Haz clic en el mapa para elegir el punto');
  }
  function cancelarModo() {
    modoClick = null;
    map.getContainer().style.cursor = '';
    if (dibujo) { dibujo.disable(); dibujo = null; }
  }

  // ---------- Utilidades de presentación ----------
  const num = (v, d = 0) => Number(v || 0).toLocaleString('es-CO', { maximumFractionDigits: d });
  const area = (v) => (v >= 1e6 ? `${num(v / 1e6, 3)} km²` : v >= 1e4 ? `${num(v / 1e4, 2)} ha` : `${num(v)} m²`);
  const pctDif = (a, b) => (b ? `${num((Math.abs(a - b) / b) * 100, 2)} %` : '—');
  const RUMBOS = ['norte', 'noreste', 'este', 'sureste', 'sur', 'suroeste', 'oeste', 'noroeste'];
  const rumbo = (g) => RUMBOS[Math.round((((g % 360) + 360) % 360) / 45) % 8];
  const tabla = (cab, filas) => `<table class="res-table"><thead><tr>${cab.map((c) => `<th>${c}</th>`).join('')}</tr></thead>
    <tbody>${filas.map((f) => `<tr>${f.map((c) => `<td>${c}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
  const cargando = (t) => { $('analisisRes').innerHTML = `<div class="empty">⏳ ${esc(t)}…</div>`; };
  const errorAnalisis = (err) => {
    $('analisisRes').innerHTML = `<div class="card card-error"><b>No se pudo completar el análisis</b><small>${esc(err.message)}</small></div>`;
  };
  const listaZonasRes = (zonas) => (zonas.length
    ? zonas.map((z, i) => `<div class="card search-item" data-id="${z.id}"><b>${z.orden ? `${i + 1}. ` : ''}${esc(z.nombre)}</b>
        <small>${z.distancia_m != null ? `a ${miles(z.distancia_m)} m · ` : ''}${esc(z.comuna || z.direccion || '')}</small></div>`).join('')
    : '<div class="empty">Ninguna zona WiFi.</div>');
  const enlazarResultados = () => $('analisisRes').querySelectorAll('[data-id]').forEach((el) => el.addEventListener('click', () => verZona(el.dataset.id)));

  // Encuadra el resultado dejando libre el espacio que ocupa el panel lateral abierto
  function encuadrar(bounds) {
    const panel = document.querySelector('.panel.open');
    let izq = panel ? panel.getBoundingClientRect().right - map.getContainer().getBoundingClientRect().left + 30 : 40;
    if (izq > map.getSize().x * 0.6) izq = 40; // en pantallas angostas el panel cubre casi todo el mapa
    map.flyToBounds(bounds, { paddingTopLeft: [izq, 40], paddingBottomRight: [40, 40], maxZoom: 17, duration: 0.8 });
  }
  // Nuevo análisis: se limpian el resultado anterior y la entidad resaltada por búsqueda o consulta
  function reiniciarAnalisis() {
    capaAnalisis.clearLayers();
    capaSeleccion.clearLayers();
  }

  const marcadorOrigen = (ll, texto) => L.circleMarker(ll, { pane: 'analisis', radius: 7, color: '#fff', weight: 2, fillColor: RESALTE, fillOpacity: 1 })
    .bindTooltip(texto).addTo(capaAnalisis);

  // Fragmentos de barrio que caen dentro de la geometría analizada (ST_Intersection)
  function dibujarBarrios(barrios) {
    barrios.forEach((b) => {
      if (!b.geometria) return;
      L.geoJSON(b.geometria, { pane: 'analisis', esBarrio: true, style: { color: AZUL, weight: 1, fillColor: AZUL, fillOpacity: 0.12 } })
        .bindTooltip(`<b>${esc(titulo(b.nombre))}</b><br>${area(b.area_m2)} · ${b.pct_del_barrio}% del barrio`, { sticky: true })
        .addTo(capaAnalisis);
    });
  }
  const tablaBarrios = (barrios) => (barrios.length
    ? tabla(['Barrio', 'Área intersectada', '% del barrio'], barrios.map((b) => [esc(titulo(b.nombre)), area(b.area_m2), `${b.pct_del_barrio}%`]))
    : '<div class="empty">Ninguno.</div>');
  const tablaComunas = (comunas) => (comunas.length
    ? tabla(['Comuna', 'Área intersectada', '% de la comuna'], comunas.map((c) => [esc(c.nombre), area(c.area_m2), `${c.pct_de_la_comuna}%`]))
    : '<div class="empty">Ninguna.</div>');

  // ---------- 1. Buffer (área de influencia) ----------
  async function analizarBuffer(origen) {
    cancelarModo();
    const radio = Number($('radio').value);
    cargando('Calculando el área de influencia en PostGIS');
    let r;
    try {
      r = await Api.buffer(origen.zona ? { zona: origen.zona, radio } : { lat: origen.latlng.lat, lng: origen.latlng.lng, radio });
    } catch (err) { errorAnalisis(err); return; }
    reiniciarAnalisis();
    dibujarBarrios(r.barrios);
    const capaBuf = L.geoJSON(r.buffer, { pane: 'analisis', interactive: false,
      style: { color: RESALTE, weight: 2.5, fill: false, dashArray: '6 4' } }).addTo(capaAnalisis);
    const ll = L.latLng(r.origen.lat, r.origen.lng);
    marcadorOrigen(ll, r.origen.zona ? `Centro: ${esc(r.origen.zona.nombre)}` : 'Punto de análisis');
    resaltarZonas(r.zonas.map((z) => z.id));
    encuadrar(capaBuf.getBounds());

    const areaTurf = turf.area(r.buffer);
    const circulo = Math.PI * r.radio_m ** 2;
    $('analisisRes').innerHTML = `
      <div class="card res-resumen"><b>${r.resumen.zonas} zona(s) WiFi a ${miles(r.radio_m)} m o menos</b>
        <small>${r.origen.zona ? `Alrededor de ${esc(r.origen.zona.nombre)}` : `Punto ${ll.lat.toFixed(5)}, ${ll.lng.toFixed(5)}`}
        · ${r.resumen.barrios} barrio(s) · ${r.resumen.comunas} comuna(s)${r.dentro_municipio ? '' : '<br>⚠️ El punto está fuera del límite municipal'}</small></div>
      <div class="section-title">Zonas WiFi dentro del buffer</div>${listaZonasRes(r.zonas)}
      <div class="section-title">Barrios intersectados</div>${tablaBarrios(r.barrios)}
      <div class="section-title">Comunas intersectadas</div>${tablaComunas(r.comunas)}
      <div class="section-title">Verificación del área</div>
      ${tabla(['Cálculo', 'Área'], [
        ['PostGIS · ST_Area(geography)', area(r.area_m2)],
        ['Turf.js · turf.area()', area(Math.round(areaTurf))],
        ['Círculo teórico π·r²', area(Math.round(circulo))],
      ])}
      <p class="hint">El buffer es un polígono de 64 lados (ST_Buffer con quad_segs=16), por eso su área en PostGIS es un ${pctDif(r.area_m2, circulo)} menor que la del círculo ideal. Turf calcula sobre una esfera y PostGIS sobre el elipsoide WGS84, de ahí la pequeña diferencia (${pctDif(areaTurf, r.area_m2)}).</p>`;
    enlazarResultados();
  }

  // ---------- 2. Proximidad: N zonas más cercanas ----------
  async function analizarCercanas(latlng) {
    cancelarModo();
    cargando('Buscando las zonas más cercanas en PostGIS');
    let r;
    try { r = await Api.cercanas({ lat: latlng.lat, lng: latlng.lng, n: $('numCercanas').value }); } catch (err) { errorAnalisis(err); return; }
    reiniciarAnalisis();
    const o = L.latLng(r.origen.lat, r.origen.lng);
    r.zonas.forEach((z, i) => {
      const d = L.latLng(z.latitud, z.longitud);
      L.polyline([o, d], { pane: 'analisis', color: i === 0 ? RESALTE : AZUL, weight: i === 0 ? 3.5 : 2, dashArray: i === 0 ? null : '6 6', opacity: 0.9 })
        .bindTooltip(`${i + 1}. ${esc(z.nombre)} · ${miles(z.distancia_m)} m`, { sticky: true }).addTo(capaAnalisis);
      L.marker(d, { interactive: false, icon: L.divIcon({ className: 'num-icon', html: String(i + 1), iconSize: [20, 20], iconAnchor: [-4, 24] }) }).addTo(capaAnalisis);
    });
    marcadorOrigen(o, 'Punto de análisis');
    resaltarZonas(r.zonas.map((z) => z.id));
    encuadrar(capaAnalisis.getBounds());

    const turfDist = (z) => turf.distance([o.lng, o.lat], [z.longitud, z.latitud], { units: 'meters' });
    const p = r.zonas[0];
    $('analisisRes').innerHTML = p ? `
      <div class="card res-resumen"><b>La más cercana: ${esc(p.nombre)}</b>
        <small>A ${miles(p.distancia_m)} m en línea recta hacia el ${rumbo(p.rumbo_grados)} · ${esc(p.barrio ? titulo(p.barrio) : '')}</small></div>
      <div class="section-title">${r.zonas.length} zonas más cercanas</div>${listaZonasRes(r.zonas.map((z) => ({ ...z, orden: true })))}
      <div class="section-title">Verificación de distancias</div>
      ${tabla(['#', 'PostGIS (elipsoide)', 'Turf (esfera)', 'Rumbo'], r.zonas.map((z, i) => [
        i + 1, `${miles(z.distancia_m)} m`, `${miles(Math.round(turfDist(z)))} m`, rumbo(z.rumbo_grados)]))}
      <p class="hint">PostGIS usa ST_Distance sobre geography (elipsoide WGS84); Turf usa la fórmula de Haversine sobre una esfera. La diferencia es inferior al 0,5 %.</p>
      <p class="hint">Distancias en línea recta: para el recorrido por la red vial use el módulo de rutas.</p>`
      : '<div class="empty">No se encontraron zonas WiFi.</div>';
    enlazarResultados();
  }

  // ---------- 3. Área dibujada (Leaflet.draw) ----------
  const ESTILO_DIBUJO = { color: RESALTE, weight: 2.5, fillColor: RESALTE, fillOpacity: 0.06, pane: 'analisis', interactive: false };
  const hayDraw = !!(L.Draw && L.Draw.Polygon);
  if (hayDraw && L.drawLocal) {
    const h = L.drawLocal.draw.handlers;
    h.polygon.tooltip = { start: 'Haz clic para empezar el área.', cont: 'Haz clic para añadir vértices.', end: 'Haz clic en el primer vértice para cerrar.' };
    h.polyline.error = '<strong>Error:</strong> los bordes no pueden cruzarse.';
    h.rectangle.tooltip = { start: 'Haz clic y arrastra para dibujar el rectángulo.' };
    h.simpleshape.tooltip = { end: 'Suelta para terminar.' };
    map.on(L.Draw.Event.DRAWSTART, () => { dibujando = true; });
    map.on(L.Draw.Event.DRAWSTOP, () => { setTimeout(() => { dibujando = false; }, 80); });
    map.on(L.Draw.Event.CREATED, (e) => { dibujo = null; analizarPoligono(e.layer); });
  }
  function iniciarDibujo(tipo) {
    cancelarModo();
    if (!hayDraw) { toast('No se pudo cargar Leaflet.draw'); return; }
    // showArea desactivado: Leaflet.draw 1.0.4 falla al mostrar el área del rectángulo con Leaflet 1.9
    dibujo = tipo === 'rect'
      ? new L.Draw.Rectangle(map, { shapeOptions: ESTILO_DIBUJO, showArea: false })
      : new L.Draw.Polygon(map, { shapeOptions: ESTILO_DIBUJO, allowIntersection: false, showArea: false, showLength: false });
    dibujo.enable();
  }

  async function analizarPoligono(layer) {
    const geom = layer.toGeoJSON().geometry;
    reiniciarAnalisis();
    restaurarEstilos();
    layer.addTo(capaAnalisis);
    cargando('Calculando área e intersecciones en PostGIS');
    // Cálculo en el navegador (Turf.js) para contrastar con PostGIS
    const f = turf.feature(geom);
    const tArea = turf.area(f);
    const tPerim = turf.length(turf.polygonToLine(f), { units: 'kilometers' }) * 1000;
    const tCent = turf.centroid(f).geometry.coordinates;
    let r;
    try { r = await Api.poligono(geom); } catch (err) { errorAnalisis(err); return; }
    dibujarBarrios(r.barrios);
    layer.bringToFront();
    const c = r.centroide.coordinates;
    L.circleMarker([c[1], c[0]], { pane: 'analisis', radius: 6, color: '#fff', weight: 2, fillColor: '#111827', fillOpacity: 1 })
      .bindTooltip('Centroide (ST_Centroid)').addTo(capaAnalisis);
    resaltarZonas(r.zonas.map((z) => z.id));
    encuadrar(layer.getBounds());
    const dCent = turf.distance(c, tCent, { units: 'meters' });
    $('analisisRes').innerHTML = `
      <div class="card res-resumen"><b>Área de ${area(r.area_m2)} · ${r.resumen.zonas} zona(s) WiFi</b>
        <small>${r.resumen.barrios} barrio(s) y ${r.resumen.comunas} comuna(s) intersectados
        ${r.valido_original ? '' : '<br>⚠️ El polígono se cruzaba a sí mismo: PostGIS lo corrigió con ST_MakeValid'}</small></div>
      <div class="section-title">Medidas: PostGIS frente a Turf.js</div>
      ${tabla(['Medida', 'PostGIS', 'Turf.js', 'Dif.'], [
        ['Área', area(r.area_m2), area(Math.round(tArea)), pctDif(tArea, r.area_m2)],
        ['Perímetro', `${miles(r.perimetro_m)} m`, `${miles(Math.round(tPerim))} m`, pctDif(tPerim, r.perimetro_m)],
        ['Centroide', `${c[1].toFixed(5)}, ${c[0].toFixed(5)}`, `${tCent[1].toFixed(5)}, ${tCent[0].toFixed(5)}`, `${num(dCent, 1)} m`],
      ])}
      <div class="section-title">Zonas WiFi dentro del área</div>${listaZonasRes(r.zonas)}
      <div class="section-title">Barrios intersectados</div>${tablaBarrios(r.barrios)}
      <div class="section-title">Comunas intersectadas</div>${tablaComunas(r.comunas)}`;
    enlazarResultados();
  }

  // ---------- 4. Indicadores territoriales (vistas espaciales de PostGIS) ----------
  const RAMPA = ['#bbf7d0', '#4ade80', '#16a34a', '#14532d'];
  const COLOR_ACCESO = { 'Con zona WiFi': '#15803d', 'A 500 m o menos': '#84cc16', 'Entre 500 m y 1 km': '#f59e0b', 'A más de 1 km': '#dc2626' };
  const INDICADORES = {
    num_zonas: { titulo: 'Zonas WiFi por comuna', fuente: 'comunas', decimales: 0 },
    zonas_por_10k_hab: { titulo: 'Zonas WiFi por cada 10 000 hab.', fuente: 'comunas', decimales: 2 },
    acceso: { titulo: 'Distancia del barrio a la zona WiFi más cercana', fuente: 'barrios' },
  };
  const cacheIndicador = {};
  let capaIndicador = null;
  let indicador = '';
  let clasesInd = [];

  // Clases por cuantiles (los valores en cero forman su propia clase)
  function clasesCuantiles(valores, dec) {
    const pos = valores.filter((v) => v > 0).sort((a, b) => a - b);
    const cortes = [...new Set([0.25, 0.5, 0.75, 1].map((q) => pos[Math.max(0, Math.ceil(q * pos.length) - 1)]))];
    const clases = [{ hasta: 0, color: '#e5e7eb', etiqueta: 'Sin zonas WiFi' }];
    let desde = 0;
    cortes.forEach((h, i) => {
      const color = RAMPA[Math.round((i * (RAMPA.length - 1)) / Math.max(1, cortes.length - 1))];
      clases.push({ hasta: h, color, etiqueta: desde === 0 ? `Hasta ${num(h, dec)}` : `${num(desde, dec)} – ${num(h, dec)}` });
      desde = h;
    });
    clases.forEach((c) => { c.total = 0; });
    valores.forEach((v) => { claseDe(clases, v).total += 1; });
    return clases;
  }
  const claseDe = (clases, v) => (v <= 0 ? clases[0] : clases.find((c) => c.hasta > 0 && v <= c.hasta) || clases[clases.length - 1]);
  const colorClase = (v) => claseDe(clasesInd, v).color;

  document.querySelectorAll('input[name="indicador"]').forEach((r) => r.addEventListener('change', () => mostrarIndicador(r.value)));

  async function mostrarIndicador(tipo) {
    indicador = tipo;
    if (capaIndicador) { map.removeLayer(capaIndicador); capaIndicador = null; }
    if (!tipo) { actualizarLeyenda(); $('analisisRes').innerHTML = SIN_ANALISIS; return; }
    const def = INDICADORES[tipo];
    cargando('Consultando la vista espacial');
    try {
      if (!cacheIndicador[def.fuente]) cacheIndicador[def.fuente] = await (def.fuente === 'barrios' ? Api.accesoBarrios() : Api.indicadorComunas());
    } catch (err) { errorAnalisis(err); return; }
    if (indicador !== tipo) return; // el usuario eligió otro indicador mientras cargaba
    const fc = cacheIndicador[def.fuente];
    const props = fc.features.map((f) => f.properties);
    let colorDeProps;
    if (tipo === 'acceso') {
      clasesInd = Object.entries(COLOR_ACCESO).map(([k, color]) => ({ etiqueta: k, color, total: props.filter((p) => p.acceso === k).length }));
      colorDeProps = (p) => COLOR_ACCESO[p.acceso] || '#9ca3af';
    } else {
      clasesInd = clasesCuantiles(props.map((p) => Number(p[tipo])), def.decimales);
      colorDeProps = (p) => colorClase(Number(p[tipo]));
    }
    capaIndicador = L.geoJSON(fc, {
      pane: 'indicador',
      style: (f) => ({ color: '#ffffff', weight: 1, fillColor: colorDeProps(f.properties), fillOpacity: 0.72 }),
      onEachFeature: (f, lyr) => {
        const p = f.properties;
        lyr.options.bubblingMouseEvents = false;
        lyr.bindTooltip(def.fuente === 'barrios'
          ? `<b>${esc(titulo(p.barrio))}</b><br>${esc(p.acceso)}<br><small>Más cercana: ${esc(p.zona_mas_cercana || '—')} · ${miles(p.dist_zona_mas_cercana_m)} m</small>`
          : `<b>${esc(p.comuna)}</b><br>${p.num_zonas} zona(s) · ${num(p.zonas_por_10k_hab, 2)} por 10 000 hab.<br><small>${miles(p.poblacion)} habitantes</small>`, { sticky: true });
        lyr.on('mouseover', () => lyr.setStyle({ weight: 3, color: '#111827' }));
        lyr.on('mouseout', () => capaIndicador && capaIndicador.resetStyle(lyr));
        lyr.on('click', (e) => {
          if (modoClick || dibujando) { manejarClic(e); return; }
          mostrarElemento(def.fuente === 'barrios' ? 'barrio' : 'comuna', def.fuente === 'barrios' ? p.id : p.cod_comuna, e.latlng);
        });
      },
    }).addTo(map);
    actualizarLeyenda();

    if (def.fuente === 'barrios') {
      const lejanos = props.slice().sort((a, b) => b.dist_zona_mas_cercana_m - a.dist_zona_mas_cercana_m).slice(0, 8);
      $('analisisRes').innerHTML = `
        <div class="card res-resumen"><b>${props.length} barrios analizados</b><small>Distancia en línea recta desde cada barrio (polígono) hasta la zona WiFi más cercana. Mide accesibilidad, no cobertura de señal.</small></div>
        ${tabla(['Categoría', 'Barrios'], clasesInd.map((c) => [`<span class="legend-dot" style="background:${c.color}"></span> ${esc(c.etiqueta)}`, c.total]))}
        <div class="section-title">Barrios más alejados</div>
        ${tabla(['Barrio', 'Distancia'], lejanos.map((p) => [esc(titulo(p.barrio)), `${miles(p.dist_zona_mas_cercana_m)} m`]))}`;
    } else {
      const orden = props.slice().sort((a, b) => Number(b[tipo]) - Number(a[tipo]));
      $('analisisRes').innerHTML = `
        <div class="card res-resumen"><b>${def.titulo}</b><small>Intersección espacial comunas × zonas WiFi (vista v_wifi_por_comuna). Haz clic en una comuna para ver su ficha.</small></div>
        ${tabla(['Comuna', 'Zonas', 'Por 10 000 hab.'], orden.map((p) => [esc(p.comuna), p.num_zonas, num(p.zonas_por_10k_hab, 2)]))}`;
    }
  }

  // ---------- Ubicación del usuario ----------
  function obtenerUbicacion(alObtener) {
    if (!navigator.geolocation) { toast('Tu navegador no permite geolocalización'); return; }
    toast('Obteniendo tu ubicación…');
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const ll = L.latLng(pos.coords.latitude, pos.coords.longitude);
        if (map.distance(ll, BUCARAMANGA) > 30000) {
          toast('Estás fuera de Bucaramanga: usa “Elegir punto en el mapa”');
          map.flyTo(ll, 14);
          return;
        }
        alObtener(ll);
      },
      () => toast('No se pudo obtener la ubicación (permiso denegado)'),
      { enableHighAccuracy: true, timeout: 10000 }
    );
  }
  function ubicarUsuario() { obtenerUbicacion((ll) => map.flyTo(ll, 16)); }

  $('btnGeo').onclick = () => obtenerUbicacion((ll) => analizarBuffer({ latlng: ll }));
  $('btnClickMap').onclick = () => esperarClic('buffer');
  $('btnCercaGeo').onclick = () => obtenerUbicacion((ll) => analizarCercanas(ll));
  $('btnCercaClick').onclick = () => esperarClic('cercanas');
  $('btnDibPoligono').onclick = () => iniciarDibujo('poligono');
  $('btnDibRect').onclick = () => iniciarDibujo('rect');
  $('btnClear').onclick = () => {
    cancelarModo();
    reiniciarAnalisis();
    restaurarEstilos();
    document.querySelector('input[name="indicador"][value=""]').checked = true;
    mostrarIndicador('');
    $('analisisRes').innerHTML = SIN_ANALISIS;
  };

  // Botones dentro de las ventanas emergentes (zona WiFi y fichas de elementos)
  map.on('popupopen', (e) => {
    const el = e.popup.getElement();
    el.querySelectorAll('[data-zona]').forEach((a) => a.addEventListener('click', (ev) => { ev.preventDefault(); verZona(a.dataset.zona); }));
    const conAnalisis = (fn) => () => {
      if (esInvitado) { toast('🔒 Inicia sesión para usar el análisis espacial'); return; }
      map.closePopup();
      mostrarPanel('analisis');
      elegirHerramienta('buffer');
      fn();
    };
    const bz = el.querySelector('[data-analizar-zona]');
    if (bz) bz.onclick = conAnalisis(() => analizarBuffer({ zona: Number(bz.dataset.analizarZona) }));
    const bp = el.querySelector('[data-analizar-lat]');
    if (bp) bp.onclick = conAnalisis(() => analizarBuffer({ latlng: L.latLng(Number(bp.dataset.analizarLat), Number(bp.dataset.analizarLng)) }));
    const br = el.querySelector('[data-ruta-zona]');
    if (br) br.onclick = () => {
      if (esInvitado) { toast('🔒 Inicia sesión para calcular rutas'); return; }
      map.closePopup();
      mostrarPanel('rutas');
      const d = destinoZona(Number(br.dataset.rutaZona));
      if (d) fijarDestino(d);
    };
  });

  // Clic en el mapa: punto de análisis (si se está esperando) o consulta de las capas WMS activas
  function manejarClic(e) {
    if (dibujando) return;
    if (modoClick) {
      const modo = modoClick;
      cancelarModo();
      if (modo === 'origen') fijarOrigen(e.latlng);
      else if (modo === 'destino') fijarDestino({ latlng: e.latlng });
      else if (modo === 'buffer') analizarBuffer({ latlng: e.latlng });
      else analizarCercanas(e.latlng);
      return;
    }
    consultarWms(e.latlng);
  }
  map.on('click', manejarClic);

  // =====================================================================
  //  Rutas por la red vial: motor propio pgRouting (u OSRM) a través de la API + PostGIS
  //    (barrios y comunas que atraviesa, zonas WiFi en el camino, verificación de longitud)
  // =====================================================================
  map.createPane('ruta').style.zIndex = 395;  // sobre el análisis, debajo de los puntos WiFi
  const capaRuta = L.featureGroup().addTo(map);
  const capaPaso = L.layerGroup().addTo(map);
  capaRuta.on('layeradd layerremove', () => { clearTimeout(tLeyenda); tLeyenda = setTimeout(actualizarLeyenda, 50); });
  const MODOS_RUTA = {
    pie: { etiqueta: 'A pie', icono: '🚶', color: '#7c3aed' },
    bici: { etiqueta: 'En bicicleta', icono: '🚲', color: '#0891b2' },
    carro: { etiqueta: 'En carro', icono: '🚗', color: '#2563eb' },
  };
  const SIN_RUTA = '<div class="empty">Aún no hay ruta.</div>';
  // destino: { zona, nombre, latlng } para una zona WiFi o { latlng } para un punto cualquiera
  let motorRutas = 'pgRouting';
  const ruta = { modo: 'pie', origen: null, destino: null, marcadorA: null, marcadorB: null, dibujada: null, cercana: false, solicitud: 0 };

  const distTxt = (m) => (m >= 1000 ? `${num(m / 1000, m >= 10000 ? 0 : 1)} km` : `${miles(m)} m`);
  const durTxt = (s) => { const min = Math.max(1, Math.round(s / 60)); return min < 60 ? `${min} min` : `${Math.floor(min / 60)} h ${min % 60} min`; };
  const iconoPin = (letra) => L.divIcon({ className: 'ruta-pin-icon', html: `<div class="ruta-pin ${letra.toLowerCase()}"><span>${letra}</span></div>`,
    iconSize: [28, 28], iconAnchor: [14, 34], tooltipAnchor: [0, -30] });
  const textoPunto = (ll) => `${ll.lat.toFixed(5)}, ${ll.lng.toFixed(5)}`;

  function colocarMarcador(letra, ll, texto) {
    const clave = letra === 'A' ? 'marcadorA' : 'marcadorB';
    if (!ruta[clave]) {
      ruta[clave] = L.marker(ll, { icon: iconoPin(letra), draggable: true, zIndexOffset: 1000, keyboard: false })
        .bindTooltip('', { direction: 'top' })
        .on('dragend', (e) => (letra === 'A' ? fijarOrigen(e.target.getLatLng()) : fijarDestino({ latlng: e.target.getLatLng() })))
        .addTo(map);
    }
    ruta[clave].setLatLng(ll).setTooltipContent(`<b>${letra === 'A' ? 'Origen' : 'Destino'}</b><br>${esc(texto)}<br><small>Arrastra para cambiarlo</small>`);
  }

  function destinoZona(id) {
    const f = todas.find((x) => x.properties.id === id) || features.find((x) => x.properties.id === id);
    if (!f) { toast('Zona WiFi no encontrada'); return null; }
    const [lng, lat] = f.geometry.coordinates;
    return { zona: id, nombre: f.properties.nombre, latlng: L.latLng(lat, lng) };
  }
  function elegirZonaParaRuta(f) {
    const modo = modoClick;
    cancelarModo();
    const [lng, lat] = f.geometry.coordinates;
    if (modo === 'origen') fijarOrigen(L.latLng(lat, lng), f.properties.nombre);
    else fijarDestino(destinoZona(f.properties.id));
  }

  function fijarOrigen(ll, nombre) {
    ruta.origen = L.latLng(ll.lat, ll.lng);
    $('rOrigen').value = nombre || textoPunto(ruta.origen);
    colocarMarcador('A', ruta.origen, nombre || 'Punto de partida');
    // Si la última ruta fue "la más cercana", se vuelve a buscar desde el nuevo origen
    if (ruta.pendienteCercana) { ruta.pendienteCercana = false; calcularRuta(true); }
    else if (ruta.destino) calcularRuta(ruta.cercana);
    else toast('Ahora elige la zona WiFi de destino');
  }

  function fijarDestino(d) {
    if (!d) return;
    ruta.destino = d;
    ruta.cercana = false;
    ruta.pendienteCercana = false;
    const sel = $('rDestino');
    let opPunto = sel.querySelector('option[value="punto"]');
    if (d.zona) {
      sel.value = String(d.zona);
      if (opPunto) opPunto.remove();
    } else {
      if (!opPunto) { opPunto = new Option('', 'punto'); sel.add(opPunto, 1); }
      opPunto.textContent = `📍 Punto ${textoPunto(d.latlng)}`;
      sel.value = 'punto';
    }
    colocarMarcador('B', d.latlng, d.nombre || textoPunto(d.latlng));
    if (ruta.origen) calcularRuta();
    else esperarClic('origen', 'Elige el punto de partida: haz clic en el mapa o usa “📍 Mi ubicación”');
  }

  async function calcularRuta(cercana = false) {
    if (!ruta.origen) { esperarClic('origen', 'Primero elige el punto de partida: haz clic en el mapa'); return; }
    if (!cercana && !ruta.destino) { toast('Selecciona la zona WiFi de destino'); $('rDestino').focus(); return; }
    cancelarModo();
    const n = ++ruta.solicitud;
    $('rutaRes').innerHTML = `<div class="empty">⏳ ${cercana ? 'Comparando las zonas cercanas por la red vial' : `Calculando la ruta con ${motorRutas}`}…</div>`;
    const cuerpo = { origen: { lat: ruta.origen.lat, lng: ruta.origen.lng }, modo: ruta.modo };
    if (!cercana) {
      if (ruta.destino.zona) cuerpo.zona = ruta.destino.zona;
      else cuerpo.destino = { lat: ruta.destino.latlng.lat, lng: ruta.destino.latlng.lng };
    }
    let r;
    try {
      r = await (cercana ? Api.rutaCercana(cuerpo) : Api.ruta(cuerpo));
    } catch (err) {
      if (n === ruta.solicitud) $('rutaRes').innerHTML = `<div class="card card-error"><b>No se pudo calcular la ruta</b><small>${esc(err.message)}</small></div>`;
      return;
    }
    if (n !== ruta.solicitud) return; // llegó una respuesta más reciente
    if (cercana) {
      ruta.destino = { zona: r.destino.id, nombre: r.destino.nombre, latlng: L.latLng(r.destino.lat, r.destino.lng) };
      $('rDestino').value = String(r.destino.id);
      colocarMarcador('B', ruta.destino.latlng, r.destino.nombre);
    }
    ruta.cercana = cercana;
    dibujarRuta(r);
  }

  function dibujarRuta(r) {
    capaRuta.clearLayers();
    capaPaso.clearLayers();
    capaSeleccion.clearLayers();
    const m = MODOS_RUTA[r.modo];
    ruta.dibujada = r.modo;
    const coords = r.geometria.coordinates.map(([x, y]) => [y, x]);
    L.polyline([[r.origen.lat, r.origen.lng], [r.destino.lat, r.destino.lng]], { pane: 'ruta', color: '#475569', weight: 2, dashArray: '4 6', interactive: false }).addTo(capaRuta);
    // Tramo entre el punto elegido y la vía donde el motor lo ajustó
    [[r.origen, r.origen.ajustado], [r.destino, r.destino.ajustado]].forEach(([p, a]) => {
      if (a.distancia_m > 5) L.polyline([[p.lat, p.lng], [a.lat, a.lng]], { pane: 'ruta', color: m.color, weight: 3, dashArray: '1 6', interactive: false }).addTo(capaRuta);
    });
    L.polyline(coords, { pane: 'ruta', color: '#ffffff', weight: 9, opacity: 0.9, interactive: false }).addTo(capaRuta);
    const linea = L.polyline(coords, { pane: 'ruta', color: m.color, weight: 5, opacity: 0.95 })
      .bindTooltip(`${m.icono} ${distTxt(r.distancia_m)} · ${durTxt(r.duracion_s)}`, { sticky: true }).addTo(capaRuta);
    resaltarZonas([r.destino.id, ...r.zonas_en_camino.map((z) => z.id)].filter(Boolean));
    encuadrar(linea.getBounds());

    const turfM = turf.length(r.geometria, { units: 'kilometers' }) * 1000;
    const rodeo = r.linea_recta_m ? r.distancia_m / r.linea_recta_m : null;
    const ajustes = [['origen', r.origen.ajustado], ['destino', r.destino.ajustado]].filter(([, a]) => a.distancia_m > 50)
      .map(([k, a]) => `El ${k} está a ${miles(a.distancia_m)} m de la vía más cercana.`).join(' ');
    const otra = r.candidatas && r.mas_cercana_linea_recta !== r.destino.id
      ? r.candidatas.find((c) => c.id === r.mas_cercana_linea_recta) : null;

    $('rutaRes').innerHTML = `
      <div class="card res-resumen">
        <div class="ruta-total"><b>${distTxt(r.distancia_m)} · ${durTxt(r.duracion_s)}</b><span>${m.icono} ${esc(m.etiqueta)}</span></div>
        <small>Hasta <b>${esc(r.destino.nombre)}</b>${r.destino.direccion ? ` · ${esc(r.destino.direccion)}` : ''}<br>
        En línea recta: ${distTxt(r.linea_recta_m)}${rodeo ? ` · la ruta es ${num(rodeo, 2)} veces más larga (índice de rodeo)` : ''}
        ${r.origen_en_municipio === false ? '<br>⚠️ El origen está fuera del límite municipal' : ''}${ajustes ? `<br>ℹ️ ${ajustes}` : ''}</small>
      </div>
      ${r.candidatas ? `<div class="section-title">Zona más cercana por calles</div>
        <p class="hint">${otra ? `La más cercana en línea recta es <b>${esc(otra.nombre)}</b> (${distTxt(otra.linea_recta_m)}), pero por la red vial gana <b>${esc(r.destino.nombre)}</b>.`
          : 'La zona más cercana en línea recta también es la más cercana por calles.'} Candidatas: índice espacial de PostGIS; tiempos: ${esc(r.motor)} (uno a varios).</p>
        <table class="res-table"><thead><tr><th>Zona</th><th>Recta</th><th>Por calles</th><th>Tiempo</th></tr></thead><tbody>
        ${r.candidatas.map((c) => `<tr class="${c.id === r.destino.id ? 'elegida' : ''}"><td>${esc(c.nombre)}</td><td>${distTxt(c.linea_recta_m)}</td>
          <td>${c.por_calles_m == null ? '—' : distTxt(c.por_calles_m)}</td><td>${c.duracion_s == null ? 'sin ruta' : durTxt(c.duracion_s)}</td></tr>`).join('')}
        </tbody></table>` : ''}
      <div class="section-title">Barrios que atraviesa (${r.barrios.length})</div>
      ${r.barrios.length ? tabla(['Barrio', 'Recorrido'], r.barrios.map((b) => [esc(titulo(b.nombre)), distTxt(b.metros)])) : '<div class="empty">Ninguno (la ruta va fuera de los barrios cargados).</div>'}
      <small class="hint">Comunas: ${r.comunas.length ? r.comunas.map((c) => esc(c.nombre)).join(' → ') : '—'}</small>
      <div class="section-title">Zonas WiFi en el camino (a 150 m o menos)</div>
      ${r.zonas_en_camino.length ? r.zonas_en_camino.map((z) => `<div class="card search-item" data-id="${z.id}"><b>${esc(z.nombre)}</b><small>a ${miles(z.distancia_m)} m de la ruta</small></div>`).join('')
        : '<div class="empty">Ninguna además del destino.</div>'}
      <div class="section-title">Verificación de la longitud</div>
      ${tabla(['Fuente', 'Longitud', 'Diferencia'], [
        [`${esc(r.motor)} (suma de tramos)`, `${miles(r.distancia_m)} m`, '—'],
        ['PostGIS <code>ST_Length(geography)</code>', `${miles(r.longitud_postgis_m)} m`, pctDif(r.longitud_postgis_m, r.distancia_m)],
        ['Turf.js <code>turf.length</code>', `${miles(Math.round(turfM))} m`, pctDif(turfM, r.distancia_m)],
      ])}
      <div class="section-title">Indicaciones (${r.pasos.length})</div>
      <ol class="ruta-pasos">${r.pasos.map((p, i) => `<li data-paso="${i}"><span>${esc(p.instruccion)}</span><small>${p.distancia_m ? distTxt(p.distancia_m) : ''}</small></li>`).join('')}</ol>
      <p class="hint mt8">${esc(r.fuente)}. Los tiempos son estimados con velocidades típicas por tipo de vía y no consideran el tráfico.</p>`;

    $('rutaRes').querySelectorAll('[data-id]').forEach((el) => el.addEventListener('click', () => verZona(el.dataset.id)));
    $('rutaRes').querySelectorAll('[data-paso]').forEach((li) => li.addEventListener('click', () => {
      const p = r.pasos[Number(li.dataset.paso)];
      capaPaso.clearLayers();
      L.circleMarker([p.lat, p.lng], { pane: 'ruta', radius: 7, color: '#111827', weight: 3, fillColor: '#fff', fillOpacity: 1 })
        .bindTooltip(esc(p.instruccion), { direction: 'top', offset: [0, -8], permanent: true }).addTo(capaPaso);
      map.flyTo([p.lat, p.lng], Math.max(map.getZoom(), 17), { duration: 0.6 });
    }));
  }

  function limpiarRuta() {
    ruta.solicitud++;
    cancelarModo();
    capaRuta.clearLayers();
    capaPaso.clearLayers();
    ['marcadorA', 'marcadorB'].forEach((k) => { if (ruta[k]) { map.removeLayer(ruta[k]); ruta[k] = null; } });
    Object.assign(ruta, { origen: null, destino: null, dibujada: null, cercana: false, pendienteCercana: false });
    $('rOrigen').value = '';
    $('rDestino').value = '';
    const op = $('rDestino').querySelector('option[value="punto"]');
    if (op) op.remove();
    restaurarEstilos();
    $('rutaRes').innerHTML = SIN_RUTA;
  }

  function llenarDestinos() {
    const sel = $('rDestino');
    const actual = sel.value;
    sel.querySelectorAll('option[data-zona]').forEach((o) => o.remove());
    todas.slice().sort((a, b) => a.properties.nombre.localeCompare(b.properties.nombre, 'es')).forEach((f) => {
      const o = new Option(f.properties.nombre, String(f.properties.id));
      o.dataset.zona = '1';
      sel.add(o);
    });
    sel.value = actual;
  }

  function configurarModos(cfgRutas) {
    if (cfgRutas && cfgRutas.motor) motorRutas = cfgRutas.motor;
    const disponibles = (cfgRutas && cfgRutas.modos) || [];
    document.querySelectorAll('#segModo button').forEach((b) => { b.hidden = !disponibles.includes(b.dataset.modo); });
    if (!disponibles.length) {
      ['btnRuta', 'btnRutaCercana'].forEach((id) => { $(id).disabled = true; });
      $('rutaRes').innerHTML = '<div class="card card-error"><b>Servicio de rutas no configurado</b><small>Revise RUTAS_MOTOR en backend/.env</small></div>';
      return;
    }
    if (!disponibles.includes(ruta.modo)) ruta.modo = disponibles[0];
    document.querySelectorAll('#segModo button').forEach((b) => b.classList.toggle('active', b.dataset.modo === ruta.modo));
  }

  document.querySelectorAll('#segModo button').forEach((b) => b.addEventListener('click', () => {
    ruta.modo = b.dataset.modo;
    document.querySelectorAll('#segModo button').forEach((x) => x.classList.toggle('active', x === b));
    if (ruta.origen && ruta.destino) calcularRuta(ruta.cercana);
  }));
  $('btnOrigenGeo').onclick = () => obtenerUbicacion((ll) => fijarOrigen(ll, 'Mi ubicación'));
  $('btnOrigenClick').onclick = () => esperarClic('origen', 'Haz clic en el mapa (o en una zona WiFi) para fijar el origen');
  $('btnDestinoClick').onclick = () => esperarClic('destino', 'Haz clic en el mapa (o en una zona WiFi) para fijar el destino');
  $('rDestino').addEventListener('change', (e) => {
    const v = e.target.value;
    if (v && v !== 'punto') fijarDestino(destinoZona(Number(v)));
  });
  $('btnRuta').onclick = () => calcularRuta(false);
  $('btnRutaCercana').onclick = () => {
    if (!ruta.origen) { esperarClic('origen', 'Elige el punto de partida: haz clic en el mapa o usa “📍 Mi ubicación”'); ruta.pendienteCercana = true; return; }
    calcularRuta(true);
  };
  $('btnRutaLimpiar').onclick = limpiarRuta;

  // =====================================================================
  //  Reportes: eventos guardados en la tabla REPORTE (PostGIS)
  // =====================================================================
  const esAdmin = !esInvitado && usuario.rol === 'admin';
  // Cuatro grupos de color (orden fijo) para ver los eventos en el mapa
  const GRUPOS_EVENTO = {
    consulta: { etiqueta: 'Consultas y búsquedas', color: '#257de0' },
    analisis: { etiqueta: 'Análisis espacial', color: '#f47230' },
    ruta: { etiqueta: 'Rutas', color: '#00b894' },
    reporte: { etiqueta: 'Reportes ciudadanos', color: '#f2a600' },
  };
  const TIPOS_EVENTO = {
    consulta_elemento: { etiqueta: 'Consulta de elemento', icono: '🔎', grupo: 'consulta' },
    busqueda: { etiqueta: 'Búsqueda', icono: '🔤', grupo: 'consulta' },
    buffer: { etiqueta: 'Área de influencia (buffer)', icono: '⭕', grupo: 'analisis' },
    proximidad: { etiqueta: 'Proximidad', icono: '📏', grupo: 'analisis' },
    interseccion: { etiqueta: 'Intersección / indicador', icono: '🧩', grupo: 'analisis' },
    area: { etiqueta: 'Polígono dibujado', icono: '⬠', grupo: 'analisis' },
    ruta: { etiqueta: 'Ruta', icono: '🧭', grupo: 'ruta' },
    reporte_zona: { etiqueta: 'Reporte de estado', icono: '📝', grupo: 'reporte' },
    inicio_sesion: { etiqueta: 'Inicio de sesión', icono: '🔑', grupo: null },
    registro: { etiqueta: 'Registro de usuario', icono: '🆕', grupo: null },
  };
  const ESTADO_TXT = Object.fromEntries(ESTADOS_ZONA);
  const NOMBRE_MODO = { pie: 'a pie', bici: 'en bicicleta', carro: 'en carro' };
  const COLOR_BARRA = '#0f766e';
  const rep = { vista: esAdmin ? 'resumen' : 'mios', eventos: [], hayMas: false, mios: [], capa: null };

  const tipoEv = (t) => TIPOS_EVENTO[t] || { etiqueta: t, icono: '•', grupo: null };
  const fechaCorta = (f) => String(f || '').slice(0, 16);

  function detalleEvento(e) {
    const d = e.detalle || {};
    switch (e.tipo_evento) {
      case 'busqueda': return `“${d.q || ''}” · ${d.total ?? '?'} resultados`;
      case 'buffer': return `Radio ${miles(d.radio_m)} m`;
      case 'proximidad': return `${d.n || (d.zonas || []).length} zonas más cercanas`;
      case 'area': return d.area_m2 ? `Área ${area(Number(d.area_m2))}` : '';
      case 'interseccion': return d.indicador === 'acceso_barrios' ? 'Acceso WiFi por barrio' : d.indicador === 'zonas_por_comuna' ? 'Zonas por comuna' : '';
      case 'ruta': return `${NOMBRE_MODO[d.modo] || d.modo || ''} · ${distTxt(d.distancia_m || 0)} · ${durTxt(d.duracion_s || 0)}`;
      case 'reporte_zona': return `${ESTADO_TXT[d.estado] || d.estado_texto || d.estado}${d.comentario ? ` — “${d.comentario}”` : ''}`;
      default: return '';
    }
  }

  function tarjetaEvento(e, i, conUsuario) {
    const t = tipoEv(e.tipo_evento);
    const det = detalleEvento(e);
    const quien = conUsuario ? `${e.usuario_nombre || 'Invitado'}${e.usuario_rol === 'admin' ? ' (admin)' : ''} · ` : '';
    return `<div class="card rep-ev${e.lat != null ? ' search-item' : ''}" data-i="${i}">
      <b>${t.icono} ${esc(t.etiqueta)}${e.elemento_nombre ? ` · ${esc(e.tipo_evento === 'buffer' || e.tipo_evento === 'ruta' ? e.elemento_nombre : titulo(e.elemento_nombre))}` : ''}</b>
      <small>${det ? `${esc(det)}<br>` : ''}${esc(quien)}${esc(fechaCorta(e.fecha_local))}${e.tipo_geometria ? ` · ${esc(e.tipo_geometria)}` : ''}</small></div>`;
  }

  // Dibuja la geometría guardada de un evento y centra el mapa en ella
  function verEventoEnMapa(e) {
    if (!e) return;
    const geom = e.geometria || (e.lat != null ? { type: 'Point', coordinates: [Number(e.lng), Number(e.lat)] } : null);
    if (!geom) { toast('Este evento no tiene geometría'); return; }
    capaSeleccion.clearLayers();
    capaSeleccion.addData({ type: 'Feature', geometry: geom, properties: {} });
    const b = capaSeleccion.getBounds();
    if (b.isValid()) map.flyToBounds(b, { padding: [60, 60], maxZoom: 17, duration: 0.8 });
  }

  function enlazarEventos(contenedor, lista) {
    contenedor.querySelectorAll('.rep-ev[data-i]').forEach((el) =>
      el.addEventListener('click', () => verEventoEnMapa(lista[Number(el.dataset.i)])));
  }

  const filtrosRep = () => ({ desde: $('repDesde').value, hasta: $('repHasta').value });
  const errorRep = (destino, err) => {
    $(destino).innerHTML = `<div class="card card-error"><b>No se pudieron cargar los reportes</b><small>${esc(err.message)}</small></div>`;
  };

  // ---------- Mis consultas (cualquier usuario autenticado) ----------
  async function cargarMios() {
    $('misReportes').innerHTML = '<div class="empty">⏳ Cargando…</div>';
    try {
      const r = await Api.misReportes({ limite: 100 });
      rep.mios = r.eventos;
      $('misReportes').innerHTML = r.eventos.length
        ? `<div class="section-title">Tus últimas ${r.eventos.length} acciones registradas</div>${r.eventos.map((e, i) => tarjetaEvento(e, i, false)).join('')}`
        : '<div class="empty">Aún no hay acciones registradas. Consulta zonas, busca lugares, haz análisis o calcula rutas.</div>';
      enlazarEventos($('misReportes'), rep.mios);
    } catch (err) { errorRep('misReportes', err); }
  }

  // ---------- Resumen (administrador) ----------
  // Barras horizontales de un solo tono con etiqueta y valor visibles
  function barrasHtml(items, max) {
    const tope = max || Math.max(1, ...items.map((x) => x.total));
    return `<div class="rep-barras">${items.map((x) => `<div class="rep-barra" title="${esc(x.etiqueta)}: ${miles(x.total)}">
      <span class="rep-barra-et">${esc(x.etiqueta)}</span>
      <span class="rep-barra-pista"><span style="width:${Math.max(2, (x.total / tope) * 100)}%;background:${COLOR_BARRA}"></span></span>
      <span class="rep-barra-val">${miles(x.total)}</span></div>`).join('')}</div>`;
  }

  // Columnas por día (últimos 30 días, los días sin eventos van en cero) con tooltip al pasar el mouse
  function columnasDiaHtml(porDia) {
    const mapa = new Map(porDia.map((d) => [d.dia, d.total]));
    const dias = [];
    const hoy = new Date();
    for (let i = 29; i >= 0; i--) {
      const d = new Date(hoy.getFullYear(), hoy.getMonth(), hoy.getDate() - i);
      const clave = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      dias.push({ dia: clave, total: mapa.get(clave) || 0 });
    }
    const max = Math.max(1, ...dias.map((d) => d.total));
    const corto = (k) => `${k.slice(8, 10)}/${k.slice(5, 7)}`;
    return `<div class="rep-cols" aria-label="Eventos por día">${dias.map((d) =>
      `<span class="rep-col" data-tip="${corto(d.dia)}: ${miles(d.total)} eventos"><span style="height:${d.total ? Math.max(4, (d.total / max) * 100) : 0}%;background:${COLOR_BARRA}"></span></span>`).join('')}
      <div class="rep-tip" hidden></div></div>
      <div class="rep-cols-eje"><span>${corto(dias[0].dia)}</span><span>Máx. ${miles(max)}/día</span><span>${corto(dias[29].dia)}</span></div>
      <details class="rep-tabla"><summary>Ver tabla por día</summary>${tabla(['Día', 'Eventos'],
        dias.filter((d) => d.total).reverse().map((d) => [d.dia, miles(d.total)]))}</details>`;
  }

  function enlazarTooltipColumnas(cont) {
    const caja = cont.querySelector('.rep-cols');
    if (!caja) return;
    const tip = caja.querySelector('.rep-tip');
    caja.querySelectorAll('.rep-col').forEach((c) => {
      c.addEventListener('mouseenter', () => {
        tip.textContent = c.dataset.tip;
        tip.hidden = false;
        const x = c.offsetLeft + c.offsetWidth / 2;
        tip.style.left = `${Math.min(Math.max(x, 50), caja.clientWidth - 50)}px`;
      });
      c.addEventListener('mouseleave', () => { tip.hidden = true; });
    });
  }

  async function cargarResumen() {
    $('repResumen').innerHTML = '<div class="empty">⏳ Calculando resumen en PostGIS…</div>';
    let r;
    try { r = await Api.reportesResumen(filtrosRep()); } catch (err) { errorRep('repResumen', err); return; }
    const stat = (v, t) => `<div class="rep-stat"><b>${miles(v)}</b><span>${esc(t)}</span></div>`;
    // Reportes ciudadanos agrupados por zona
    const porZona = new Map();
    r.reportes_zona.forEach((x) => {
      if (!porZona.has(x.id)) porZona.set(x.id, { id: x.id, nombre: x.nombre, estados: [] });
      porZona.get(x.id).estados.push(x);
    });
    const sec = (t) => `<div class="section-title">${esc(t)}</div>`;
    $('repResumen').innerHTML = `
      <div class="rep-stats">${stat(r.total, 'eventos')}${stat(r.usuarios, 'usuarios')}${stat(r.de_invitados, 'de invitados')}${stat(r.hoy, 'hoy')}${stat(r.con_geometria, 'con geometría')}</div>
      ${r.total ? '' : '<div class="empty">No hay eventos para el periodo elegido.</div>'}
      ${r.por_tipo.length ? sec('Eventos por tipo') + barrasHtml(r.por_tipo.map((x) => ({ etiqueta: `${tipoEv(x.tipo).icono} ${tipoEv(x.tipo).etiqueta}`, total: x.total }))) : ''}
      ${r.total ? sec('Eventos por día (últimos 30 días)') + columnasDiaHtml(r.por_dia) : ''}
      ${r.zonas_mas_consultadas.length ? sec('Zonas WiFi más consultadas') + r.zonas_mas_consultadas.map((z, i) =>
        `<div class="card search-item" data-zona-rep="${esc(z.id)}"><b>${i + 1}. ${esc(z.nombre)}</b><small>${miles(z.total)} consultas</small></div>`).join('') : ''}
      ${r.por_comuna.length ? sec('Eventos por comuna (intersección espacial)') + barrasHtml(r.por_comuna.map((c) => ({ etiqueta: c.comuna, total: c.total }))) : ''}
      ${r.usuarios_mas_activos.length ? sec('Usuarios más activos') + tabla(['Usuario', 'Eventos'],
        r.usuarios_mas_activos.map((u) => [esc(u.nombre), miles(u.total)])) : ''}
      ${porZona.size ? sec('Reportes ciudadanos por zona') + [...porZona.values()].map((z) =>
        `<div class="card search-item" data-zona-rep="${esc(z.id)}"><b>${esc(z.nombre)}</b><small>${z.estados.map((x) =>
          `${esc(ESTADO_TXT[x.estado] || x.estado)} × ${x.total}`).join(' · ')}</small></div>`).join('') : ''}
      <small class="popup-src">Fechas en la zona horaria ${esc(r.zona_horaria)}.</small>`;
    $('repResumen').querySelectorAll('[data-zona-rep]').forEach((el) => el.addEventListener('click', () => verZona(el.dataset.zonaRep)));
    enlazarTooltipColumnas($('repResumen'));
  }

  // ---------- Eventos con filtros y paginación (administrador) ----------
  Object.entries(TIPOS_EVENTO).forEach(([v, t]) => $('repTipo').insertAdjacentHTML('beforeend', `<option value="${v}">${t.icono} ${esc(t.etiqueta)}</option>`));

  async function cargarEventos(mas) {
    if (!mas) { rep.eventos = []; $('repEventos').innerHTML = '<div class="empty">⏳ Cargando…</div>'; }
    const ultimo = rep.eventos[rep.eventos.length - 1];
    try {
      const r = await Api.reportes({ ...filtrosRep(), tipo: $('repTipo').value, usuario: $('repUsuario').value.trim(),
        limite: 50, geometria: '1', antes_de: mas && ultimo ? ultimo.id : undefined });
      rep.eventos = rep.eventos.concat(r.eventos);
      rep.hayMas = r.hay_mas;
      $('repEventos').innerHTML = rep.eventos.length
        ? `<div class="section-title">${miles(rep.eventos.length)} eventos${rep.hayMas ? ' (hay más)' : ''}</div>${rep.eventos.map((e, i) => tarjetaEvento(e, i, true)).join('')}`
        : '<div class="empty">Ningún evento cumple los filtros.</div>';
      $('btnRepMas').hidden = !rep.hayMas;
      enlazarEventos($('repEventos'), rep.eventos);
    } catch (err) { errorRep('repEventos', err); $('btnRepMas').hidden = true; }
  }
  $('btnRepMas').onclick = () => cargarEventos(true);

  // ---------- Usuarios (administrador) ----------
  async function cargarUsuarios() {
    $('repUsuarios').innerHTML = '<div class="empty">⏳ Cargando…</div>';
    let r;
    try { r = await Api.usuarios(); } catch (err) { errorRep('repUsuarios', err); return; }
    $('repUsuarios').innerHTML = `<div class="section-title">${r.usuarios.length} usuarios · almacén: ${r.almacen === 'postgis' ? 'tabla usuario (PostGIS)' : 'memoria (demostración)'}</div>
      ${r.usuarios.map((u) => `<div class="card rep-usuario">
        <b>${esc(u.nombre)}${u.id === usuario.id ? ' <small>(tú)</small>' : ''}</b>
        <small>${esc(u.correo)} · ${u.eventos == null ? '' : `${miles(u.eventos)} eventos · `}último acceso: ${u.ultimo_acceso ? esc(new Date(u.ultimo_acceso).toLocaleString('es-CO')) : 'nunca'}</small>
        <div class="rep-usuario-ctl">
          <select class="input" data-rol="${u.id}" aria-label="Rol de ${esc(u.nombre)}">
            <option value="usuario"${u.rol === 'usuario' ? ' selected' : ''}>Usuario</option>
            <option value="admin"${u.rol === 'admin' ? ' selected' : ''}>Administrador</option></select>
          <label class="switch"><input type="checkbox" data-activo="${u.id}"${u.activo ? ' checked' : ''} /> Activo</label>
        </div></div>`).join('')}`;
    const cambiar = async (id, cambios) => {
      try { await Api.actualizarUsuario(id, cambios); toast('✅ Usuario actualizado'); } catch (err) { toast(err.message); }
      cargarUsuarios();
    };
    $('repUsuarios').querySelectorAll('[data-rol]').forEach((s) => s.addEventListener('change', () => cambiar(s.dataset.rol, { rol: s.value })));
    $('repUsuarios').querySelectorAll('[data-activo]').forEach((c) => c.addEventListener('change', () => cambiar(c.dataset.activo, { activo: c.checked })));
  }

  // ---------- Capa de eventos en el mapa (administrador) ----------
  async function alternarCapaEventos() {
    if (rep.capa) {
      map.removeLayer(rep.capa); rep.capa = null;
      $('btnRepMapa').textContent = '🗺️ Ver en el mapa';
      actualizarLeyenda();
      return;
    }
    let fc;
    try { fc = await Api.reportesGeojson(filtrosRep()); } catch (err) { toast(err.message); return; }
    if (!fc.features.length) { toast('No hay eventos con geometría en el periodo elegido'); return; }
    rep.capa = L.geoJSON(fc, {
      pointToLayer: (f, ll) => {
        const g = GRUPOS_EVENTO[tipoEv(f.properties.tipo).grupo];
        return L.circleMarker(ll, { radius: 6, color: '#fff', weight: 2, fillColor: g ? g.color : '#64748b', fillOpacity: 0.95 });
      },
      onEachFeature: (f, l) => {
        const p = f.properties;
        l.bindTooltip(`<b>${esc(tipoEv(p.tipo).etiqueta)}</b>${p.elemento ? `<br>${esc(p.elemento)}` : ''}<br><small>${esc(p.usuario)} · ${esc(p.fecha)}</small>`, { direction: 'top' });
      },
    }).addTo(map);
    rep.conteoGrupos = {};
    fc.features.forEach((f) => { const g = tipoEv(f.properties.tipo).grupo; if (g) rep.conteoGrupos[g] = (rep.conteoGrupos[g] || 0) + 1; });
    map.flyToBounds(rep.capa.getBounds(), { padding: [50, 50], maxZoom: 15, duration: 0.8 });
    $('btnRepMapa').textContent = '🗺️ Ocultar del mapa';
    actualizarLeyenda();
  }
  $('btnRepMapa').onclick = alternarCapaEventos;

  function guardarArchivo(blob, nombre) {
    const url = URL.createObjectURL(blob);
    const a = Object.assign(document.createElement('a'), { href: url, download: nombre });
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  $('btnRepCsv').onclick = async () => {
    try { const { blob, nombre } = await Api.reportesCsv(filtrosRep()); guardarArchivo(blob, nombre); } catch (err) { toast(err.message); }
  };
  $('btnRepGeojson').onclick = async () => {
    try {
      const fc = await Api.reportesGeojson(filtrosRep());
      guardarArchivo(new Blob([JSON.stringify(fc)], { type: 'application/geo+json' }), `reportes_wifimap_${new Date().toISOString().slice(0, 10).replace(/-/g, '')}.geojson`);
    } catch (err) { toast(err.message); }
  };

  // ---------- Vistas del panel ----------
  function mostrarVistaRep(vista) {
    rep.vista = vista;
    document.querySelectorAll('#segReportes button').forEach((b) => b.classList.toggle('active', b.dataset.vista === vista));
    document.querySelectorAll('#panel-reportes .rep-vista').forEach((s) => { s.hidden = s.dataset.vista !== vista; });
    $('repFiltros').hidden = !esAdmin || !['resumen', 'eventos'].includes(vista);
    $('repFiltrosEventos').hidden = vista !== 'eventos';
    refrescarReportes();
  }
  function refrescarReportes() {
    if (esInvitado) return;
    if (rep.vista === 'mios') cargarMios();
    else if (rep.vista === 'resumen') cargarResumen();
    else if (rep.vista === 'eventos') cargarEventos(false);
    else if (rep.vista === 'usuarios') cargarUsuarios();
  }
  if (esAdmin) {
    $('segReportes').hidden = false;
    document.querySelectorAll('#segReportes button').forEach((b) => b.addEventListener('click', () => mostrarVistaRep(b.dataset.vista)));
    $('btnRepAplicar').onclick = () => {
      if (rep.capa) { map.removeLayer(rep.capa); rep.capa = null; alternarCapaEventos(); }
      refrescarReportes();
    };
  }
  document.querySelector('.rail-btn[data-panel="reportes"]').addEventListener('click', () => {
    if ($('panel-reportes').classList.contains('open')) mostrarVistaRep(rep.vista);
  });

  // ---------- Estado del sistema ----------
  function pintarEstado(health) {
    const fila = (n, ok, det) => `<div class="card"><b><span class="dot ${ok ? 'on' : 'off'}" style="display:inline-block;margin-right:6px"></span>${esc(n)}</b><small>${esc(det)}</small></div>`;
    const bd = health && health.baseDatos;
    const srv = health && health.geoserver;
    const capasOk = srv && srv.capas ? Object.values(srv.capas).filter((c) => c.wms && c.wfs).length : 0;
    const capasTot = srv && srv.capas ? Object.keys(srv.capas).length : 0;
    $('infoBox').innerHTML =
      fila('API REST (Node.js + Express)', !!health, health ? `En línea · v${health.version} · modo ${health.modo}` : 'Sin respuesta') +
      fila('PostgreSQL / PostGIS', bd && bd.conectada, bd ? (bd.conectada ? `BD ${bd.baseDeDatos} · PostGIS ${bd.postgis || 'no instalado'}` : bd.configurada ? `Error: ${bd.error}` : 'Pendiente de configurar en backend/.env') : '—') +
      fila('GeoServer (WMS/WFS)', srv && srv.wms && srv.wfs, srv && srv.configurado ? `Workspace ${srv.workspace} · ${capasOk}/${capasTot} capas publicadas` : 'Pendiente de configurar') +
      fila('Capa temática WiFi', todas.length > 0, `${todas.length} zonas · ${fuenteDatos === 'PRUEBA' ? 'datos de prueba' : 'PostGIS (v_zonas_wifi)'}`) +
      fila('Autenticación JWT', true, esInvitado ? 'Sesión de invitado' : `Sesión de ${usuario.nombre} (${usuario.rol})`) +
      fila('Usuarios y reportes', health && health.almacenUsuarios === 'postgis', !health ? '—'
        : health.almacenUsuarios === 'postgis' ? 'Tablas usuario y reporte en PostGIS' : 'Modo demostración (en memoria, no persiste)');
  }

  // ---------- Inicio ----------
  (async () => {
    let cfg = null, health = null;
    try { [cfg, health] = await Promise.all([Api.config(), Api.health()]); } catch { /* API caída */ }
    gs = cfg && cfg.geoserver;
    if (cfg && cfg.radioMax) $('radio').max = cfg.radioMax;
    if (cfg && cfg.radioDefecto) { $('radio').value = cfg.radioDefecto; $('radioVal').textContent = cfg.radioDefecto; }
    await cargarOpcionesFiltro();
    iniciarWms(health && health.geoserver);
    configurarModos(cfg && cfg.rutas);
    await cargarWifi();
    llenarDestinos();
    pintarEstado(health);
  })();
})();
