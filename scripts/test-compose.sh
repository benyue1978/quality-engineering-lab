#!/usr/bin/env bash
set -euo pipefail

project="lab-test-$$"
setup_api_project="$project-setup-api"
failure_project="$project-init-failure"
export LAB_IMAGE_TAG="$project"
export POSTGRES_PORT=0 POSTGRES_TEST_PORT=0 BACKEND_PORT=0 FRONTEND_PORT=0
export SESSION_SECRET="$(node -e 'process.stdout.write(require("node:crypto").randomBytes(48).toString("base64url"))')"
export SETUP_API_ADMIN_EMAIL="setup-api-$project@example.test"
export SETUP_API_ADMIN_PASSWORD="$(node -e 'process.stdout.write(require("node:crypto").randomBytes(24).toString("base64url"))')"
export FIRST_ADMIN_EMAIL="first-admin-$project@example.test"
export FIRST_ADMIN_PASSWORD="$(node -e 'process.stdout.write(require("node:crypto").randomBytes(24).toString("base64url"))')"
mkdir -p artifacts/compose artifacts/playwright
report_dir="$(mktemp -d artifacts/playwright/compose-XXXXXXXX)"
pagination_log_fixture="$report_dir/pagination-log-fixture.json"

compose_for() {
  local project_name="$1"
  shift
  DB_INIT_DATABASE_URL=postgresql://lab_migrator:local-migrate@postgres:5432/lab \
    docker compose --project-name "$project_name" --profile test "$@"
}

compose() {
  compose_for "$project" "$@"
}

setup_api_compose() {
  compose_for "$setup_api_project" "$@"
}

restart_backend_and_wait() {
  compose restart backend
  compose up -d --no-deps --no-recreate --wait --wait-timeout 120 backend
}

assert_empty_users() {
  local project_name="$1"
  local count
  count="$(compose_for "$project_name" exec -T postgres psql -U lab -d lab -qAtc 'SELECT count(*) FROM app_user')"
  if [[ "$count" != 0 ]]; then
    echo "Expected an empty app_user table in $project_name, found $count rows." >&2
    return 1
  fi
}

