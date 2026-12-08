FROM node:24-bookworm-slim AS build

WORKDIR /app
COPY interest-form/package.json interest-form/package-lock.json ./
RUN npm ci
COPY interest-form/tsconfig.json ./
COPY interest-form/src ./src
COPY interest-form/checks ./checks
RUN npm run build

FROM node:24-bookworm-slim

ENV NODE_ENV=production
ENV PORT=3000
ENV DB_PATH=/app/data/kazipulse.db
WORKDIR /app
COPY interest-form/package.json interest-form/package-lock.json ./
RUN npm ci --omit=dev && mkdir -p /app/data && chown -R node:node /app
COPY --from=build --chown=node:node /app/dist/src ./dist/src
COPY --chown=node:node interest-form/public ./public
COPY --chown=node:node interest-form/private ./private
USER node
EXPOSE 3000
CMD ["node", "dist/src/server.js"]
