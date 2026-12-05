# Quality Engineering Lab Architecture

**Repository:** `quality-engineering-lab`

Quality Engineering Lab is a full-stack quality engineering lab that runs locally and uses containers as its default distribution format. A small, stateful Issue Tracker demonstrates test layers, quality gates, and continuous delivery. This document records architecture decisions. The [Iteration 1 Engineering Foundation](docs/superpowers/specs/2026-12-04-iteration-1-engineering-foundation-design.md) defines the health-only first iteration and its release workflow.

## 1. Goals and principles

- Use a realistic Issue Tracker to exercise frontend, API, database, and cross-layer tests.
- Demonstrate the feedback loop from component tests through API tests to browser regression. Each layer should assert behavior appropriate to its boundary.
- Reuse build artifacts, database migrations, and test commands across development, Compose, CI, and cloud deployment where practical.
- Support full local development and validation without cloud accounts.
- Use established reporting tools for execution results, diagnostics, and trends.
- Define workspaces around independent dependencies and scripts. Keep shared orchestration at the root and component configuration within its owning workspace.

## 2. Architecture decisions

| Area | Decision |
| --- | --- |
| Monorepo | pnpm workspaces |
| Workspaces | `frontend`, `backend`, `database`, and `testing` |
| Frontend | React, Vite, React Router, TypeScript, Vitest, and React Testing Library |
| Frontend delivery | Nginx serves static assets in Compose. Vercel hosts the cloud frontend. |
| Backend | Fastify, TypeScript, REST, OpenAPI, and Vitest |
| Backend delivery | Node.js container in Compose and Railway in the cloud |
| Database | Standard PostgreSQL, hosted on Railway's private network in the cloud |
| Schema and migrations | Drizzle ORM and Drizzle Kit, with checked-in, versioned SQL migrations |
| Environment orchestration | Root `compose.yaml` |
| Cross-process tests | Independent Playwright CLI and container runner |
| Reports | Playwright HTML, JUnit, Allure Report 3, and separate Vitest coverage |
| CI/CD | GitHub Actions coordinates quality gates and deploys to Railway and Vercel |
| Shared operations code | Add `devops/` as a regular directory when shared scripts need a home |

Vite fits a static frontend backed by a separate Fastify API and shares its configuration model with Vitest. Railway PostgreSQL keeps the database alongside the API on a private network. Standard PostgreSQL supplies the persistence this application needs.

## 3. Repository boundaries

The following layout describes ownership as the project grows.

```text
quality-engineering-lab/
├── frontend/          # React source and tests, Vite, Vitest, Nginx, Docker, Vercel
├── backend/           # Fastify source and tests, OpenAPI, Docker, Railway
├── database/          # Schema, migrations, seed, Drizzle configuration, db-init
├── testing/           # Playwright API and browser specs, fixtures, runner
├── .github/workflows/ # Repository-wide CI and deployment orchestration
├── compose.yaml
├── pnpm-workspace.yaml
├── pnpm-lock.yaml
├── package.json      # Shared commands
├── README.md
└── ARCHITECTURE.md
```

Each workspace owns its builds, tests, and deployment configuration. The pipeline coordinates those commands so developers can reproduce checks locally. Add Playwright fixtures, factories, page objects, and API clients as tests need them.

## 4. Application and request path

The Issue Tracker is a single application. Its frontend calls the documented Fastify REST API, which accesses PostgreSQL through Drizzle. The browser uses same-origin `/api` URLs. Vite forwards them to the local API in development, Nginx proxies them inside Compose, and Vercel rewrites them to Railway in the cloud.

The independent Playwright runner receives `BASE_URL` and `API_URL`. External runs connect through reachable application URLs and can run outside the application container network.

Authentication uses `@fastify/session` with PostgreSQL-backed server-side sessions. The browser receives an opaque `HttpOnly`, `SameSite=Lax` cookie, marked `Secure` over trusted HTTPS, with a 12-hour idle lifetime. Login and logout rotate or destroy the server-side session. State-changing auth requests require a session-bound CSRF token and reject cross-site Fetch Metadata; CSRF token issuance is rate-limited. Keep CORS disabled and route browser requests through same-origin `/api`. The app stores only password hashes using Argon2id. The runtime database identity can select, insert, and update application users but cannot delete them; backend routes require an active administrator for user management. Deactivation increments the account authentication version and deletes associated sessions in one transaction; requests reject older session versions even after reactivation. Administrator role/status changes use a transaction-scoped advisory lock and cannot remove the final active administrator. Fresh databases begin with an empty account table. The CSRF-protected, rate-limited `/setup` flow creates the first administrator once. Cloud-dev CI conditionally creates a random, disposable test administrator immediately after backend deployment; demo is initialized manually by an operator before public launch. Application startup and migrations never provision accounts. Keep database credentials, per-environment session secrets, and deployment credentials in environment variables or platform secrets, outside the repository and published reports.

