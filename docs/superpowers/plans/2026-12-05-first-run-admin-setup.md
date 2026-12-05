# First-Run Administrator Setup Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task. Keep each behavior test ahead of the production code that satisfies it. Check off steps as they are completed.

**Goal:** Replace all automatic and environment-backed first-admin provisioning with a first-visit `/setup` flow that creates exactly one administrator while leaving fresh databases empty until the user submits the form.

**Architecture:** The backend exposes a no-store setup status and a CSRF-protected, rate-limited first-admin transaction serialized with a PostgreSQL advisory lock. The frontend gates the authenticated application on that status and submits the first administrator through `/setup`. Fresh schema initialization and cloud deployment perform migrations only; explicit demo-user provisioning remains opt-in for local automation and disposable tests.

**Tech Stack:** TypeScript, Fastify, React, Vitest, React Testing Library, Playwright, PostgreSQL, Drizzle migrations, GitHub Actions, Railway, Docker Compose, pnpm, and existing architecture checks.

---

## File map

- `backend/src/setup/repository.ts` and `backend/src/setup/routes.ts` own first-admin existence checks, the locked insert, request validation, and the setup API contract.
- `backend/src/auth/routes.ts`, `backend/src/app.ts`, and `backend/src/server.ts` own CSRF/session integration, route registration, and PostgreSQL repository wiring.
- `backend/tests/setup.test.ts` and `backend/tests/setup.postgres.integration.test.ts` own route behavior and transaction concurrency against disposable PostgreSQL.
- `frontend/src/setup/setup-api.ts`, `frontend/src/setup/SetupGate.tsx`, `frontend/src/SetupPage.tsx`, `frontend/src/main.tsx`, and `frontend/src/styles.css` own first-run state, setup form behavior, and routing.
- `frontend/src/main.setup.test.tsx` exercises the actual app route tree with React Testing Library, proving setup appears before login routes.
- `testing/specs/setup-api.spec.ts`, `testing/specs/setup-browser.spec.ts`, `testing/fixtures/auth.ts`, and `testing/fixtures/credential-safe-reporter.ts` own public API, actual setup UI, authenticated system flows, and safe credential reporting.
- `database/tests/initialization.test.mjs` and `database/tests/authentication.test.mjs` verify empty fresh initialization, legacy-row preservation, and explicit opt-in demo-user provisioning.
- `scripts/auth-deployment-config.test.mjs`, `scripts/test-compose.sh`, and `compose.yaml` own startup/deployment fitness and disposable test credentials.
- `.github/workflows/ci.yml`, `.railway/railway.ts`, `database/package.json`, root `package.json`, `database/src/bootstrap-admin.ts`, and `database/tests/admin-bootstrap.test.mjs` remove the superseded credential-based admin path and cloud account provisioning.
- `architecture/inventory.mjs`, `architecture/requirements.json`, `ARCHITECTURE.md`, `README.md`, `docs/ci-cd.md`, and `docs/superpowers/specs/2026-12-05-crm-sign-in-and-record-ownership-design.md` keep architecture evidence and operator instructions aligned.

## Task 1: Write database initialization regressions first

**Files:**
- Modify: `database/tests/initialization.test.mjs`
- Modify: `database/tests/authentication.test.mjs`

- [x] **Step 1: Assert every clean and repeated initialization leaves `app_user` empty.**

After the first migration and after each repeated `migrate` plus `seed:reference` call in `initialization.test.mjs`, assert:

```js
assert.deepEqual((await target.query("SELECT id FROM app_user")).rows, []);
```

Keep the existing health marker idempotency and runtime permission assertions.

- [x] **Step 2: Assert opt-in demo provisioning remains separate from initialization.**

In `authentication.test.mjs`, assert `app_user` is empty immediately after `src/migrate.ts`; then invoke `src/provision-demo-users.ts` explicitly and keep its existing ID preservation, Argon2id, normalization, and log redaction assertions. This proves the command remains usable only when directly requested.

- [x] **Step 3: Add a legacy migration fixture.**

Create an isolated database, execute migrations `0000`–`0002` from `database/migrations/` with their `--> statement-breakpoint` markers stripped, insert a legacy user with a known UUID and password hash, then execute migration `0003_administrative_user_management.sql`. Assert the same ID, email, and password hash remain, `role = 'user'`, and both timestamps are populated. Do not edit released migrations.

- [x] **Step 4: Run the focused database tests and confirm migration behavior.**

Run: `pnpm test:db`