cleanup() {
  exit_status=$?
  trap - EXIT
  compose ps -a > artifacts/compose/services.txt 2>&1 || true
  compose logs --no-color > artifacts/compose/services.log 2>&1 || true
  setup_api_compose ps -a > artifacts/compose/setup-api-services.txt 2>&1 || true
  setup_api_compose logs --no-color > artifacts/compose/setup-api-services.log 2>&1 || true
  docker compose --project-name "$failure_project" logs --no-color > artifacts/compose/failed-init.log 2>&1 || true
  if ! node --input-type=module - "$report_dir" artifacts/compose/services.log artifacts/compose/setup-api-services.log artifacts/compose/failed-init.log <<'NODE'
import { readdir, readFile, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

const roots = process.argv.slice(2)
const secrets = [
  ['SETUP_API_ADMIN_EMAIL', process.env.SETUP_API_ADMIN_EMAIL],
  ['SETUP_API_ADMIN_PASSWORD', process.env.SETUP_API_ADMIN_PASSWORD],
  ['FIRST_ADMIN_EMAIL', process.env.FIRST_ADMIN_EMAIL],
  ['FIRST_ADMIN_PASSWORD', process.env.FIRST_ADMIN_PASSWORD],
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
    let contents = await readFile(file, 'utf8')
    let redacted = false
    for (const [name, secret] of secrets) {
      if (contents.includes(secret)) {
        contents = contents.split(secret).join(`[redacted:${name}]`)
        redacted = true
      }
    }
    if (redacted) await writeFile(file, contents)
    for (const [name, secret] of secrets) {
      if (contents.includes(secret)) {
        console.error(`Authentication value ${name} remained in ${file}.`)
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
  setup_api_compose down --volumes --remove-orphans
  docker compose --project-name "$failure_project" down --volumes --remove-orphans
  rm -f "$pagination_log_fixture"
  exit "$exit_status"
}

trap cleanup EXIT
docker build --target build-check -f database/Dockerfile . 2>&1 | tee artifacts/compose/database-build.log
compose build db-init backend frontend test-runner

# Backend integration tests in --with-unit use TEST_DATABASE_URL, so start its disposable PostgreSQL first.
compose up -d --wait --wait-timeout 120 postgres-test
if [[ "${1:-}" == "--with-unit" ]]; then
  compose run --rm --no-deps test-runner sh -lc 'pnpm --filter @lab/database build && pnpm test:report'
fi

# The setup API race gets its own freshly initialized database and network.
setup_api_compose up -d --wait --wait-timeout 120 frontend
assert_empty_users "$setup_api_project"
setup_api_compose run --rm --no-deps -e TEST_REPORT_ROOT="../$report_dir/setup-api" \
  -e TEST_ARTIFACTS_DIR="../$report_dir/setup-api" \
  test-runner pnpm --filter @lab/testing exec playwright test specs/setup-api.spec.ts
setup_api_compose down --volumes --remove-orphans

# The browser setup starts in a second empty database, then seeds all auth/admin suites through public requests.
compose up -d --wait --wait-timeout 120 frontend
assert_empty_users "$project"
compose run --rm --no-deps -e TEST_REPORT_ROOT="../$report_dir/setup-browser" \
  -e TEST_ARTIFACTS_DIR="../$report_dir/setup-browser" \
  test-runner pnpm --filter @lab/testing exec playwright test specs/setup-browser.spec.ts
compose run --rm --no-deps test-runner pnpm test:db

# Capture real cursor values and exercise the public pagination routes through Nginx.
restart_backend_and_wait
compose run --rm --no-deps -e TEST_REPORT_ROOT="../$report_dir/pagination-log-safety" \
  -e TEST_ARTIFACTS_DIR="../$report_dir/pagination-log-safety" \
  -e PAGINATION_LOG_FIXTURE="../$pagination_log_fixture" \
  test-runner pnpm --filter @lab/testing exec playwright test specs/pagination-log-safety.spec.ts

system_status=0
compose run --rm --no-deps -e TEST_REPORT_ROOT="../$report_dir/system" \
  -e TEST_ARTIFACTS_DIR="../$report_dir/system" \
  test-runner pnpm --filter @lab/testing exec playwright test \
    --grep-invert '@unavailable|@crm-stateful|creates exactly one first administrator across concurrent public requests|creates the first administrator from the browser and closes setup|enforces admin authorization and user lifecycle through the public API|manages user accounts from the same-origin admin UI|exercises the public auth API with login, current user, refresh, and logout|signs in through the same-origin API and restores the session after reload' || system_status=$?
if [[ "$system_status" -eq 0 ]]; then
  # The admin API scenario signs in four times; start a fresh per-IP login window before it.
  restart_backend_and_wait
  compose run --rm --no-deps -e TEST_REPORT_ROOT="../$report_dir/admin-api" \
    -e TEST_ARTIFACTS_DIR="../$report_dir/admin-api" \
    test-runner pnpm --filter @lab/testing exec playwright test \
      --grep 'enforces admin authorization and user lifecycle through the public API' \
      --grep-invert '@unavailable' || system_status=$?
fi
if [[ "$system_status" -eq 0 ]]; then
  # The browser admin scenario signs in the administrator and a regular user.
  restart_backend_and_wait
  compose run --rm --no-deps -e TEST_REPORT_ROOT="../$report_dir/admin-browser" \
    -e TEST_ARTIFACTS_DIR="../$report_dir/admin-browser" \
    test-runner pnpm --filter @lab/testing exec playwright test \
      --grep 'manages user accounts from the same-origin admin UI' \
      --grep-invert '@unavailable' || system_status=$?
fi
if [[ "$system_status" -eq 0 ]]; then
  # Give each independent browser suite a fresh in-process per-IP login window.
  restart_backend_and_wait
  compose run --rm --no-deps -e TEST_REPORT_ROOT="../$report_dir/auth-browser" \
    -e TEST_ARTIFACTS_DIR="../$report_dir/auth-browser" \
    test-runner pnpm --filter @lab/testing exec playwright test \
      --grep 'signs in through the same-origin API and restores the session after reload' \
      --grep-invert '@unavailable' || system_status=$?
fi
if [[ "$system_status" -eq 0 ]]; then
  restart_backend_and_wait
  compose run --rm --no-deps -e TEST_REPORT_ROOT="../$report_dir/auth-api" \
    -e TEST_ARTIFACTS_DIR="../$report_dir/auth-api" \
    test-runner pnpm --filter @lab/testing exec playwright test \
      --grep 'exercises the public auth API with login, current user, refresh, and logout' \
      --grep-invert '@unavailable' || system_status=$?
fi
if [[ "$system_status" -eq 0 ]]; then
  # Keep the two-user CRM API check in a dedicated per-IP login window.
  crm_status=0
  crm_browser_status=0
  restart_backend_and_wait
  compose run --rm --no-deps -e TEST_REPORT_ROOT="../$report_dir/companies-api" \
    -e TEST_ARTIFACTS_DIR="../$report_dir/companies-api" \
    test-runner pnpm --filter @lab/testing exec playwright test specs/companies-api.spec.ts \
      --grep-invert '@unavailable' || crm_status=$?
  restart_backend_and_wait
  compose run --rm --no-deps -e TEST_REPORT_ROOT="../$report_dir/companies-browser" \
    -e TEST_ARTIFACTS_DIR="../$report_dir/companies-browser" \
    test-runner pnpm --filter @lab/testing exec playwright test specs/companies.spec.ts \
      --grep-invert '@unavailable' || crm_browser_status=$?
  if [[ "$crm_status" -ne 0 || "$crm_browser_status" -ne 0 ]]; then
    system_status=1
  fi
fi
if [[ "$system_status" -eq 0 ]]; then
  compose stop postgres
  compose run --rm --no-deps -e TEST_REPORT_ROOT="../$report_dir/outage" -e TEST_ARTIFACTS_DIR="../$report_dir/outage" \
    test-runner pnpm --filter @lab/testing test:unavailable || system_status=$?
fi
for suite in setup-api setup-browser pagination-log-safety system admin-api admin-browser auth-browser auth-api companies-api companies-browser outage; do
  if [[ -d "$report_dir/$suite/allure-results" ]]; then
    compose run --rm --no-deps -e TEST_REPORT_ROOT="../$report_dir/$suite" test-runner pnpm report
  fi
done
echo "Compose browser reports: $report_dir"
if [[ "$system_status" -ne 0 ]]; then
  exit "$system_status"
fi

# API upstream failures normally log the raw request line. Send legacy readable cursors and
# verify the query-free access log retains route/status diagnostics without exposing their contents.
if [[ ! -f "$pagination_log_fixture" ]]; then
  echo 'Pagination log safety test did not write its temporary fixture.' >&2
  exit 1
fi
frontend_address="$(compose port frontend 8080)"
frontend_port="${frontend_address##*:}"
company_legacy_cursor="$(node --input-type=module - "$pagination_log_fixture" <<'NODE'
import { readFile } from 'node:fs/promises'
const fixture = JSON.parse(await readFile(process.argv[2], 'utf8'))
process.stdout.write(fixture.legacyCompanyCursor)
NODE
)"
contact_legacy_cursor="$(node --input-type=module - "$pagination_log_fixture" <<'NODE'
import { readFile } from 'node:fs/promises'
const fixture = JSON.parse(await readFile(process.argv[2], 'utf8'))
process.stdout.write(fixture.legacyContactCursor)
NODE
)"
company_id="$(node --input-type=module - "$pagination_log_fixture" <<'NODE'
import { readFile } from 'node:fs/promises'
const fixture = JSON.parse(await readFile(process.argv[2], 'utf8'))
process.stdout.write(fixture.companyId)
NODE
)"
compose stop backend
company_proxy_status="$(curl --silent --show-error --output /dev/null --write-out '%{http_code}' \
  "http://127.0.0.1:$frontend_port/api/companies?limit=1&cursor=$company_legacy_cursor")"
contact_proxy_status="$(curl --silent --show-error --output /dev/null --write-out '%{http_code}' \
  "http://127.0.0.1:$frontend_port/api/companies/$company_id?limit=1&cursor=$contact_legacy_cursor")"
for proxy_status in "$company_proxy_status" "$contact_proxy_status"; do
  if [[ "$proxy_status" != 502 && "$proxy_status" != 504 ]]; then
    echo "Expected an upstream failure response (HTTP 502 or 504) after stopping the backend, received HTTP $proxy_status." >&2
    exit 1
  fi
done
compose logs --no-color frontend backend > artifacts/compose/pagination-log-safety.log 2>&1
node --input-type=module - "$pagination_log_fixture" artifacts/compose/pagination-log-safety.log <<'NODE'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

const fixture = JSON.parse(await readFile(process.argv[2], 'utf8'))
const logs = await readFile(process.argv[3], 'utf8')
for (const value of [
  fixture.companyName,
  fixture.contactName,
  fixture.contactId,
  fixture.companyCursor,
  fixture.contactCursor,
  fixture.legacyCompanyCursor,
  fixture.legacyContactCursor,
]) {
  assert(!logs.includes(value), `service logs exposed cursor boundary data: ${value}`)
}

const lines = logs.split('\n')
const redirectLine = lines.find((line) => line.includes(`"GET ${fixture.redirectPath} HTTP/1.1"`))
assert(redirectLine, 'the internal redirect access log preserves the original request path')
assert(!redirectLine.includes('?'), 'the internal redirect access log omits its query string')
assert(!redirectLine.includes('/index.html'), 'the internal redirect does not replace the original path in the access log')

const normalLine = lines.find((line) => line.includes('"GET /api/companies HTTP/1.1" 200'))
assert(normalLine, 'normal pagination requests retain path and success status')
const unmatchedLine = lines.find((line) => line.includes(`"GET ${fixture.unmatchedPath} HTTP/1.1" 404`))
assert(unmatchedLine, 'unmatched routes retain path and status')
for (const value of [fixture.companyName, fixture.companyId, fixture.contactName, fixture.contactId]) {
  assert(!unmatchedLine.includes(value), `the unmatched-route log exposed cursor boundary data: ${value}`)
}
const companyProxyLine = lines.find((line) => line.includes('"GET /api/companies HTTP/1.1"') && / 50[24] /u.test(line))
assert(companyProxyLine, 'company proxy failures retain their path and status in the access log')
assert(!companyProxyLine.includes('?'), 'company proxy access logs omit the query string')
const contactProxyLine = lines.find((line) => line.includes(`"GET /api/companies/${fixture.companyId} HTTP/1.1"`) && / 50[24] /u.test(line))
assert(contactProxyLine, 'contact proxy failures retain their path and status in the access log')
assert(!contactProxyLine.includes('?'), 'contact proxy access logs omit the query string')
assert(!logs.split('\n').some((line) => line.includes('request: "') && line.includes('/api/companies') && line.includes('?')), 'API proxy errors do not log the raw request query')

for (const [token, name, id] of [
  [fixture.companyCursor, fixture.companyName, fixture.companyId],
  [fixture.contactCursor, fixture.contactName, fixture.contactId],
]) {
  const decoded = Buffer.from(token, 'base64url').toString('utf8')
  assert(!decoded.includes(name), 'a captured cursor cannot be decoded to its boundary name')
  assert(!decoded.includes(id), 'a captured cursor cannot be decoded to its boundary ID')
}
NODE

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
