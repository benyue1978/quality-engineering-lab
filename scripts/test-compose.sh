#!/usr/bin/env bash
set -euo pipefail

project="lab-test-$$"
failure_project="$project-init-failure"
export LAB_IMAGE_TAG="$project"
export POSTGRES_PORT=0 POSTGRES_TEST_PORT=0 BACKEND_PORT=0 FRONTEND_PORT=0
export SESSION_SECRET="$(node -e 'process.stdout.write(require("node:crypto").randomBytes(48).toString("base64url"))')"
export DEMO_USER_ONE_EMAIL="user-one-$project@example.test"
export DEMO_USER_ONE_PASSWORD="$(node -e 'process.stdout.write(require("node:crypto").randomBytes(24).toString("base64url"))')"
export DEMO_USER_TWO_EMAIL="user-two-$project@example.test"
export DEMO_USER_TWO_PASSWORD="$(node -e 'process.stdout.write(require("node:crypto").randomBytes(24).toString("base64url"))')"
mkdir -p artifacts/compose artifacts/playwright
report_dir="$(mktemp -d artifacts/playwright/compose-XXXXXXXX)"

compose() {
  DB_INIT_DATABASE_URL=postgresql://lab_migrator:local-migrate@postgres:5432/lab \
    docker compose --project-name "$project" --profile test "$@"
}

cleanup() {
  exit_status=$?
  trap - EXIT
  compose ps -a > artifacts/compose/services.txt 2>&1 || true
  compose logs --no-color > artifacts/compose/services.log 2>&1 || true
  docker compose --project-name "$failure_project" logs --no-color > artifacts/compose/failed-init.log 2>&1 || true
  if ! node --input-type=module - "$report_dir" artifacts/compose/services.log artifacts/compose/failed-init.log <<'NODE'
import { readdir, readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'

const roots = process.argv.slice(2)
const secrets = [
  ['DEMO_USER_ONE_EMAIL', process.env.DEMO_USER_ONE_EMAIL],
  ['DEMO_USER_ONE_PASSWORD', process.env.DEMO_USER_ONE_PASSWORD],
  ['DEMO_USER_TWO_EMAIL', process.env.DEMO_USER_TWO_EMAIL],
  ['DEMO_USER_TWO_PASSWORD', process.env.DEMO_USER_TWO_PASSWORD],
  ['SESSION_SECRET', process.env.SESSION_SECRET],
].filter((item) => item[1])

async function* filesUnder(path) {
  let pathInfo
  try { pathInfo = await stat(path) } catch { return }
  if (pathInfo.isFile()) {
    yield path
    return
  }
  if (!pathInfo.isDirectory()) return

  const entries = await readdir(path, { withFileTypes: true })
  for (const entry of entries) {
    const child = join(path, entry.name)
    if (entry.isDirectory()) yield* filesUnder(child)
    else if (entry.isFile()) yield child
  }
}

for (const root of roots) {
  for await (const file of filesUnder(root)) {
    const contents = await readFile(file, 'utf8')
    for (const [name, secret] of secrets) {
      if (contents.includes(secret)) {
        console.error(`Authentication value ${name} appeared in ${file}.`)
        process.exitCode = 1
      }
    }
  }
}
NODE
  then
    exit_status=1
  fi
  compose down --volumes --remove-orphans
  docker compose --project-name "$failure_project" down --volumes --remove-orphans
  exit "$exit_status"
}

trap cleanup EXIT
docker build --target build-check -f database/Dockerfile . 2>&1 | tee artifacts/compose/database-build.log
compose build db-init backend frontend test-runner

if [[ "${1:-}" == "--with-unit" ]]; then
  compose run --rm --no-deps test-runner pnpm test:report
fi

compose up -d --wait --wait-timeout 120 frontend postgres-test
compose run --rm --no-deps db-init pnpm --filter @lab/database provision:users
compose run --rm --no-deps test-runner pnpm test:db

system_status=0
compose run --rm --no-deps -e TEST_REPORT_ROOT="../$report_dir/system" \
  -e TEST_ARTIFACTS_DIR="../$report_dir/system" \
  test-runner pnpm --filter @lab/testing exec playwright test \
    --grep-invert '@unavailable|exercises the public auth API with login, current user, refresh, and logout|signs in through the same-origin API and restores the session after reload' || system_status=$?
if [[ "$system_status" -eq 0 ]]; then
  compose run --rm --no-deps -e TEST_REPORT_ROOT="../$report_dir/auth-browser" \
    -e TEST_ARTIFACTS_DIR="../$report_dir/auth-browser" \
    test-runner pnpm --filter @lab/testing exec playwright test \
      --grep 'signs in through the same-origin API and restores the session after reload' \
      --grep-invert '@unavailable' || system_status=$?
fi
if [[ "$system_status" -eq 0 ]]; then
  compose restart backend
  compose run --rm --no-deps -e TEST_REPORT_ROOT="../$report_dir/auth-api" \
    -e TEST_ARTIFACTS_DIR="../$report_dir/auth-api" \
    test-runner pnpm --filter @lab/testing exec playwright test \
      --grep 'exercises the public auth API with login, current user, refresh, and logout' \
      --grep-invert '@unavailable' || system_status=$?
fi
if [[ "$system_status" -eq 0 ]]; then
  compose stop postgres
  compose run --rm --no-deps -e TEST_REPORT_ROOT="../$report_dir/outage" -e TEST_ARTIFACTS_DIR="../$report_dir/outage" \
    test-runner pnpm --filter @lab/testing test:unavailable || system_status=$?
fi
for suite in system auth-browser auth-api outage; do
  if [[ -d "$report_dir/$suite/allure-results" ]]; then
    compose run --rm --no-deps -e TEST_REPORT_ROOT="../$report_dir/$suite" test-runner pnpm report
  fi
done
echo "Compose browser reports: $report_dir"
if [[ "$system_status" -ne 0 ]]; then
  exit "$system_status"
fi

broken_init() {
  DB_INIT_DATABASE_URL=postgresql://lab_migrator:local-migrate@postgres:5432/missing_database \
    docker compose --project-name "$failure_project" "$@"
}

if broken_init up -d --no-build --wait --wait-timeout 60 frontend; then
  echo 'Expected database initialization to fail.' >&2
  exit 1
fi

init_id="$(broken_init ps --all --quiet db-init)"
test -n "$init_id"
test "$(docker inspect --format '{{.State.Status}}' "$init_id")" = exited
test "$(docker inspect --format '{{.State.ExitCode}}' "$init_id")" -ne 0
for service in backend frontend; do
  container_id="$(broken_init ps --all --quiet "$service")"
  if [[ -n "$container_id" && "$(docker inspect --format '{{.State.StartedAt}}' "$container_id")" != 0001-01-01T00:00:00Z ]]; then
    echo "The $service service started despite the failed initialization." >&2
    exit 1
  fi
done
echo 'Verified failed database initialization blocks application startup.'
