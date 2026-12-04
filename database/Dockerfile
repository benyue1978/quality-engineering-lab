FROM node:24-bookworm-slim AS workspace

WORKDIR /app
RUN npm install --global pnpm@10.34.9

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY database/package.json ./database/
FROM workspace AS build-check
RUN pnpm install --filter @lab/database --frozen-lockfile
COPY database/src ./database/src
COPY database/tsconfig*.json ./database/
RUN pnpm --filter @lab/database build

FROM workspace AS init
RUN pnpm install --filter @lab/database --prod --frozen-lockfile

COPY database/src ./database/src
COPY database/migrations ./database/migrations

USER node
CMD ["pnpm", "--filter", "@lab/database", "run", "init"]