## 5. Database, schema changes, and seeds

Drizzle maintains the typed schema and generates migrations. Apply the same ordered, versioned SQL migration files in development, CI, and cloud deployments. Keep schema changes in a dedicated migration command. Application startup uses the existing schema. Serialize migrations and use expand/contract changes when versions overlap during rollout. The runtime database account has the permissions it needs to serve requests. The migration identity owns schema changes. Every persisted application table has non-null `created_at` and `updated_at` timestamps maintained by PostgreSQL; creation time is immutable and update time refreshes on row changes. Add both columns and timestamp triggers to every new application table.

- **Reference data** consists of fixed baseline records. Reference seeds can run repeatedly with the same result.
- **Demo data** is prepared by an explicit, repeatable command for manual exploration.
- **Test data** uses fixtures or factories and unique identifiers, isolated tenants, or disposable databases. Each test run owns its cleanup.

Compose's one-shot `db-init` waits for PostgreSQL, executes migrations and the local reference seed, then exits. The API starts only when initialization succeeds; API startup performs no schema changes or account writes. Fresh databases keep `app_user` empty. Additive upgrades preserve existing user IDs, email addresses, password hashes, and known creation times; the new role defaults legacy users to `user`, and migration time supplies their initial `updated_at`. The explicit `pnpm db:provision:users` command remains available for local automation and disposable test setup, but it is never run by startup or cloud deployment. GitHub Actions deploys Railway's one-shot migration service, which applies schema migrations only; the backend deploy waits for that successful completion. A migration failure blocks the release. First-admin credentials are entered through `/setup`; the Compose test harness generates separate disposable credentials for its test runner, not application services.

## 6. Runtime environments

| Capability | Development | Compose and CI | Cloud |
| --- | --- | --- | --- |
| Frontend | Vite CLI | Nginx container | Vercel |
| Backend and sessions | Fastify local process with PostgreSQL sessions | Node.js container with a required session secret | Railway with a per-environment session secret |
| PostgreSQL | Local container | Container with a health check | Railway PostgreSQL on a private network |
| Migrations and account provisioning | pnpm migrations; optional explicit demo-user provisioning | One-shot `db-init` runs migrations and reference seed; test accounts are created through the API per disposable project | Dedicated Railway service runs migrations only; cloud-dev CI initializes a random test admin; an operator creates demo's first admin |
| API routing | Vite proxy | Nginx proxy | Vercel rewrite |
| Unit and component tests | Vitest | Vitest in CI or the runner container | Release prerequisite |
| API and browser tests | Playwright CLI | Independent runner container | External runner targeting deployed URLs |
| Reports | Local result files | GitHub Actions Artifacts | GitHub Actions Artifacts and optional sanitized history on GitHub Pages |

The full Compose dependency chain is PostgreSQL ready → `db-init` succeeds → backend ready → frontend available. PostgreSQL has a persistent volume for local use. The fifth service role, the test runner, starts on demand. Four workspaces own the five roles. Developers can also run the frontend and backend locally with PostgreSQL in a container.

## 7. Test strategy

| Layer | Tool and ownership | Assertions |
| --- | --- | --- |
| Unit and component | Vitest in frontend and backend, with React Testing Library for frontend components | Pure logic, components, hooks, and backend services |
| Database integration | Database workspace against real PostgreSQL | Migrations, data constraints, and database behavior |
| API | Playwright request client in the testing workspace | HTTP contract, validation, status codes, permissions, and business rules |
| Browser and E2E | Playwright in the testing workspace | Browser behavior and critical flows through the application |
| Smoke | Tagged Playwright tests | Availability and essential behavior after deployment |
| Regression | Playwright tags, projects, and filters | The selected regression suite |

