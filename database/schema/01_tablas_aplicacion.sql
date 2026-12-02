-- =============================================================
--  WiFiMap Bucaramanga · 01 — Tablas de la aplicación
--  usuario : cuentas del visor (registro e inicio de sesión)
--  reporte : registro de eventos y consultas con información geográfica
--
--  No modifica las capas cargadas desde QGIS. Idempotente.
-- =============================================================

-- ---------- usuario ----------
CREATE TABLE IF NOT EXISTS public.usuario (
  id             serial       PRIMARY KEY,
  nombre         varchar(120) NOT NULL,
  correo         varchar(160) NOT NULL,
  password_hash  varchar(100) NOT NULL,            -- hash bcrypt, nunca la contraseña
  rol            varchar(20)  NOT NULL DEFAULT 'usuario'
                 CONSTRAINT usuario_rol_ck CHECK (rol IN ('usuario', 'admin')),
  activo         boolean      NOT NULL DEFAULT true,
  creado_en      timestamptz  NOT NULL DEFAULT now(),
  ultimo_acceso  timestamptz,
  CONSTRAINT usuario_correo_ck CHECK (correo ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$')
);
-- Correo único sin distinguir mayúsculas
CREATE UNIQUE INDEX IF NOT EXISTS usuario_correo_uk ON public.usuario (lower(correo));

COMMENT ON TABLE  public.usuario IS 'Usuarios registrados del visor WiFiMap. Los invitados no se guardan aquí.';
COMMENT ON COLUMN public.usuario.password_hash IS 'Hash bcrypt de la contraseña';
COMMENT ON COLUMN public.usuario.rol IS 'usuario: consulta, análisis y rutas · admin: además reportes globales y gestión de usuarios';

-- ---------- reporte ----------
-- Cada fila guarda QUIÉN consultó (datos del usuario en ese momento),
-- QUÉ elemento o análisis (capa, id, nombre, atributos) y DÓNDE (geometría).
CREATE TABLE IF NOT EXISTS public.reporte (
  id               bigserial    PRIMARY KEY,
  usuario_id       integer      REFERENCES public.usuario (id) ON DELETE SET NULL,
  usuario_nombre   varchar(120),
  usuario_correo   varchar(160),
  usuario_rol      varchar(20)  NOT NULL DEFAULT 'invitado',
  tipo_evento      varchar(30)  NOT NULL
                   CONSTRAINT reporte_tipo_ck CHECK (tipo_evento IN (
                     'consulta_elemento',  -- ficha de un elemento desde el buscador o el mapa
                     'busqueda',           -- texto buscado y número de resultados
                     'buffer',             -- área de influencia alrededor de un punto
                     'proximidad',         -- zonas WiFi más cercanas
                     'interseccion',       -- cruce entre capas (zonas por comuna/barrio, área dibujada)
                     'area',               -- polígono dibujado: área, centroide y elementos contenidos
                     'ruta',               -- cálculo de ruta origen -> destino
                     'inicio_sesion',
                     'registro'
                   )),
  capa             varchar(60),               -- tabla/capa del elemento consultado
  elemento_id      varchar(60),
  elemento_nombre  varchar(200),
  detalle          jsonb        NOT NULL DEFAULT '{}'::jsonb,  -- atributos y parámetros de la consulta
  geom             geometry(Geometry, 4326),  -- geometría del elemento o del análisis
  fecha            timestamptz  NOT NULL DEFAULT now()
);

-- Tipos de evento vigentes (se redefine para bases creadas con una versión anterior del script)
--   reporte_zona: reporte ciudadano del estado de una zona WiFi (funciona, lenta, sin servicio...)
ALTER TABLE public.reporte DROP CONSTRAINT IF EXISTS reporte_tipo_ck;
ALTER TABLE public.reporte ADD CONSTRAINT reporte_tipo_ck CHECK (tipo_evento IN (
  'consulta_elemento', 'busqueda', 'buffer', 'proximidad', 'interseccion', 'area', 'ruta',
  'inicio_sesion', 'registro', 'reporte_zona'));

CREATE INDEX IF NOT EXISTS reporte_geom_gix    ON public.reporte USING gist (geom);
CREATE INDEX IF NOT EXISTS reporte_fecha_idx   ON public.reporte (fecha DESC);
CREATE INDEX IF NOT EXISTS reporte_usuario_idx ON public.reporte (usuario_id);
CREATE INDEX IF NOT EXISTS reporte_tipo_idx    ON public.reporte (tipo_evento);

COMMENT ON TABLE  public.reporte IS 'REPORTE: eventos y consultas del visor con datos del usuario y del elemento consultado (incluida su geometría).';
COMMENT ON COLUMN public.reporte.usuario_nombre IS 'Copia del nombre al momento del evento (se conserva aunque el usuario se elimine)';
COMMENT ON COLUMN public.reporte.detalle IS 'Atributos del elemento y parámetros (radio, texto buscado, distancia de ruta, etc.)';
