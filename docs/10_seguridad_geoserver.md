# Seguridad por roles en GeoServer

Responde a los requisitos **"roles y seguridad de acceso en GeoServer"** (Fase 2) y **"seguridad a nivel de
capas y usuarios"** (objetivo 6). Las capas del workspace `wifimap` dejan de ser públicas: solo las lee la
**cuenta de servicio** de la API, y solo el administrador puede modificarlas.

```
Navegador ──► API /api/ogc/{wms|wfs} ──(Basic auth: cuenta de servicio, rol ROLE_WIFIMAP_LECTOR)──► GeoServer
                 │  lista blanca de capas y operaciones de solo lectura
                 └─ el navegador nunca recibe credenciales de GeoServer

Anónimo ──────────────────────────────────────────────────────────────────────────► GeoServer  ✗ (capas ocultas)
```

## 1. Qué configura `geoserver/configurar_seguridad.sh`

| Elemento | Valor | Efecto |
|---|---|---|
| Rol | `ROLE_WIFIMAP_LECTOR` | Lectura de las capas del proyecto |
| Usuario | `GEOSERVER_USER` (por defecto `wifimap_api`) con ese rol | Cuenta de servicio que usa el backend |
| Regla de datos | `wifimap.*.r = ROLE_WIFIMAP_LECTOR, ADMIN` | Un anónimo ya no ve ni consulta las capas (modo de catálogo *HIDE*) |
| Regla de datos | `wifimap.*.w = ADMIN` | Solo el administrador escribe |
| Regla de servicio | `wfs.Transaction = ADMIN`, `wfs.LockFeature = ADMIN` | WFS-T restringido |
| API REST | `/rest/**` solo administrador (configuración por defecto de GeoServer) | Ya verificado: HTTP 401 sin credenciales |

Además, la API añade su propia capa de control (ya activa):

- Solo reenvía `GetCapabilities`, `GetMap`, `GetFeatureInfo` y `GetLegendGraphic` (WMS), y
  `GetCapabilities`, `DescribeFeatureType` y `GetFeature` (WFS).
- Solo atiende las capas configuradas en `.env`.
- Bloquea `SLD`, `SLD_BODY` y `REMOTE_OWS_*`.

## 2. Cómo aplicarlo

1. Elija la contraseña de la cuenta de servicio (mínimo 12 caracteres). Puede escribirla en
   `backend/.env` antes de empezar, o dejar que el script la pida:

   ```
   GEOSERVER_USER=wifimap_api
   GEOSERVER_PASSWORD=<la contraseña que elija>
   ```

2. Ejecute (Git Bash en Windows):

   ```bash
   bash geoserver/configurar_seguridad.sh
   ```

   El script pide la contraseña del **administrador** de GeoServer si no está en `GEOSERVER_ADMIN_PASSWORD`.
   No la guarda ni la muestra. Al final:
   - comprueba que un anónimo ya no puede leer la capa límite y que la cuenta de servicio sí;
   - si la contraseña de servicio se escribió por teclado, ofrece guardarla en `backend/.env`.

3. Reinicie la API (`npm start`) y abra `http://localhost:3000/api/health`: GeoServer debe seguir con 5/5
   capas. El visor no cambia.

Para volver a dejar las capas públicas: `bash geoserver/configurar_seguridad.sh --revertir`.

### Verificación (2026-12-02, instalación local)

| Prueba | Resultado |
|---|---|
| Anónimo: WFS `GetFeature` en `wifimap/ows` | 404: el workspace queda oculto |
| Anónimo: WMS `GetCapabilities` global | 0 capas `wifimap:` |
| Cuenta de servicio: WFS `GetFeature` | 200, `FeatureCollection` |
| Cuenta de servicio: API REST | 403 |
| Cuenta de servicio: WFS-T (`Transaction`/`Delete`) | 403 |
| API reiniciada: `/api/health` | WMS y WFS en línea, 5/5 capas |
| Visor | Teselas WMS, leyendas (`GetLegendGraphic`) y WFS de comunas cargan por el proxy |
| Contraseña de servicio | Solo en `backend/.env` (0 archivos más) |

## 3. Equivalente en la interfaz web de GeoServer

1. **Seguridad → Usuarios, grupos y roles → Roles → Agregar** `ROLE_WIFIMAP_LECTOR`.
2. **Usuarios → Agregar** `wifimap_api`, con contraseña y rol `ROLE_WIFIMAP_LECTOR`.
3. **Seguridad → Datos → Agregar regla**:
   - workspace `wifimap`, capa `*`, acceso *Lectura*, rol `ROLE_WIFIMAP_LECTOR` y `ADMIN`;
   - otra regla igual con acceso *Escritura* solo para `ADMIN`.
4. **Seguridad → Servicios → Agregar regla**: `wfs` / `Transaction` → `ADMIN` (y `LockFeature`).

## 4. Despliegue

- Use contraseñas distintas en el servidor y cambie la del usuario `admin` de GeoServer.
- `GEOSERVER_ADMIN_PASSWORD` no es necesaria en el servidor: solo la usan los scripts.
- GeoServer puede quedar sin acceso desde Internet (solo la API lo consulta). En ese caso `GEOSERVER_URL`
  apunta a la dirección interna.
