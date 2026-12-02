# =============================================================
#  WiFiMap Bucaramanga — API REST (Node.js 22 + Express)
#  Contexto de construcción: carpeta backend/ (ver backend/.dockerignore).
#  Sin credenciales: todas las variables llegan desde docker-compose.yml / .env.
# =============================================================
FROM node:22-alpine

ENV NODE_ENV=production
WORKDIR /app/backend

# Dependencias primero (capa en caché mientras no cambie package-lock.json)
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

COPY src ./src
COPY scripts ./scripts

# Usuario sin privilegios incluido en la imagen oficial de Node
USER node
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=10s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3000/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "src/server.js"]