Expected: `pnpm test:db` passes. Fresh migrations and reference seeding already leave the user table empty, so these assertions are regression guards rather than a newly red behavior; the pre-0003 fixture confirms legacy rows survive the additive migration. Resolve harness errors before production changes.

## Task 2: Write deployment configuration fitness tests before config changes

**Files:**
- Modify: `scripts/auth-deployment-config.test.mjs`

- [x] **Step 1: Assert cloud deployment no longer configures demo users.**

Extend `scripts/auth-deployment-config.test.mjs` to parse `compose.yaml` with the installed `yaml` package and inspect service environments. Assert `db-init` and `backend` receive no `DEMO_USER_*`, `ADMIN_BOOTSTRAP_*`, or first-run form credentials; assert only `test-runner` may receive generated setup-test credentials.

- [x] **Step 2: Assert the Railway and GitHub paths never provision accounts.**

Read `.railway/railway.ts` and `.github/workflows/ci.yml`. Require the Railway migration service command to run only `node /app/database/src/migrate.ts`; reject any `provision-demo-users`, `DEMO_USER_*`, or `ADMIN_BOOTSTRAP_*` references in the deploy workflow. Keep session secret validation and sync for the backend.

- [x] **Step 3: Assert the database package has no first-admin CLI.**

Parse root and database package manifests. Require `database.scripts.init` to remain `pnpm migrate && pnpm seed:reference`, and assert neither manifest exposes `bootstrap:admin`.

- [x] **Step 4: Run the static fitness test and verify it fails for existing cloud wiring.**

Run: `pnpm test:deployment-config`

Expected: 18 assertions pass and seven intentionally new assertions fail on current Railway provisioning, workflow/Compose credential mappings, and bootstrap aliases; parsing, the session-secret guard, deployment order, and required-step fail-closed checks pass. This is the expected red result before Task 8 updates configuration.

## Task 3: Write setup API tests before adding routes

**Files:**
- Create: `backend/tests/setup.test.ts`
- Create: `backend/tests/setup.postgres.integration.test.ts`
- Modify: `backend/package.json`

- [x] **Step 1: Add route contract tests using `buildApp` and `TestSessionStore`.**

Assert `GET /api/setup/status` returns `{ required: true }` before setup and `{ required: false }` after any admin exists, including a deactivated admin. Assert `Cache-Control: no-store` on both setup routes. Assert POST rejects missing CSRF, cross-site metadata, invalid email/display name/password, and a second admin with generic 409; verify repeated attempts from one IP are rate-limited. Success returns only public user fields and establishes a session accepted by `/api/auth/me`.

Avoid matcher diffs that can print password/hash/session-cookie values: compare credential-bearing output through safe field/key projections and assert sensitive-value absence with boolean assertions.

- [x] **Step 2: Verify the route tests fail because setup routes do not exist yet.**

Run: `pnpm --filter @lab/backend exec vitest run tests/setup.test.ts`

Expected: route assertions receive 404 for `/api/setup/status` or `/api/setup/admin`; the suite itself loads and current auth tests remain unaffected.

- [x] **Step 3: Add a real-PostgreSQL concurrency test.**

Create a fresh disposable PostgreSQL database, apply the checked-in migrations with `lab_migrator`, insert one legacy `user` row, then spawn `backend/src/server.ts` with `DATABASE_URL` set to `lab_runtime` for that database and a random local port/session secret. Wait for `/api/health`. Use two Node `fetch` contexts with separate CSRF cookies/tokens to submit concurrent setup requests. Assert one 201, one 409, the winning session resolves as admin through `/api/auth/me`, exactly one admin row exists, and every legacy user column remains byte-for-byte unchanged. Then deactivate that admin directly in the disposable database and assert setup status stays closed and another POST returns 409. Strip `user` and `password` query parameters from derived role URLs so their credentials select the intended database roles. Terminate the child server and drop the uniquely named database in `finally`.

- [x] **Step 4: Run the PostgreSQL setup test and verify a behavioral failure.**

Run: `pnpm --filter @lab/backend test:integration`

Expected before route implementation: existing user-transaction tests pass; the setup race fails only because both first-admin requests return 404 instead of one 201 and one 409. The test is included in `pnpm test:db` and Compose, and cleanup leaves no test database behind.

## Task 4: Write independent system and browser setup tests before implementation

