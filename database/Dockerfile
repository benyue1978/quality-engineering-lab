FROM node:24-bookworm-slim

WORKDIR /app
RUN npm install --global pnpm@10.34.9

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY database/package.json ./database/
RUN pnpm install --filter @lab/database --prod --frozen-lockfile

COPY database/src ./database/src
COPY database/migrations ./database/migrations

USER node
CMD ["pnpm", "--filter", "@lab/database", "run", "init"]
