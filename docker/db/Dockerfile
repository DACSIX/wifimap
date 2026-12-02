# =============================================================
#  WiFiMap Bucaramanga — PostgreSQL 18 + PostGIS 3.6 + pgRouting 4.0
#  Base: imagen oficial postgis/postgis (Debian 13, amd64/arm64).
#  pgRouting se instala del repositorio oficial de PostgreSQL (PGDG): la API calcula
#  las rutas con pgr_dijkstra sobre public.red_vial.
# =============================================================
FROM postgis/postgis:18-3.6

RUN apt-get update \
 && apt-get install -y --no-install-recommends postgresql-18-pgrouting \
 && rm -rf /var/lib/apt/lists/*

# El script de la imagen base crea template_postgis y extensiones que el proyecto no usa
# (topology, tiger geocoder). Se reemplaza por el nuestro, que crea solo postgis y pgrouting
# y restaura el respaldo del proyecto. Solo se ejecuta con el volumen de datos VACÍO.
RUN rm -f /docker-entrypoint-initdb.d/10_postgis.sh
COPY --chmod=755 wifimap-restaurar.sh /usr/local/bin/wifimap-restaurar
COPY --chmod=755 initdb/ /docker-entrypoint-initdb.d/
