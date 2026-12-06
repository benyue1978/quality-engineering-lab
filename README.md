# Quality Engineering Lab

A full-stack quality engineering reference project for React and Vite, Fastify, PostgreSQL, and the test and delivery pipeline. The current application includes email/password sign-in, administrator user management, a company and contact workflow, and a public health page.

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

Open [the sign-in page](http://127.0.0.1:5173/) or the public [development health page](http://127.0.0.1:5173/health). The API and its OpenAPI document are served at `http://127.0.0.1:3000/api/health` and `http://127.0.0.1:3000/api/openapi.json`. Stop the development processes with Ctrl+C and stop PostgreSQL with `pnpm run down`.

**Full Compose mode** builds and starts PostgreSQL, the one-shot database initializer, Fastify, and the Nginx frontend.

```sh
pnpm run up
pnpm run down
```

While the stack runs, open `http://127.0.0.1:8080/`. A fresh database has no application accounts, so the first visit opens `/setup` to create the initial administrator. This flow needs no account-related environment variables. Restrict access to the application while completing first-run setup; after an administrator row exists, setup closes. Startup and migrations never create accounts. The default persistent PostgreSQL volume survives `pnpm run down`, and startup generates an in-memory session secret when `SESSION_SECRET` is not supplied.

Existing application users are preserved by the migration as ordinary users. After creating the first administrator, sign in and promote any legacy users who need administrative access. If the database already has an administrator, sign in normally and setup remains closed.

## Companies and contacts

Sign in to use the CRM at `/companies`. Create a company with a required name (1–200 characters), open it to see its contacts, and add a contact with a required name and optional email. The list and detail pages load at most 50 records per request and provide a “Load more” action when another page is available. Each company's owner and creator are assigned from the signed-in account. Contacts belong to one company, and their effective owner is that company's owner. CRM records are private to their owner. The examples and records used in tests are fictional.

The same-origin API exposes these routes:

| Route | Behavior |
| --- | --- |
| `GET /api/companies?limit=50&cursor=…` | List up to 50 of the signed-in user's companies and contact counts. `limit` defaults to 50 (maximum 50); pass `nextCursor` as `cursor` to continue. |
| `POST /api/companies` | Create a company from `{ "name": "Example Company" }`. The server assigns owner and creator. Send a UUID `Idempotency-Key`; retrying the same key and body replays the result. |
| `GET /api/companies/{companyId}?limit=50&cursor=…` | Read an owned company and up to 50 contacts. Use `nextCursor` to continue. |
| `POST /api/companies/{companyId}/contacts` | Add a contact from `{ "name": "Example Contact", "email": "contact@example.test" }`; email is optional. Send a UUID `Idempotency-Key` to replay an uncertain retry. |

Successful creates return `201`; reads return `200`. Invalid bodies, pagination parameters, or cursors return `400`; reusing an idempotency key with a different request body returns `409`; unauthenticated requests return `401`; and missing or other users' company IDs return `404`. A POST first obtains a session-bound token from `GET /api/auth/csrf` and sends it in `X-CSRF-Token`. The API rejects client-supplied ownership or creator fields. Company names remain non-unique; a deliberate new same-name company uses a new idempotency key.

For local automation or disposable tests, you can still explicitly provision two demo accounts. Export the four `DEMO_USER_*` values only for that command and use the migration identity. This command is not part of startup, migrations, or cloud deployment. For the Compose database, run:

```sh
docker compose run --rm \
  -e DEMO_USER_ONE_EMAIL -e DEMO_USER_ONE_PASSWORD \
  -e DEMO_USER_TWO_EMAIL -e DEMO_USER_TWO_PASSWORD \
  db-init pnpm --filter @lab/database provision:users
```

The provisioning command validates both users before connecting, normalizes email addresses, preserves user IDs on rerun, and never prints passwords. For direct host execution, set `DATABASE_URL` to the local `lab_migrator` URL and run `pnpm db:provision:users`.

| Variable | Default or purpose |
| --- | --- |
| `POSTGRES_PORT` | `54329`, local PostgreSQL host port |
| `BACKEND_PORT` | `3000`, local API port |
| `FRONTEND_PORT` | `8080`, Compose frontend port |
| `DATABASE_URL` | Explicit PostgreSQL URL for database commands and direct backend startup. `pnpm dev` defaults to the local Compose database. |
| `SESSION_SECRET` | Optional for `pnpm dev` and `pnpm run up`; a random secret is generated when absent. Backend startup requires at least 32 characters. |
| `DEMO_USER_ONE_EMAIL`, `DEMO_USER_TWO_EMAIL` | Optional values used only by the explicit local demo-user provisioning command. |
| `DEMO_USER_ONE_PASSWORD`, `DEMO_USER_TWO_PASSWORD` | Optional secrets used only by that command; each must be 12–1024 characters and the passwords must differ. |
| `BASE_URL` | Live frontend URL for Playwright. Defaults to the Vite server. |
| `API_URL` | API origin for Playwright or the Vite proxy. Defaults to the local Fastify origin. |
| `TEST_DATABASE_URL` | Administrative URL for the disposable PostgreSQL database used by database integration tests. |

The Compose database credentials are intended for local use. For deployment, each environment needs its own database and platform-managed credentials. Run schema changes through `pnpm db:migrate` with the intended database URL. `pnpm db:seed:reference` applies the local reference marker idempotently. `scripts/test-compose.sh` generates separate disposable session and setup-test credentials for each test run; it does not use the local demo accounts.

## Run tests

| Command | Checks |
| --- | --- |
| `pnpm test` | Fastify unit tests and React component tests |
| `pnpm test:report` | Quick tests with JUnit and Vitest coverage |
| `pnpm test:architecture` | Architecture models, source conformance, and fitness functions. Uses Java 21. |
| `pnpm test:system` | API and browser checks against a running healthy stack, using `BASE_URL` and `API_URL`; excludes CRM writes |
| `pnpm test:smoke` | Tagged read-only checks against a running stack |
| `pnpm test:compose` | Database, API, browser, CRM ownership, outage, and init-failure checks in isolated Compose projects |
| `pnpm test:docker` | Quick tests plus the isolated Compose checks |
| `pnpm run ci` | Architecture verification, quick tests with reports, lint, builds, type checks, and Compose integration |

For host-based Playwright, install Chromium once with `pnpm --filter @lab/testing exec playwright install chromium`. Start the application and run `pnpm test:system`. To test full Compose from the host, set `BASE_URL=http://127.0.0.1:8080`. The container runner image already includes Chromium.

See [testing/README.md](testing/README.md) for how Playwright test accounts are generated and isolated, and how the first-run and administrator E2E suites run.

CRM API and browser acceptance tests create records, so run them through `pnpm test:compose`, which provisions disposable users and isolated Compose projects. The general `pnpm test:system` and cloud smoke suites omit those write scenarios.

To run the database suite independently, start the disposable PostgreSQL service. The suite creates and removes a uniquely named database.

```sh
docker compose --profile test up -d --wait postgres-test
TEST_DATABASE_URL=postgresql://lab:local-lab@127.0.0.1:54330/lab pnpm test:db
docker compose --profile test stop postgres-test
```

## Architecture verification

Run `pnpm test:architecture` after installing locked workspace dependencies and Java 21. The command verifies the pinned Alloy JAR and writes JUnit results, model instances, and dependency evidence under `artifacts/architecture/`. The [architecture verification guide](docs/architecture/verification.md) includes the container command and the workflow for proposing or changing architecture requirements.

## Reports and GitHub Actions

- Quick tests produce JUnit and coverage under `artifacts/unit/`.
- Database tests write JUnit under `artifacts/database/`.
- Playwright writes HTML, JUnit, and failure diagnostics under `artifacts/playwright/`. Each Compose run writes its own report directory, including the outage suite and Allure report. For tests run from the host, `pnpm report` generates Allure from the local Playwright results.
- Compose logs and service states are captured in `artifacts/compose/`.

A branch push runs the quick tests. Pull requests to `main` and pushes to `main` require Architecture verification and Compose integration before deploying to `cloud-dev` or `demo` and running read-only smoke checks. Manual CI also requires Architecture verification. The `Merge gate` requires all applicable stages to succeed. Actions summaries record the tested revision, deployment URLs, stage outcomes, and available artifacts for 14 days. Configure `Merge gate` as a required status check for `main`.

See [CI/CD Overview](docs/ci-cd.md) for the workflow stages, GitHub Environment configuration, deployment sequence, local reproduction commands, and recent rollout findings.

See [ARCHITECTURE.md](ARCHITECTURE.md) for workspace ownership, migration design, and the cloud topology.

### PostgreSQL identities and rotation

Fresh Compose volumes provision the local PostgreSQL roles. For an existing local volume created before Issue #4, connect as the database administrator, create the two roles with the passwords in `database/provisioning/local.sql`, apply `database/provisioning/permissions.sql` to the application database, then follow the ownership transfer below before running `pnpm run up`. The volume can stay in place. Application sign-in users are separate and are created only by the explicit provisioning command above.

For each Railway environment, use an administrative psql session on the private network. Keep PostgreSQL TCP proxying disabled. Create the logins once and use psql's interactive password prompts with independently generated secrets.

```sql
CREATE ROLE lab_migrator LOGIN;
CREATE ROLE lab_runtime LOGIN;
\password lab_migrator
\password lab_runtime
\i database/provisioning/permissions.sql
```

On an existing installation, transfer the existing application objects as administrator before the first split-identity release. Run the following only for objects already present. Leave unrelated objects under their current owners.

```sql
ALTER TABLE public.health_check OWNER TO lab_migrator;
ALTER SCHEMA drizzle OWNER TO lab_migrator;
ALTER TABLE drizzle.__drizzle_migrations OWNER TO lab_migrator;
```

The Railway project has a private `database-migrations` service managed by `.railway/railway.ts`. Its start command applies the checked-in migrations, provisions the two application users, and exits before the backend is deployed. The `NEVER` restart policy prevents Railway from retrying a failed migration or provisioning run automatically. Set service-scoped `DATABASE_URL` secrets on the migration service and backend in each Railway environment, using the private hostname and each service's own login. Remove legacy administrative URLs and shared database secret references from both services. For rotation, change one login at a time with `\password`, replace that service's secret, redeploy it, and verify a fresh connection. Coordinate the change in a maintenance window because new connections using the old password fail immediately. Rotate the legacy credential after its other consumers have been updated. Keep passwords and URLs out of command arguments, shell tracing, and reports.

Connect as the runtime login using a private psql service profile and check effective access after migration. The first column should be true and the others false. Repeat the read-only HTTP smoke check against `/api/health` after runtime rotation.

```sql
SELECT has_table_privilege(current_user, 'public.health_check', 'SELECT') AS health_read,
       has_table_privilege(current_user, 'public.health_check', 'UPDATE') AS health_write,
       has_schema_privilege(current_user, 'public', 'CREATE') AS public_ddl,
       has_schema_privilege(current_user, 'drizzle', 'USAGE') AS metadata_access;
```

## Pull request review and security scanning

Repository administrators can reproduce the setup for this public repository with the free offerings.

- Install [CodeRabbit](https://github.com/apps/coderabbitai) for this repository. The checked-in `.coderabbit.yaml` enables an initial automatic review for pull requests targeting `main`, excludes drafts, and disables automatic incremental reviews on each push. Trigger follow-up reviews deliberately after triaging and batching validated fixes. Keep CodeRabbit advisory by leaving it out of required status checks.
- Install [Socket Security](https://github.com/apps/socket-security) for this repository. On a pull request that changes a supported dependency manifest or lockfile, inspect the Socket pull request alerts check. See [Socket's installation guide](https://docs.socket.dev/docs/socket-for-github-installation).
- Under repository **Settings → Code security**, enable CodeQL with default setup. GitHub manages the analysis workflow. Inspect the CodeQL results in the pull request checks and findings in the repository Security tab.
- Secret scanning and push protection are enabled on this repository. Administrators can verify both under **Settings → Code security**. GitHub provides these features for public repositories for free. Private repositories have different licensing requirements. See [GitHub Secret Protection availability](https://docs.github.com/en/get-started/learning-about-github/about-github-advanced-security).

To verify the active GitHub settings from a checkout with an authenticated GitHub CLI, run:

```sh
gh api 'repos/{owner}/{repo}/code-scanning/default-setup' --jq '{state, languages, schedule}'
gh api 'repos/{owner}/{repo}' --jq '.security_and_analysis | {secret_scanning, secret_scanning_push_protection}'
```
