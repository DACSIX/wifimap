# Etapa 7 — Usuarios, registro de eventos y reportes (tabla REPORTE)

Responde al ítem 5 de la rúbrica (20 %), **registro de eventos y reportes**, y al requisito de **usuarios
con autenticación**. Cada acción relevante del visor queda guardada en la tabla `public.reporte` de PostGIS
con **quién** la hizo, **qué** consultó y **dónde** (geometría). El administrador la consulta, la filtra, la
ve en el mapa y la exporta.

```
Visor ──► API (Express + JWT) ──► public.usuario  (cuentas, rol, activo, último acceso)
                               └─► public.reporte  (eventos con geometría EPSG:4326)
```

---

## 1. Usuarios y roles

| Rol | Puede |
|---|---|
| **Invitado** (sin cuenta) | Ver el mapa, las capas, buscar y abrir fichas. Sus consultas también se registran (`usuario_rol = 'invitado'`) |
| **usuario** | Además: análisis espacial, rutas, reportar el estado de una zona y ver **sus** consultas |
| **admin** | Además: resumen global, todos los eventos con filtros, capa de eventos en el mapa, exportación CSV/GeoJSON y gestión de usuarios (rol y activación) |

- Las cuentas se guardan en `public.usuario` con la contraseña como **hash bcrypt** (`BCRYPT_ROUNDS`).
  La contraseña nunca se guarda ni se devuelve.
- La sesión es un **JWT** firmado con `JWT_SECRET` (duración `JWT_EXPIRES_IN`).
- Los permisos de administrador se comprueban **en la base de datos** en cada petición (`requiereAdmin`):
  si a alguien le quitan el rol o lo desactivan, pierde el acceso aunque su token siga vigente.
- Una cuenta desactivada no puede iniciar sesión (403).
- No se puede quitar el rol ni desactivar al **último administrador activo** (409).
- Si la tabla `usuario` no existe, la API trabaja en **modo demostración** (cuentas en memoria) y lo
  indica en `GET /api/health` → `almacenUsuarios` y en el panel ℹ️ *Info*.

### Crear el administrador real

```bash
cd backend
node scripts/crear_admin.js                       # pide nombre, correo y contraseña (oculta)
node scripts/crear_admin.js --promover correo@x   # convierte en admin una cuenta ya registrada
```

### Cuentas de prueba

`USUARIOS_DEMO=true` en `backend/.env` agrega a la tabla `usuario` las cuentas de
`backend/src/data/usuarios_demo.json` (un usuario y un administrador de prueba). Es solo para desarrollo:
se ignora con `NODE_ENV=production`. En el despliegue se deja en `false` y se usa `crear_admin.js`.

---

## 2. Qué se registra

| `tipo_evento` | Cuándo | Geometría guardada |
|---|---|---|
| `consulta_elemento` | Se abre la ficha de una zona WiFi (como máximo una vez por minuto por zona) o de un barrio, comuna o vía | Punto de la zona o geometría del elemento |
| `busqueda` | Se elige un resultado del buscador (texto buscado, número de resultados) | Punto del resultado |
| `buffer` | Análisis de área de influencia | Polígono del buffer |
| `proximidad` | Zonas más cercanas a un punto | Punto de origen |
| `area` | Polígono dibujado | Polígono |
| `interseccion` | Indicadores por comuna o por barrio | — |
| `ruta` | Cálculo de una ruta (modo, motor, distancia, tiempo) | Línea del trayecto |
| `reporte_zona` | Un usuario reporta el estado de una zona: *funciona*, *lenta*, *sin servicio*, *no la encontré*, con comentario opcional (máx. 300 caracteres) | Punto de la zona |
| `inicio_sesion`, `registro` | Autenticación | — |

Detalles técnicos:

- **Datos del usuario**: se copian `usuario_nombre`, `usuario_correo` y `usuario_rol` del momento del
  evento, así el historial se conserva aunque el usuario cambie o se elimine (`ON DELETE SET NULL`).
- **Geometría**: se guarda con `ST_MakeValid(ST_SimplifyPreserveTopology(geom, 0.00001))` en EPSG:4326.
  Así se reduce el tamaño de las rutas y los buffers sin perder forma (≈ 1 m).
- **Parámetros**: van en `detalle` (jsonb). Por ejemplo, el radio del buffer, el texto buscado, la distancia de
  la ruta o el estado reportado.
- **Sin bloqueos**: el registro es "dispara y olvida". Si falla, la consulta principal responde igual y solo
  se escribe un aviso en el log del servidor.
- **Protección**: `POST /api/eventos` acepta como máximo 120 eventos por minuto por IP. Solo admite los
  tipos `consulta_elemento` y `busqueda`; los demás eventos los registra la propia API.
- **Zona horaria**: fechas, filtros por día y agrupaciones usan `REPORTES_ZONA_HORARIA`
  (por defecto `America/Bogota`).

---

## 3. En el visor

**Ventana de una zona WiFi → 📝 Reportar estado**: abre un pequeño formulario con los cuatro estados y un
comentario. Los invitados ven un aviso para iniciar sesión.

**Panel 📊 Reportes**:

| Vista | Quién | Contenido |
|---|---|---|
| **Mías** | usuario y admin | Últimas 100 acciones propias. Al hacer clic se dibuja su geometría en el mapa |
| **Resumen** | admin | Tarjetas (eventos, usuarios, invitados, hoy, con geometría), barras por tipo, columnas por día de los últimos 30 días (con tooltip y tabla), zonas más consultadas, **eventos por comuna** (intersección espacial `ST_Intersects`), usuarios más activos y reportes ciudadanos por zona |
| **Eventos** | admin | Lista con filtros por tipo, usuario (nombre o correo) y fechas; paginación "Cargar más" |
| **Usuarios** | admin | Cambiar rol (usuario / administrador) y activar o desactivar cuentas |

