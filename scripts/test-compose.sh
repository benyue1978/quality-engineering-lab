#!/usr/bin/env bash
set -euo pipefail

project="lab-test-$$"
failure_project="$project-init-failure"
export LAB_IMAGE_TAG="$project"
export POSTGRES_PORT=0 POSTGRES_TEST_PORT=0 BACKEND_PORT=0 FRONTEND_PORT=0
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
compose run --rm --no-deps test-runner pnpm test:db

system_status=0
compose run --rm --no-deps -e TEST_REPORT_ROOT="../$report_dir" \
  test-runner pnpm test:system || system_status=$?
if [[ "$system_status" -eq 0 ]]; then
  compose stop postgres
  compose run --rm --no-deps -e TEST_REPORT_ROOT="../$report_dir" -e TEST_ARTIFACTS_DIR="../$report_dir/outage" \
    test-runner pnpm --filter @lab/testing test:unavailable || system_status=$?
fi
if [[ -d "$report_dir/allure-results" ]]; then
  compose run --rm --no-deps -e TEST_REPORT_ROOT="../$report_dir" test-runner pnpm report
fi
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
