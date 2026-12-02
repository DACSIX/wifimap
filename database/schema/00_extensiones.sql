-- =============================================================
--  WiFiMap Bucaramanga · 00 — Extensiones
--  Idempotente: puede ejecutarse varias veces.
-- =============================================================
CREATE EXTENSION IF NOT EXISTS postgis;

-- Comprobación: versión de PostGIS y disponibilidad de los SRID usados
--   4326 = WGS 84 (almacenamiento y servicios OGC)
--   9377 = MAGNA-SIRGAS / Origen-Nacional (shapefiles originales de QGIS)
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM spatial_ref_sys WHERE srid = 9377) THEN
    RAISE WARNING 'El SRID 9377 no está en spatial_ref_sys: la transformación 9377 -> 4326 no estará disponible';
  END IF;
  RAISE NOTICE 'PostGIS %', postgis_lib_version();
END $$;
