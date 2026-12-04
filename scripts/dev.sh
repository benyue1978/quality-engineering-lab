#!/usr/bin/env bash
set -euo pipefail

export DATABASE_URL="${DATABASE_URL:-postgresql://lab:local-lab@127.0.0.1:${POSTGRES_PORT:-54329}/lab}"
export PORT="${BACKEND_PORT:-3000}"
export API_URL="${API_URL:-http://127.0.0.1:$PORT}"

docker compose up -d --wait postgres
pnpm --filter @lab/database build
pnpm --filter @lab/database run init

pnpm --filter @lab/backend dev &
backend_pid=$!
trap 'kill "$backend_pid" 2>/dev/null || true; wait "$backend_pid" 2>/dev/null || true' EXIT
pnpm --filter @lab/frontend dev
