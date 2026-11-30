# Image de production. Aucune dépendance npm : Node 24 suffit (SQLite intégré).
FROM node:24-alpine
WORKDIR /app
COPY backend/package.json ./
COPY backend/src ./src
RUN mkdir -p /data && chown node:node /data
ENV NODE_ENV=production PORT=3000 DATA_DIR=/data TRUST_PROXY=1
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s CMD wget -q -O /dev/null http://127.0.0.1:3000/sante || exit 1
CMD ["node", "src/index.js"]