Botones del resumen:

- **🗺️ Ver en el mapa**: capa de puntos con 4 colores (consultas, análisis, rutas, reportes ciudadanos),
  borde blanco, tooltip y sección propia en la leyenda.
- **⬇️ CSV**: archivo separado por `;` con BOM (abre bien en Excel). Incluye coordenadas, tipo de geometría,
  WKT y detalle.
- **⬇️ GeoJSON**: los mismos eventos como puntos, para abrirlos en QGIS.

Las fechas *Desde* / *Hasta* se aplican al resumen, a la lista, al mapa y a las exportaciones.

---

## 4. Endpoints

| Método y ruta | Acceso | Descripción |
|---|---|---|
| `POST /api/auth/registro` | Público | Crea una cuenta (rol `usuario`) |
| `POST /api/auth/login` | Público | Devuelve `{ token, usuario }`. 403 si la cuenta está desactivada |
| `GET /api/auth/perfil` | JWT | Datos de la sesión |
| `POST /api/eventos` | Opcional | `{ tipo: 'consulta_elemento', zona }` o `{ tipo: 'busqueda', q, total, resultado }` |
| `POST /api/zonas/:id/reportes` | JWT | `{ estado: funciona \| lenta \| sin_servicio \| no_encontrada, comentario? }` |
| `GET /api/reportes/mios` | JWT | Eventos del usuario, con geometría |
| `GET /api/reportes` | admin | `?tipo=a,b&desde=AAAA-MM-DD&hasta=&usuario=&limite=&antes_de=&geometria=1` → `{ eventos, hay_mas }` |
| `GET /api/reportes/resumen` | admin | Estadísticas (mismos filtros) |
| `GET /api/reportes/geojson` | admin | FeatureCollection (punto representativo, máx. 2000) |
| `GET /api/reportes/exportar.csv` | admin | Descarga `reporte_wifimap_AAAAMMDD.csv` |
| `GET /api/usuarios` | admin | Lista con número de eventos y último acceso |
| `PATCH /api/usuarios/:id` | admin | `{ rol?, activo? }` |

Errores: 400 (tipo, estado o fecha inválidos), 401 (sin sesión), 403 (no es admin o cuenta desactivada),
404 (usuario o zona inexistente), 409 (último administrador), 429 (exceso de eventos; 10 inicios de sesión
fallidos por IP en 15 min; 20 registros por IP por hora), 503 (sin base de datos).

---

## 5. Consultas SQL útiles

```sql
-- Últimos eventos con su geometría en texto
SELECT id, fecha AT TIME ZONE 'America/Bogota' AS fecha, usuario_nombre, tipo_evento,
       elemento_nombre, GeometryType(geom), ST_AsText(ST_PointOnSurface(geom))
  FROM public.reporte ORDER BY id DESC LIMIT 20;

-- Zonas WiFi con más reportes de "sin servicio"
SELECT elemento_nombre, count(*) FROM public.reporte
 WHERE tipo_evento = 'reporte_zona' AND detalle->>'estado' = 'sin_servicio'
 GROUP BY 1 ORDER BY 2 DESC;

-- Eventos por comuna (intersección espacial)
SELECT c.nombre_com, count(*) FROM public."ComunasBucaramanga4326" c
  JOIN public.reporte r ON ST_Intersects(c.geom, ST_PointOnSurface(r.geom))
 GROUP BY 1 ORDER BY 2 DESC;
```

En QGIS la tabla `reporte` se puede abrir directamente como capa (columna `geom`, EPSG:4326).

---

## 6. Pruebas realizadas

| Prueba | Resultado |
|---|---|
| Almacén de usuarios | `postgis`; cuentas de prueba creadas con `USUARIOS_DEMO=true` |
| Registro de cada tipo de evento | Todos guardados; geometrías POINT, POLYGON y LINESTRING según el tipo |
| Eventos de invitado | Guardados con `usuario_rol = 'invitado'` y sin `usuario_id` |
| Permisos | 401 sin token; 403 para un usuario no admin en las rutas de administración |
| Filtros y paginación | Por tipo, fechas y usuario; cursor `antes_de` sin repetir eventos; tipo inválido → 400 |
| Resumen | Totales, por tipo, por día, por comuna, zonas más consultadas y reportes ciudadanos coherentes con la tabla |
| Exportación | CSV con cabecera y BOM (las longitudes negativas no se alteran); GeoJSON con todos los eventos con geometría |
| Gestión de usuarios | Cambio de rol y activación; último admin protegido (409); usuario inexistente 404; rol inválido 400 |
| Visor (usuario) | Reportar estado desde la ventana de una zona; "Mías" muestra búsqueda, consulta y reporte con su geometría |
| Visor (admin) | Resumen, lista filtrada, capa de eventos con leyenda, clic en una ruta guardada la dibuja; sin errores en la consola |

Archivos:

- `database/schema/01_tablas_aplicacion.sql`
- `backend/src/services/usuarios.service.js`
- `backend/src/services/reportes.service.js`
- `backend/src/middlewares/auth.js`
- `backend/src/controllers/auth.controller.js`
- `backend/src/routes/index.js`
- `backend/scripts/crear_admin.js`
- `frontend/js/app.js` (sección *Reportes*)
- `frontend/index.html` (`panel-reportes`)