**Files:**
- Create: `testing/specs/setup-api.spec.ts`
- Create: `testing/specs/setup-browser.spec.ts`
- Create: `frontend/src/main.setup.test.tsx`
- Modify: `testing/fixtures/auth.ts`
- Modify: `testing/specs/auth-api.spec.ts`
- Modify: `testing/specs/auth.spec.ts`
- Modify: `testing/specs/admin-users-api.spec.ts`
- Modify: `testing/specs/admin-users.spec.ts`
- Modify: `testing/playwright.config.ts`
- Create: `testing/fixtures/credential-safe-reporter.ts`
- Create: `testing/specs/credential-safe-reporter.spec.ts`

- [x] **Step 1: Add API tests for first setup and the closed gate.**

Use a fresh, separate Compose project with an empty database. Create two API contexts, fetch a CSRF token for each, and race their first `POST /api/setup/admin` requests. Assert exactly one returns 201 and one 409, the winning session works with `/api/auth/me`, and the returned user has no hash/password. Disable Playwright trace, screenshot, and video for the spec. Tag credential-bearing setup, auth, and admin tests so the first reporter sanitizes their nested Playwright API step titles, parameters, and errors before other reporters serialize them. Keep safe status assertions and top-level errors available.

- [x] **Step 2: Add an actual-browser first-run flow.**

Against another fresh Compose project, navigate to `/setup`, fill labeled email/display-name/password fields, submit, and verify the app opens the signed-in administrator view and `/api/setup/status` becomes false. Also assert a fresh visitor is routed to login after setup. Disable traces, screenshots, and video for the credential-bearing spec.

- [x] **Step 3: Test first-run routing and form success with React Testing Library.**

In `main.setup.test.tsx`, mock `react-dom/client` to capture the root element produced by `main.tsx`, render it in jsdom, and mock fetch for setup-required status, CSRF, and successful first-admin creation. Assert the setup heading and all three labeled fields, submit the form, then assert the signed-in administrator view appears and the password field is cleared. Run this while the gate is absent; it must fail on the missing setup heading, not on module resolution.

- [x] **Step 4: Replace demo-account test fixtures with API-created disposable users.**

Change `testing/fixtures/auth.ts` to sign in as the test-runner-only first administrator and create unique regular test users through `/api/admin/users` using a fresh CSRF token. Update `auth-api.spec.ts`, `auth.spec.ts`, and admin system specs to consume `FIRST_ADMIN_EMAIL`/`FIRST_ADMIN_PASSWORD` and generated users, not `DEMO_USER_*` or bootstrap credentials.

- [x] **Step 5: Run focused setup tests against empty disposable stacks.**

Run `pnpm --filter @lab/frontend exec vitest run src/main.setup.test.tsx`, then API and browser specs through the test-runner on two uniquely named Compose projects started without invoking either account command. Expected: the UI unit test fails on the missing setup heading, the setup API returns 404, and the browser does not render a setup form. Confirm failures are feature assertions, with diagnostic capture disabled.

**Actual shift-left result:** the React test failed at the missing setup heading; the independent API race returned `[404, 404]`; the browser build failed at the missing setup heading. Each empty disposable project began with zero users and was removed after the expected failure. Playwright discovery found 11 tests across 8 files; frontend/testing typecheck and targeted lint passed. The credential-safe reporter's two regression tests passed, and a registered-reporter canary confirmed runtime-only synthetic credentials were absent from console, HTML, JUnit, Allure, and error-context outputs on intentional browser/API failures.

## Task 5: Register architecture evidence and run the design-stage checks

**Files:**
- Modify: `architecture/inventory.mjs`
- Modify: `architecture/requirements.json`
- Modify: `ARCHITECTURE.md`

- [x] **Step 1: Extend `ARCH-USER-001` before production changes.**

State that fresh initialization and deployment never provision accounts; a first-run UI creates the first admin exactly once; additive upgrade migration preserves legacy IDs, email addresses, password hashes, and known creation times while defaulting legacy accounts to `user`; demo-user provisioning is explicit opt-in only. Map the requirement to empty-init, legacy-migration, setup transaction/API/browser, account lifecycle, and deployment-config checks.

- [x] **Step 2: Register the executable evidence IDs.**

Replace `databaseAdminBootstrap` with a `databaseFirstRunSetup` check for the PostgreSQL setup transaction, and add `databaseLegacyAccountMigration`, `setupApi`, `setupBrowser`, `emptyDatabaseInitialization`, and `accountSetupDeploymentConfig`. Point `accountSetupDeploymentConfig` to `scripts/auth-deployment-config.test.mjs` in the existing `quick` job.

- [x] **Step 3: Run architecture checks before production code changes.**

Run: `pnpm test:architecture`

