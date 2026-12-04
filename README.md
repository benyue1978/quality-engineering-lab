# Quality Engineering Lab

A full-stack quality engineering reference project. The first iteration exercises React and Vite, Fastify, PostgreSQL, and the test and delivery pipeline through a single health page.

## Prerequisites

Install Node.js 24, pnpm 10.34.9, and Docker with the Compose plugin. Start Docker, then install the locked dependencies from the repository root.

```sh
pnpm install --frozen-lockfile
```

## Run the application

**Development mode** starts PostgreSQL in Docker, initializes the database, and runs Vite and Fastify locally.

```sh
pnpm dev
```

Open [the development health page](http://127.0.0.1:5173/health). The API and its OpenAPI document are served at `http://127.0.0.1:3000/api/health` and `http://127.0.0.1:3000/api/openapi.json`. Stop the development processes with Ctrl+C and stop PostgreSQL with `pnpm run down`.

**Full Compose mode** builds and starts PostgreSQL, the one-shot database initializer, Fastify, and the Nginx frontend.

```sh
pnpm run up
pnpm run down
```

While the stack runs, open [the Compose health page](http://127.0.0.1:8080/health). Compose waits for database initialization and API readiness before starting the frontend. The default persistent PostgreSQL volume survives `pnpm run down`.

| Variable | Default or purpose |
| --- | --- |
| `POSTGRES_PORT` | `54329`, local PostgreSQL host port |
| `BACKEND_PORT` | `3000`, local API port |
| `FRONTEND_PORT` | `8080`, Compose frontend port |
| `DATABASE_URL` | Explicit PostgreSQL URL for database commands and direct backend startup. `pnpm dev` defaults to the local Compose database. |
| `BASE_URL` | Live frontend URL for Playwright. Defaults to the Vite server. |
| `API_URL` | API origin for Playwright or the Vite proxy. Defaults to the local Fastify origin. |
| `TEST_DATABASE_URL` | Disposable PostgreSQL server for the database integration suite. |

The Compose database credentials are intended for local use. For deployment, each environment needs its own database and platform-managed credentials. Run schema changes through `pnpm db:migrate` with the intended database URL. `pnpm db:seed:reference` applies the local reference marker idempotently.

## Run tests

| Command | Checks |
| --- | --- |
| `pnpm test` | Fastify unit tests and React component tests |
| `pnpm test:report` | Quick tests with JUnit and Vitest coverage |
| `pnpm test:system` | API and browser tests against a running healthy stack, using `BASE_URL` and `API_URL` |
| `pnpm test:smoke` | Tagged read-only checks against a running stack |
| `pnpm test:docker` | Quick tests, database integration, HTTP API, browser, database outage, and failed initialization in isolated Compose projects |
| `pnpm run ci` | Quick tests with reports, lint, builds, type checks, and Compose integration |

For host-based Playwright, install Chromium once with `pnpm --filter @lab/testing exec playwright install chromium`. Start the application and run `pnpm test:system`. To test full Compose from the host, set `BASE_URL=http://127.0.0.1:8080`. The container runner image already includes Chromium.

To run the database suite independently, start the disposable PostgreSQL service. The suite creates and removes a uniquely named database.

```sh
docker compose --profile test up -d --wait postgres-test
TEST_DATABASE_URL=postgresql://lab:local-lab@127.0.0.1:54330/lab pnpm test:db
docker compose --profile test stop postgres-test
```

## Reports and GitHub Actions

- Quick tests produce JUnit and coverage under `artifacts/unit/`.
- Database tests write JUnit under `artifacts/database/`.
- Playwright writes HTML, JUnit, and failure diagnostics under `artifacts/playwright/`. Each Compose run writes its own report directory, including the outage suite and Allure report. For tests run from the host, `pnpm report` generates Allure from the local Playwright results.
- Compose logs and service states are captured in `artifacts/compose/`.

A branch push runs the quick tests. Pull requests to `main` and pushes to `main` run Compose integration, then deploy to `cloud-dev` or `demo` and run read-only smoke checks. The `Merge gate` requires all applicable stages to succeed. Actions summaries record the tested revision, deployment URLs, stage outcomes, and available artifacts for 14 days. Configure `Merge gate` as a required status check for `main`.

See [CI/CD Overview](docs/ci-cd.md) for the workflow stages, GitHub Environment configuration, deployment sequence, local reproduction commands, and recent rollout findings.

See [ARCHITECTURE.md](ARCHITECTURE.md) for workspace ownership, migration design, and the cloud topology.
