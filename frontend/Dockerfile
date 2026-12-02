# =============================================================
#  WiFiMap Bucaramanga — Visor web (HTML + CSS + JS + Leaflet) servido por Nginx
#  Nginx es además el punto de entrada único: /api -> backend, /geoserver -> GeoServer.
#  Contexto de construcción: raíz del proyecto (usa frontend/, IMGCartas/ y docker/nginx/).
# =============================================================
FROM nginx:1.28-alpine

COPY docker/nginx/default.conf /etc/nginx/conf.d/default.conf

COPY frontend/index.html frontend/login.html /usr/share/nginx/html/
COPY frontend/css/ /usr/share/nginx/html/css/
COPY frontend/js/  /usr/share/nginx/html/js/
# Imagen representativa de las zonas WiFi (la API la anuncia como /imagenes/...)
COPY IMGCartas/ /usr/share/nginx/html/imagenes/

EXPOSE 80
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -q -O /dev/null http://127.0.0.1/ || exit 1