Expected: existing Alloy/topology checks pass at their recorded bounds and the updated registry resolves every referenced path. The models do not prove account transaction behavior; the PostgreSQL and HTTP checks own that evidence.

**Actual design-stage result (2026-12-05):** `pnpm test:architecture` passed 44/44 tests; its architecture verification subtest recorded 15 passing checks and Alloy scope `exactly 4 Workspace, exactly 6 Role, exactly 1 Graph` in [`summary.json`](../../../artifacts/architecture/verification-BrnNFd/summary.json). The run used the dirty `codex/issue-18-user-management` worktree based on `d2201896cac74982c613ade69a8fe041c80bfdc6`; the report's SHA is the base commit and does not identify the uncommitted diff. Alloy checks the unchanged topology, not account lifecycle. TLA+/TLC is omitted because the bounded account and setup properties are checked directly in disposable PostgreSQL and HTTP tests. Architecture and Compose checks must run again against the final implementation; no hosted deployment or log evidence has been collected.

## Task 6: Implement the serialized first-admin API

**Files:**
- Create: `backend/src/setup/repository.ts`
- Create: `backend/src/setup/routes.ts`
- Modify: `backend/src/auth/routes.ts`
- Modify: `backend/src/app.ts`
- Modify: `backend/src/server.ts`
- Modify: `backend/tests/setup.test.ts`
- Modify: `backend/tests/setup.postgres.integration.test.ts`

- [x] **Step 1: Add a setup repository interface and PostgreSQL transaction.**

Expose `hasAdministrator()` and `createFirstAdministrator({ email, displayName, passwordHash })`. In `createFirstAdministrator`, acquire a fixed `pg_advisory_xact_lock` on one checked-in key, query for any `role = 'admin'` row (including deactivated rows), and insert only if none exists. Return a conflict result without account writes when an admin exists. Use one checked-out client for lock, check, insert, and commit; roll back on every failure.

- [x] **Step 2: Add `/api/setup/status` and `/api/setup/admin`.**

Document both routes in OpenAPI. Add no-store headers, existing same-origin and CSRF checks, and a per-IP rate limit to POST. Normalize and validate email, display name (1–100 trimmed characters), and password (12–1024 characters); hash with existing Argon2id settings. Return a generic 409 after setup, create a session after success, and never return or log credentials/hashes.

- [x] **Step 3: Wire the repository through the existing pool and auth plugin.**

Pass `PostgresSetupRepository(pool)` from `server.ts`; register setup routes inside the auth plugin so session, CSRF, and rate-limit plugins are already installed. Do not add queries or account writes to server startup.

- [x] **Step 4: Run focused backend unit and PostgreSQL tests.**

Run: `pnpm --filter @lab/backend exec vitest run tests/setup.test.ts tests/setup.postgres.integration.test.ts`

Expected: setup status, CSRF/origin checks, validation, session creation, generic conflict, deactivated-admin gate, legacy-user preservation, and exactly-one-admin race pass.

**Actual result:** `tests/setup.test.ts` and `tests/setup.repository.test.ts` passed 17/17. `pnpm --filter @lab/backend test:integration` passed 3/3 PostgreSQL integration tests against a uniquely named disposable Compose PostgreSQL instance whose database default isolation was set to `REPEATABLE READ`; the setup transaction still produced exactly one administrator, preserved the legacy row, and allowed a retry after a legacy email collision. The temporary Compose project was removed. The full backend unit suite passed 38 tests and skipped 3 integration tests because `TEST_DATABASE_URL` was unset for that run. Backend typecheck, targeted ESLint, and `git diff --check` passed. Independent review approved with no remaining findings.

## Task 7: Implement the first-run frontend gate and form

**Files:**
- Create: `frontend/src/setup/setup-api.ts`
- Create: `frontend/src/setup/SetupGate.tsx`
- Create: `frontend/src/SetupPage.tsx`
- Modify: `frontend/src/main.tsx`
- Modify: `frontend/src/main.setup.test.tsx`
- Modify: `testing/specs/setup-browser.spec.ts`

- [x] **Step 1: Add a typed no-store setup-status and create-admin client.**

Keep requests same-origin. Fetch a fresh `/api/auth/csrf` token for POST and send it in `X-CSRF-Token`; classify a generic setup conflict separately and recheck setup status before routing to `/login`.

- [x] **Step 2: Add a setup gate before auth routes.**

