FROM node:24-bookworm-slim AS workspace
WORKDIR /app
RUN npm install --global pnpm@10.34.9
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY frontend/package.json frontend/
COPY backend/package.json backend/
COPY database/package.json database/
COPY testing/package.json testing/

FROM workspace AS build
RUN pnpm --filter @lab/backend... install --frozen-lockfile
COPY backend/ backend/
COPY database/ database/
RUN pnpm --filter @lab/backend... build

FROM workspace AS production-dependencies
RUN pnpm --filter @lab/backend... install --prod --frozen-lockfile

FROM node:24-bookworm-slim AS runtime
WORKDIR /app/backend
ENV NODE_ENV=production
COPY --from=production-dependencies --chown=node:node /app /app
COPY --from=build --chown=node:node /app/backend/dist ./dist
COPY --from=build --chown=node:node /app/database/dist /app/database/dist
COPY --from=build --chown=node:node /app/database/migrations /app/database/migrations
USER node
EXPOSE 3000
CMD ["node", "dist/server.js"]
