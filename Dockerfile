# Build the Vite dashboard first, then package it with the API.
FROM node:22-alpine AS web-build
WORKDIR /workspace/web
COPY web/package*.json ./
RUN npm ci
COPY web/ ./
ARG VITE_TILE_URL=https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png
ARG VITE_TILE_ATTRIBUTION=© OpenStreetMap contributors
ENV VITE_TILE_URL=$VITE_TILE_URL
ENV VITE_TILE_ATTRIBUTION=$VITE_TILE_ATTRIBUTION
RUN npm run build

FROM node:22-alpine AS runtime
ENV NODE_ENV=production
WORKDIR /app/server
COPY server/package*.json ./
RUN npm ci --omit=dev
COPY server/ ./
COPY --from=web-build /workspace/web/dist /app/web-dist
ENV WEB_DIST_DIR=/app/web-dist
EXPOSE 4000
CMD ["sh", "-c", "npm run db:init && npm run db:migrate && npm run db:bootstrap-admin && npm start"]