While setup status loads, render a neutral loading state. If setup is required, show `/setup` for all protected app paths. Otherwise mount the existing authenticated routes; direct `/setup` redirects to `/login`. On setup success, switch the gate to completed state and navigate to `/admin/users` with the new session. A 409 goes to `/login` only if refreshed status says setup is closed; if no administrator exists yet (for example, a legacy user already has the submitted email), keep the form open and show a generic retry message.

- [x] **Step 3: Build an accessible first-admin form.**

Collect email, display name, and password; disable repeat submissions while pending; clear the mounted password field before either success navigation or a conflict redirect; show generic safe errors. If another request wins, direct the visitor to login without exposing whether their submitted email exists.

- [x] **Step 4: Run frontend and real-browser verification.**

Run: `pnpm --filter @lab/frontend test`.

Expected: setup-required routing, completed setup navigation, form behavior, and conflict handling pass. The real same-origin browser flow runs in Task 8's disposable Compose harness.

**Actual frontend result:** `pnpm --filter @lab/frontend test` passed 19/19 tests, including setup success, direct `/setup` redirect, open-setup conflict retry, password clearing before both navigation paths, and revisiting `/setup` after first-run completion. The new same-tab navigation regression failed first by remaining on `/setup`, then passed after the gate cleared its completion state on navigation. Frontend typecheck, production build, targeted ESLint, and `git diff --check` passed. Task 8's Compose browser test also verified the real same-origin first-run flow.

## Task 8: Remove account provisioning from startup and cloud deployment

**Files:**
- Modify: `compose.yaml`
- Modify: `scripts/test-compose.sh`
- Modify: `.github/workflows/ci.yml`
- Modify: `.railway/railway.ts`
- Modify: `database/package.json`
- Modify: root `package.json`
- Delete: `database/src/bootstrap-admin.ts`
- Delete: `database/tests/admin-bootstrap.test.mjs`
- Modify: `scripts/auth-deployment-config.test.mjs`
- Modify: `testing/fixtures/auth.ts`
- Modify: `testing/specs/auth-api.spec.ts`
- Modify: `testing/specs/auth.spec.ts`
- Modify: `testing/specs/admin-users-api.spec.ts`
- Modify: `testing/specs/admin-users.spec.ts`

- [x] **Step 1: Remove bootstrap CLI and its environment contract.**

Delete the first-admin command and its dedicated tests; remove `bootstrap:admin` and `db:bootstrap:admin` scripts. Keep `provision-demo-users.ts` and `provision:users` available only as an explicitly invoked local/test tool.

- [x] **Step 2: Remove account credentials from application and migration service environments.**

Delete all `DEMO_USER_*` and `ADMIN_BOOTSTRAP_*` mappings from `db-init` and `backend`. In `.railway/railway.ts`, set the migration service start command to exactly `node /app/database/src/migrate.ts`. In `.github/workflows/ci.yml`, stop requiring, exposing, or syncing demo-user emails/passwords. Continue validating/syncing only backend runtime settings such as `SESSION_SECRET` and `TRUST_PROXY`.

- [x] **Step 3: Make the Compose harness create admin accounts only through tests.**

Generate independent random `SETUP_API_ADMIN_*` and `FIRST_ADMIN_*` values in `scripts/test-compose.sh` and pass them only to `test-runner`. Run API setup tests in one disposable Compose project and tear it down; start a second fresh project, run the browser setup test first, then run the existing admin/auth suites with the browser-created admin. Remove all startup invocations of `provision:users` and `bootstrap:admin`; fixture-created regular accounts use the admin API. Ensure the cleanup trap removes both disposable projects after success or failure.

Start `postgres-test` before the optional `--with-unit` report command because backend `test:report` also discovers the PostgreSQL integration specs.

- [x] **Step 4: Keep generated values out of reports and diagnostics.**

Extend the Compose scan to redact and verify absence of the two setup-test credential sets and `SESSION_SECRET`. Keep auth/setup/admin traces, screenshots, and video disabled. Set `PLAYWRIGHT_NO_COPY_PROMPT=1` in the Compose test runner to suppress fallback page snapshots in failure reports. Do not pass setup credentials to `backend`, `frontend`, or `db-init`.

- [x] **Step 5: Run static deployment fitness and focused system tests.**

Run: `pnpm test:deployment-config`, then `pnpm test:compose`.

Expected: static assertions prove no cloud account provisioning; Compose starts with empty users, setup UI/API each create one admin only through their public route, remaining auth/admin checks pass, and test-generated credentials do not remain in reports/logs.

