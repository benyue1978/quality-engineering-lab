FROM node:24-bookworm-slim AS node-runtime

FROM mcr.microsoft.com/playwright:v1.65.2-noble
COPY --from=node-runtime /usr/local/bin/node /usr/local/bin/node
WORKDIR /app
RUN npm install --global pnpm@10.34.9
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml ./
COPY DESIGN.md ./
COPY frontend/package.json frontend/
COPY backend/package.json backend/
COPY database/package.json database/
COPY testing/package.json testing/
RUN pnpm install --frozen-lockfile
COPY frontend/ frontend/
COPY backend/ backend/
COPY database/ database/
COPY testing/ testing/
ENV PLAYWRIGHT_BROWSERS_PATH=/ms-playwright
CMD ["pnpm", "test:system"]