A business scenario can appear at multiple layers with different assertions. For example, an issue assignment can exercise a rule in unit tests, permissions and validation in API tests, and the user workflow in E2E. Use tags or projects for built-in suite selection. Use Playwright for component scenarios that need real browser behavior.

Report Vitest code coverage by workspace. Track business scenario coverage and test execution results independently. Playwright and Allure report test results. Code coverage describes which code ran.

## 8. Test data and isolation

Centralize test data creation and cleanup in fixtures, factories, and API clients. Use identifiers that isolate runs, workers, and cases. Use disposable databases or dedicated test tenants for destructive scenarios. Run external regression suites against dedicated testing environments. Limit checks on production or public demos to safe operations. Preserve existing demo data and use least-privilege test accounts.

Keep credentials, headers, cookies, personal data, and unpublished content out of public reports. Store raw traces and other diagnostic artifacts in access-controlled, time-limited Actions Artifacts.

## 9. Continuous integration and delivery

GitHub Actions handles checkout, toolchain setup, caching, credentials, and artifact upload. Root and workspace commands handle the repeatable parts of validation. CI installs locked dependencies, checks types and lint, builds the application, validates the Compose lifecycle, runs the applicable test layers, and retains diagnostics even after failure.

The first iteration defines separate branch, PR, and `main` stages in the [engineering foundation specification](docs/superpowers/specs/2026-12-04-iteration-1-engineering-foundation-design.md#github-actions-and-quality-gates). GitHub Actions deploys the Vercel frontend and Railway backend after the applicable gates pass. Railway migrations run on the private network and block the backend release on failure. GitHub Actions can check the deployed application without direct database access. Add scheduled regression or GHCR publishing when the project needs them.

Architecture verification is a required CI job for pull requests to `main`, pushes to `main`, and manual CI runs. The existing Merge gate and applicable cloud deployments require it to succeed. The [architecture verification guide](docs/architecture/verification.md) defines the design-time workflow, model scope, fitness functions, and implementation evidence.

## 10. Reports and history

- **Playwright HTML** provides a detailed report for a single run.
- **JUnit XML** provides structured execution results for CI integrations and summaries.
- **Playwright trace, failure screenshots, and optional video** provide failure diagnostics.
- **Allure Report 3** provides execution reports and can support trends across runs.
- **Vitest coverage** provides separate per-workspace code coverage reports.
- **GitHub Actions Artifacts** keep execution results, logs, and diagnostics for a defined retention period.
- **GitHub Pages** can publish reviewed and sanitized static reports or Allure history.

Associate artifacts with the commit, environment, and suite. Show concise results in the Actions summary and upload available evidence from passing and failing runs. If report history is published, serialize updates and preserve existing history when appending the current run. Use these tools directly for reporting and retention.

## 11. Root command interface

The root scripts coordinate the workspace commands and provide these entry points.

```text
pnpm dev                 Start the development environment
pnpm dev                   Start PostgreSQL, migrations, API, and Vite
pnpm up                    Start the full Compose stack with an ephemeral session secret
pnpm down                  Stop Compose
pnpm build                 Build the workspaces
pnpm test                  Run fast workspace tests
pnpm test:architecture     Verify structural models and workspace conformance
pnpm test:system           Run Playwright API and browser checks
pnpm test:smoke            Run read-only smoke checks
pnpm test:compose          Run database, API, browser, outage, and init-failure checks
pnpm ci                    Reproduce CI validation locally
pnpm db:migrate            Apply versioned migrations
pnpm db:provision:users    Explicitly provision the two sign-in users
pnpm db:seed:reference     Apply idempotent reference data
```

Document each command's target environment and credentials where applicable.

## 12. Delivery milestones

The initial iteration established the full-stack foundation with a public health page, database initialization, local and container execution, layered tests, CI reports, and verified cloud deployments. Its [acceptance criteria](docs/superpowers/specs/2026-12-04-iteration-1-engineering-foundation-design.md#acceptance-criteria) govern that baseline. Issue #10 adds sign-in and server-side sessions; issue #18 tracks user account management. CRM records and their ownership contract remain future work.

Evaluate a shared `devops/` directory, report history publication, GHCR, regression schedules, browser matrices, coverage thresholds, backup and restore, and operational limits as the project grows. Platform configuration, image behavior, test tool compatibility, and end-to-end deployment still require implementation and runtime verification.