**Actual result:** `pnpm test:deployment-config` passed 28/28 assertions. The first full Compose run exposed login rate-limit interference between admin API and browser suites; a test-first harness regression now keeps those login-heavy suites in isolated backend rate-limit windows. The next run exposed an existing auth API test issuing GET to the POST-only logout route; the request now explicitly uses POST. The final `pnpm test:compose` passed the empty-database API race and browser setup, database migration and concurrency tests, reporter safety tests, admin API/UI, auth API/UI, health, database outage, and failed-initialization checks. Generated setup and session credentials passed the Compose artifact/log leak scan.

## Task 9: Update operator and historical design documentation

**Files:**
- Modify: `README.md`
- Modify: `docs/ci-cd.md`
- Modify: `docs/superpowers/specs/2026-12-05-crm-sign-in-and-record-ownership-design.md`

- [x] **Step 1: Document first-run setup and its public window.**

Explain that an empty environment opens `/setup`, the first admin is created without environment credentials, the endpoint closes after any admin row exists, operators should restrict public access during initial setup, and legacy users are preserved as ordinary users who can be promoted afterward. State that normal app startup/migration/cloud deployment do not create accounts.

- [x] **Step 2: Keep the opt-in demo-user command clearly separate.**

Document `pnpm db:provision:users` only as an explicit local automation/disposable test command; say it is not called by startup or cloud deployment and remove any instructions requiring `DEMO_USER_*` cloud variables.

- [x] **Step 3: Mark Issue #10 provisioning details as historical and superseded.**

Keep the #10 design intact as history and add a decision note linking this design, stating that cloud demo accounts are no longer provisioned and initial admin creation now happens in the first-run UI.

## Task 10: Verify the complete Issue #18 change and inspect the diff

- [x] **Step 1: Run architecture and focused workspace validation.**

Run: `pnpm test:architecture && pnpm test:deployment-config && pnpm test:db && pnpm --filter @lab/backend test && pnpm --filter @lab/frontend test && pnpm lint && pnpm typecheck && pnpm build`.

Expected: architecture traceability, migration/transaction, setup API, admin user, UI, lint, types, and build all pass.

- [x] **Step 2: Run the full real-routing Compose suite.**

Run: `pnpm test:compose`.

Expected: both clean first-run projects, first-admin race, auth, admin lifecycle, health, outage, and failed-initialization cases pass through the affected API/browser routes.

- [x] **Step 3: Review actual evidence and working-tree diff.**

Run: `git diff --check && git status --short && git diff --stat`.

Confirm migrations remain additive, startup has no account query/write, cloud configuration contains no user credentials or account provisioning command, first-run has one transactional winner, legacy rows survive, every app table retains timestamp coverage, no generated credentials remain in diagnostics, and unrelated changes are untouched. Do not commit, push, merge, or deploy without separate authorization.

**Actual final validation:** `pnpm test:architecture` passed 44/44; the source-bound architecture verifier passed 15 checks and Alloy retained scope `exactly 4 Workspace, exactly 6 Role, exactly 1 Graph`. `pnpm test:deployment-config` passed 28/28. `pnpm test:db` passed 5 database tests and 3 backend PostgreSQL integration tests against disposable Compose PostgreSQL. The backend unit suite passed 40 tests and skipped its 3 integration tests when run without `TEST_DATABASE_URL`; the separate integration run passed all 3. The frontend suite passed 19/19 both before and after the route-state regression fix. `pnpm lint`, `pnpm typecheck`, `pnpm build`, `pnpm test:compose`, `bash -n scripts/test-compose.sh`, `docker compose --profile test config --quiet`, and `git diff --check` passed. The architecture report records its tested checkout SHA; that report predates the subsequent rate-limit follow-up.

**Pull request #22 CI follow-up:** The initial revision `c8a5c27` passed Quick tests, Architecture verification, Compose integration, and the established `cloud-dev` deployment plus read-only smoke tests. CodeQL then failed with two high-severity “Missing rate limiting” alerts on `GET /api/setup/status` and `GET /api/admin/users`. New backend tests reproduced both findings first (the 61st request returned 200 instead of 429); after adding a 60-per-minute per-IP limit to setup status and administrator list/detail reads, the focused tests passed 20/20. The backend unit suite now passes 40 tests (3 integration tests are skipped without a database URL), the updated `pnpm test:compose` passes including 5 database and 3 PostgreSQL backend integration tests, and the updated architecture, deployment-config, lint, typecheck, and build checks all pass. The rate-limit follow-up is being pushed to the same PR; its GitHub checks are pending.
