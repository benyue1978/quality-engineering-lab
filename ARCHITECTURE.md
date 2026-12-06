# Quality Engineering Lab Architecture

**Repository:** `quality-engineering-lab`

Quality Engineering Lab is a full-stack quality engineering lab that runs locally and uses containers as its default distribution format. A stateful CRM workflow demonstrates test layers, quality gates, and continuous delivery. This document records architecture decisions. The [Iteration 1 Engineering Foundation](docs/superpowers/specs/2026-12-04-iteration-1-engineering-foundation-design.md) defines the health-only first iteration and its release workflow; subsequent issues add authentication, user administration, companies, and contacts.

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
| Frontend | React, Vite, React Router, TypeScript, Tailwind CSS v4, Vitest, and React Testing Library |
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

Tailwind CSS v4 runs through `@tailwindcss/vite` in the frontend build. The project resets the framework's default color and radius namespaces and its box, inset, drop, and text shadow namespaces, then defines approved semantic tokens in `frontend/src/styles.css`, aligned with the root `DESIGN.md`. It imports Tailwind's theme and utility layers without Preflight so the integration does not reset the existing global element styles. Frontend conformance tests reject literal color, radius, or shadow values outside the theme and reject default or arbitrary utilities for those properties.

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

The CRM is a single application. Its frontend calls the documented Fastify REST API, which accesses PostgreSQL through Drizzle. The browser uses same-origin `/api` URLs. Vite forwards them to the local API in development, Nginx proxies them inside Compose, and Vercel rewrites them to Railway in the cloud. The authenticated CRM routes list and create companies, read one company with its contacts, and create contacts under that company. List and detail reads use indexed keyset pagination with a default and maximum page size of 50; callers can traverse all results through `nextCursor`. Cursor contents use AES-256-GCM authenticated encryption with a key derived from the session secret. Nginx access logs omit query values and retain upstream address, status, and response time. Nginx API error logs suppress upstream diagnostics because they can include the raw request query. If a cursor becomes invalid, the UI asks the user to refresh and restart from the first page. A rollback to a release that predates encrypted cursors also invalidates continuations created by this release; restarting at the first page is required, and a health check alone does not verify cursor compatibility. For a Compose rollback, keep the query-safe Nginx proxy configuration in service while reverting the backend. If that proxy configuration must also be reverted, keep API traffic offline until equivalent query-free access logging and suppressed API error logging are restored and verified. Historical logs written before this protection may still contain plaintext legacy cursor values. The public health route remains available independently of sign-in.

The independent Playwright runner receives `BASE_URL` and `API_URL`. External runs connect through reachable application URLs and can run outside the application container network.

Authentication uses `@fastify/session` with PostgreSQL-backed server-side sessions. The browser receives an opaque `HttpOnly`, `SameSite=Lax` cookie, marked `Secure` over trusted HTTPS, with a 12-hour idle lifetime. Login and logout rotate or destroy the server-side session. State-changing auth requests require a session-bound CSRF token and reject cross-site Fetch Metadata; CSRF token issuance is rate-limited. Keep CORS disabled and route browser requests through same-origin `/api`. The app stores only password hashes using Argon2id. The runtime database identity can select, insert, and update application users but cannot delete them; backend routes require an active administrator for user management. Deactivation increments the account authentication version and deletes associated sessions in one transaction; requests reject older session versions even after reactivation. Administrator role/status changes use a transaction-scoped advisory lock and cannot remove the final active administrator. Fresh databases begin with an empty account table. The CSRF-protected, rate-limited `/setup` flow creates the first administrator once; operators use it after deploying a new cloud environment. CI and application startup/migrations never provision accounts. Keep database credentials, per-environment session secrets, and deployment credentials in environment variables or platform secrets, outside the repository and published reports.

## 5. Database, schema changes, and seeds

Drizzle maintains the typed schema and generates migrations. Apply the same ordered, versioned SQL migration files in development, CI, and cloud deployments. Keep schema changes in a dedicated migration command. Application startup uses the existing schema. Serialize migrations and use expand/contract changes when versions overlap during rollout. The runtime database account has the permissions it needs to serve requests. The migration identity owns schema changes. Every persisted application table has non-null `created_at` and `updated_at` timestamps maintained by PostgreSQL; creation time is immutable and update time refreshes on row changes. Add both columns and timestamp triggers to every new application table. CRM data uses `company` and `contact` tables with database-enforced foreign keys, non-empty names, owner/company indexes, and runtime `SELECT, INSERT` permissions. A company records its owner and creator from the authenticated user. A contact records its company and creator; its effective owner is resolved through the parent company. Backend reads and writes are scoped to the session user, and contact insertion checks parent ownership in the insert statement. Company and contact creation require an idempotency key stored under a per-owner or per-creator unique index, so retrying an uncertain request can return the original record while a new key permits an intentional duplicate name. Company contact counts are maintained by a restricted database trigger; list pages read the count without aggregating all contacts.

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
| Migrations and account provisioning | pnpm migrations; optional explicit demo-user provisioning | One-shot `db-init` runs migrations and reference seed; test accounts are created through the API per disposable project | Dedicated Railway service runs migrations only; an operator creates the first admin through `/setup` |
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

A business scenario can appear at multiple layers with different assertions. The CRM workflow checks constraints in PostgreSQL integration tests, contract and two-user ownership through public API tests, and create/reload behavior in the browser. CRM write scenarios run only in isolated Compose projects; cloud smoke remains read-only. Use tags or projects for built-in suite selection. Use Playwright for component scenarios that need real browser behavior.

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

The initial iteration established the full-stack foundation with a public health page, database initialization, local and container execution, layered tests, CI reports, and verified cloud deployments. Its [acceptance criteria](docs/superpowers/specs/2026-12-04-iteration-1-engineering-foundation-design.md#acceptance-criteria) govern that baseline. Issue #10 adds sign-in and server-side sessions, issue #18 adds user account management, and issue #6 adds the first CRM records and their session-derived ownership contract.

Evaluate a shared `devops/` directory, report history publication, GHCR, regression schedules, browser matrices, coverage thresholds, backup and restore, and operational limits as the project grows. Platform configuration, image behavior, test tool compatibility, and end-to-end deployment still require implementation and runtime verification.
