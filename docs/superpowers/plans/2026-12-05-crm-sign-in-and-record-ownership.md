# CRM Sign-in and Record Ownership Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Deliver pre-provisioned email/password authentication with PostgreSQL-backed sessions, a minimal sign-in flow, and a stable user identity contract for the CRM issues that follow.

**Architecture:** Keep the existing four-workspace graph and same-origin browser → Vercel/Nginx/Vite ingress → Fastify API → PostgreSQL path. Add user and session data in the database workspace, authentication and a PostgreSQL session-store adapter in the backend, and login state in the frontend. The Railway one-shot migration service provisions the two environment users after applying migrations; API startup performs no schema or account writes.

**Tech Stack:** Fastify 5, `@fastify/session`, `@fastify/cookie`, `@fastify/csrf-protection`, `@fastify/rate-limit`, `argon2` with Argon2id, Drizzle, PostgreSQL, React, Vitest, Playwright.

---

## Architecture verification disposition

- **Before implementation:** Run `pnpm test:architecture` on the approved design revision. The suite runs the Alloy model, observed workspace graphs, fitness functions, and traceability checks. Record the tested SHA and output.
- **Requirements affected:** `ARCH-ROUTE-001` is affected because authenticated requests add behavior on the existing public HTTP path. Add Compose API and browser evidence for login, `/me`, refresh, and logout. Keep its runtime disposition `partial`: cloud smoke remains read-only and will not create a session. `ARCH-DEP-001` and `ARCH-DEP-002` remain unchanged because no workspace edge or dependency cycle is added. `ARCH-BUILD-001` keeps its existing isolated database and Compose build evidence.
- **Model decision:** The current Alloy runtime model already permits Browser → Ingress → API → PostgreSQL and forbids Browser → PostgreSQL. No new topology edge is introduced, so leave `architecture/topology.als` and its bounds unchanged. If implementation adds a service or a direct browser/database path, stop and update the model, add a positive witness and a negative counterexample, then rerun formal checks before continuing.
- **Behavioral formal decision:** Do not add TLA+/TLC for this issue. The session lifecycle uses one API service and one PostgreSQL store without a new cross-service protocol or liveness requirement. Verify rotation, expiry, logout, and concurrent store updates with deterministic backend and disposable-database tests; revisit formal state modeling if the lifecycle gains distributed revocation or multi-step provisioning.
- **Other layers:** OpenAPI, disposable PostgreSQL, API, and browser checks apply. The existing CI `Architecture verification` job remains required. No cloud authentication smoke is added because it would mutate session state and the architecture keeps cloud smoke read-only.
- **Runtime qualities:** Security is covered by Argon2id, session rotation, CSRF, same-origin routing, and throttling. Reliability is covered by fail-closed session-store errors, expiry, and migration-before-backend deployment. The per-IP login limit bounds password-hash work; no separate throughput target is introduced for the demo application. Observability must retain generic auth outcomes without credentials, cookies, request bodies, or storage-state data.
- **Before merge:** Run `pnpm test:architecture` again, then the relevant database, backend, frontend, and Compose checks. Confirm the PR's required architecture job and Compose job pass on the same revision; retain their linked artifacts.

## File map

| Area | Files | Responsibility |
| --- | --- | --- |
| Architecture evidence | `architecture/requirements.json`, `architecture/inventory.mjs` | Map `ARCH-ROUTE-001` to executable auth API and browser evidence without changing workspace or Alloy topology. |
| User data and provisioning | `database/src/schema.ts`, `database/migrations/`, `database/src/provision-demo-users.ts`, `database/tests/authentication.test.mjs`, `database/package.json`, `database/Dockerfile`, root `package.json`, `pnpm-lock.yaml` | Store users and session rows, migrate least-privilege grants, and explicitly provision two users. |
| API and sessions | `backend/src/app.ts`, `backend/src/server.ts`, `backend/src/auth/`, `backend/src/session/`, `backend/tests/auth.test.ts`, `backend/package.json` | Validate credentials, create/destroy sessions, enforce CSRF and rate limits, and expose the OpenAPI contract. |
| Frontend | `frontend/src/main.tsx`, `frontend/src/auth/`, `frontend/src/LoginPage.tsx`, `frontend/src/LoginPage.test.tsx` | Sign in, restore the current user after reload, and sign out while leaving `/health` public. |
| Independent system tests | `testing/specs/auth-api.spec.ts`, `testing/specs/auth.spec.ts`, `testing/fixtures/`, `testing/playwright.config.ts` | Exercise the public API and browser path, and create isolated user storage states outside reports. |
| Runtime and delivery | `compose.yaml`, `scripts/dev.sh`, `scripts/up.sh`, `scripts/test-compose.sh`, `.railway/railway.ts`, `.github/workflows/ci.yml`, root `package.json` | Supply runtime secrets, test-only generated credentials, and per-environment cloud account secrets while preserving migration → backend → frontend deployment order. |
| Documentation | `README.md`, `ARCHITECTURE.md`, `docs/ci-cd.md` | Explain local account provisioning, auth/session decisions, and cloud environment configuration. |

## Task 1: Verify the architecture baseline

**Files:** None before the baseline run.

- [x] **Step 1: Run the full architecture suite before production changes.**

Run:

```sh
pnpm test:architecture
```

Expected: exit 0; the report includes the current Alloy commands, observed graph checks, dependency fitness checks, and traceability checks for the checkout SHA. If the model/tool preflight fails, resolve that before implementation; do not treat a missing report as a passing baseline.

- [ ] **Step 2: Record the affected layers and model scope in the PR notes.**

Record `ARCH-ROUTE-001` as affected, `ARCH-DEP-001/002` as unchanged, the four-workspace bounds and six-role runtime bounds, the same-origin authenticated route, and the read-only cloud-smoke limitation. Keep this rationale aligned with the design spec and evidence registry changes in Task 2.

## Task 2: Add auth route conformance checks before production code

**Files:**
- Create: `testing/specs/auth-api.spec.ts`, `testing/specs/auth.spec.ts`
- Modify: `architecture/inventory.mjs`, `architecture/requirements.json`

- [x] **Step 1: Write the public auth API checks first.** Name the test `exercises the public auth API with login, current user, refresh, and logout`. Assert anonymous `/me` returns 401; cover valid login, generic invalid credentials, `/me`, session persistence, logout, CSRF rejection, and throttling. Use credentials only from `DEMO_USER_ONE_*` and `DEMO_USER_TWO_*` environment variables. Cover expiry through the backend session-store and protected-route tests rather than adding a test-only public endpoint.

```ts
test('exercises the public auth API with login, current user, refresh, and logout', async ({ request }) => {
  const anonymous = await request.get('/api/auth/me')
  expect(anonymous.status()).toBe(401)
})
```

- [x] **Step 2: Write the browser check first.** Name the test `signs in through the same-origin API and restores the session after reload`. Use the login screen and same-origin `/api` route, verify the authenticated user's email after login and reload, then sign out. Disable trace, screenshot, and video capture for this auth test.

- [x] **Step 3: Register both route checks under `ARCH-ROUTE-001`.** Add `composeAuthApi` with entry point `exercises the public auth API with login, current user, refresh, and logout` and `composeBrowserAuth` with entry point `signs in through the same-origin API and restores the session after reload` in `architecture/inventory.mjs`; add both IDs to `ARCH-ROUTE-001.externalEvidence`. Leave its runtime disposition `partial` because cloud login will not be added to read-only smoke. Do not change `architecture/topology.als` or add a new requirement ID.

- [x] **Step 4: Validate the architecture evidence before implementation.**

Run:

```sh
pnpm test:architecture
```

Expected: the architecture suite passes and maps both IDs to executable test declarations. The new API/browser tests remain unimplemented and must fail when later run against the current auth-free application.

## Task 3: Add user and session persistence with tests first

**Files:**
- Create: `database/tests/authentication.test.mjs`
- Create: `database/migrations/0002_authentication.sql` and its Drizzle metadata
- Modify: `database/src/schema.ts`
- Create: `database/src/provision-demo-users.ts`
- Modify: `database/package.json`, `database/Dockerfile`

- [x] **Step 1: Add failing database integration coverage.** Create a disposable database and assert that clean initialization creates the user and session tables, runtime permissions are narrow, two provisioned users have distinct stable IDs and Argon2id hashes, rerunning provisioning preserves IDs while rotating hashes, and the session expiry index/columns are present. Backend tests cover actual expired-session reads.

Run:

```sh
TEST_DATABASE_URL=postgresql://lab:local-lab@127.0.0.1:54330/lab pnpm test:db
```

Expected before implementation: the new authentication assertions fail because the tables and provisioning command do not exist. Keep the test database disposable.

- [x] **Step 2: Add the versioned schema and grants.** Add a UUID-keyed application-user table with a unique normalized email and password hash. Add a session table with a hashed opaque session ID, JSON session data, the string generation token required by `@fastify/session` compare-and-set, and indexed expiry timestamp. Grant the runtime role user `SELECT` and session-table operations only; keep user provisioning under the migration identity. Generate and review the Drizzle migration rather than editing a previously released migration.

- [x] **Step 3: Add explicit, idempotent two-user provisioning.** Implement `database/src/provision-demo-users.ts` using the Argon2id mode from `argon2`. Read `DEMO_USER_ONE_EMAIL`, `DEMO_USER_ONE_PASSWORD`, `DEMO_USER_TWO_EMAIL`, and `DEMO_USER_TWO_PASSWORD`; validate all values before database access; normalize emails; upsert hashes without changing existing user IDs; and never print credentials. Add a `db:provision:users` root command and include the runtime dependency in the database image.

- [x] **Step 4: Run database checks.**

Run:

```sh
pnpm test:db
pnpm --filter @lab/database typecheck
pnpm --filter @lab/database build
```

Expected: clean/repeated migration and provisioning assertions pass, runtime permissions deny user writes and unrelated DDL, and the database workspace checks pass.

## Task 4: Implement the backend session store and auth API test-first

**Files:**
- Create: `backend/tests/auth.test.ts`
- Create: `backend/tests/session-store.test.ts`
- Create: `backend/src/session/postgres-session-store.ts`
- Create: `backend/src/auth/passwords.ts`, `backend/src/auth/repository.ts`, `backend/src/auth/routes.ts`
- Modify: `backend/src/app.ts`, `backend/src/server.ts`, `backend/package.json`

- [x] **Step 1: Write failing Fastify and store tests.** In `auth.test.ts`, cover valid login, identical generic 401 bodies for unknown email and wrong password, session ID regeneration, `/api/auth/me` returning 401 without a valid or expired session, logout invalidation, CSRF rejection, cross-site Fetch Metadata rejection, route throttling, and closed failure when the session store throws. In `session-store.test.ts`, cover set/get, atomic compare-and-set, destroy, expiry with a controlled clock, and propagated PostgreSQL errors. Assert auth responses have `Cache-Control: no-store` and OpenAPI includes all auth routes.

- [x] **Step 2: Add and test the PostgreSQL session-store adapter.** Implement the current `@fastify/session` store contract (`set`, `get`, `compareAndSet`, `destroy`) using the existing `pg.Pool`. Hash the session ID before persistence, reject expired rows, use the generation column for atomic compare-and-set, and periodically delete expired rows in bounded batches. A database error must propagate; production must never fall back to the plugin's in-memory store.

- [x] **Step 3: Implement credential verification and routes.** Use Argon2id for stored hashes and a process-generated dummy hash for unknown-email verification. Regenerate the session before setting the authenticated user ID. Register `@fastify/cookie`, `@fastify/session`, `@fastify/csrf-protection`, and route-scoped `@fastify/rate-limit`; configure HttpOnly, SameSite=Lax, Secure over HTTPS, a 12-hour idle TTL, and the trusted proxy setting. Keep CORS disabled. `GET /api/auth/csrf` issues the pre-session token; login and logout require it; `GET /api/auth/me` resolves the session user from PostgreSQL. Keep `/api/health` public.

- [x] **Step 4: Run backend tests and type checks.**

Run:

```sh
pnpm --filter @lab/backend test -- auth.test.ts
pnpm --filter @lab/backend typecheck
pnpm --filter @lab/backend build
```

Expected: all auth and existing health tests pass, unauthorized and CSRF-negative cases return their documented statuses, and the OpenAPI schemas match the contract.

## Task 5: Add the sign-in and sign-out UI

**Files:**
- Create: `frontend/src/auth/AuthProvider.tsx`, `frontend/src/auth/auth-api.ts`
- Create: `frontend/src/LoginPage.tsx`, `frontend/src/LoginPage.test.tsx`
- Modify: `frontend/src/main.tsx`, `frontend/src/styles.css`

- [x] **Step 1: Write component tests for the login state machine.** Cover signed-out form, pending request, generic credential error, signed-in current-user view, page-level auth restoration, and sign-out. Mock only the HTTP boundary; test real API behavior separately in Playwright.

- [x] **Step 2: Implement the API helper.** Fetch `/api/auth/csrf` before login/logout and send `X-CSRF-Token` on the state-changing request. Use same-origin fetch and do not store the session cookie or password in JavaScript storage.

- [x] **Step 3: Implement the UI and routing.** Make the application landing route show login when signed out and a minimal signed-in view with the user's email and a sign-out button when authenticated. Keep `/health` directly reachable and public. Do not add a CRM dashboard or user-management UI.

- [x] **Step 4: Run frontend checks.**

Run:

```sh
pnpm --filter @lab/frontend test -- LoginPage.test.tsx
pnpm --filter @lab/frontend typecheck
pnpm --filter @lab/frontend build
```

Expected: the login and sign-out states pass, `/health` behavior remains unchanged, and the frontend build/type checks pass.

## Task 6: Prepare reusable user states and Compose credentials

**Files:**
- Modify: `testing/specs/auth-api.spec.ts`, `testing/specs/auth.spec.ts`
- Create: `testing/fixtures/auth.ts`
- Modify: `testing/playwright.config.ts`, `compose.yaml`, `scripts/test-compose.sh`

- [x] **Step 1: Complete API assertions using only public routes.** Exercise successful/failed login, `/me`, persistence after a fresh request context/page reload, logout, missing-session protection, CSRF rejection, and rate limiting. Use the frontend `BASE_URL` so cookies follow the same-origin `/api` rewrite.

- [x] **Step 2: Complete the real browser sign-in test.** Sign in through the actual form, verify the current user, reload, then sign out. Disable traces, screenshots, and video for auth tests. Never include credential values in test titles, assertions, or logs.

- [x] **Step 3: Add reusable isolated user states.** Authenticate each fictional user through the real login API and save Playwright states only in a per-run OS temporary directory with restrictive permissions. Remove the directory in teardown. Do not place storage-state files under `artifacts/`, `test-results/`, or the repository.

- [x] **Step 4: Generate disposable test credentials for Compose.** Have `scripts/test-compose.sh` generate two unique user emails/passwords and a session secret in memory for each isolated Compose project. Pass values only through the relevant container environment. Provision users during that test project's one-shot initialization; do not add fixed passwords to Compose, fixtures, or source control.

Run:

```sh
pnpm --filter @lab/testing typecheck
pnpm test:compose
```

Expected: independent API and browser tests pass through the real same-origin route; auth/session artifacts and password values are absent from reports and retained Compose logs.

## Task 7: Wire cloud provisioning and document runtime setup

**Files:**
- Modify: `.railway/railway.ts`, `.github/workflows/ci.yml`, `docs/ci-cd.md`
- Modify: `scripts/dev.sh`, `compose.yaml`, `README.md`, `ARCHITECTURE.md`, root `package.json`

- [x] **Step 1: Configure cloud session and demo-user secrets.** Require `SESSION_SECRET` and both demo-user passwords as secrets in each GitHub Environment; keep the two fictional emails as environment variables. Validate presence without printing values. Use standard input to sync each secret to its Railway service before deployment:

```sh
printf '%s' "$DEMO_USER_ONE_PASSWORD" | railway variable set DEMO_USER_ONE_PASSWORD --stdin --service "$RAILWAY_MIGRATION_SERVICE_ID" --environment "$RAILWAY_ENVIRONMENT_ID" --skip-deploys
printf '%s' "$DEMO_USER_TWO_PASSWORD" | railway variable set DEMO_USER_TWO_PASSWORD --stdin --service "$RAILWAY_MIGRATION_SERVICE_ID" --environment "$RAILWAY_ENVIRONMENT_ID" --skip-deploys
printf '%s' "$SESSION_SECRET" | railway variable set SESSION_SECRET --stdin --service "$RAILWAY_SERVICE_ID" --environment "$RAILWAY_ENVIRONMENT_ID" --skip-deploys
```

Only the variable names may appear in CLI output. Email variables are not secret and can be set as regular service variables. Keep the session secret separate for each Railway environment.

- [x] **Step 2: Keep the existing deployment order.** Change the one-shot migration service start command to apply migrations and then run explicit two-user provisioning. Preserve the workflow order migration/provisioning → backend → Vercel frontend → read-only cloud smoke. Do not add login to cloud smoke or introduce a per-Preview origin variable.

- [x] **Step 3: Configure local development and Compose.** Generate an ephemeral session secret in both `scripts/dev.sh` and a new `scripts/up.sh`; change the root `up` script to call `bash scripts/up.sh`. Pass the secret into the backend Compose service, where an empty value fails backend startup. Make `scripts/test-compose.sh` generate a separate secret and two test-user credentials per project. Document the explicit local user-provision command and required environment variables. Keep standard local startup usable without checking passwords into the repository.

- [x] **Step 4: Update durable docs and scripts.** Document endpoints, cookie/CSRF behavior, local account setup, session secret, cloud GitHub Environment variables/secrets, and the ownership contract. Preserve the existing architecture decisions for same-origin `/api`, database migration roles, and public health checks.

- [x] **Step 5: Run deployment-config checks.**

Run:

```sh
pnpm test:deployment-config
```

Expected: config tests confirm required values are checked without printing secret contents, and the deployment gate still blocks backend release when migration/provisioning fails.

## Task 8: Complete architecture evidence and issue verification

**Files:**
- Modify: `architecture/requirements.json`

- [x] **Step 1: Review the auth evidence and model disposition.** Confirm the two `ARCH-ROUTE-001` evidence IDs added in Task 2 still point to executable Playwright checks. Update its contract rationale to include the auth API and keep runtime partial because cloud auth is not exercised. Do not add a formal command or change the Alloy model for an unchanged route topology.

- [x] **Step 2: Run the architecture suite after the evidence update.**

Run:

```sh
pnpm test:architecture
```

Expected: all formal commands and fitness checks pass; both new external evidence IDs resolve to executable Playwright tests; the report records the full checkout SHA and evidence paths.

- [x] **Step 3: Run issue-level validation.**

Run:

```sh
pnpm test:report
pnpm lint
pnpm build
pnpm typecheck
pnpm test:db
pnpm test:compose
```

Expected: all local checks pass. If an environment-specific cloud secret or deployment is unavailable, report the exact skipped/blocked evidence rather than inferring success.

- [x] **Step 4: Review the diff against Issue #10 and #18.** Confirm #10 contains no user CRUD, the two-user provisioning feeds #6, public health remains unauthenticated, no secrets/storage states enter source control or reports, and the delivery order is unchanged.

## Self-review

- Covers all #10 API, UI, password, session, CSRF, rate-limit, expiry, ownership, two-user provisioning, Playwright storage-state, and cloud credential acceptance criteria.
- `ARCH-ROUTE-001` receives auth-path evidence; workspace dependency IDs and Alloy topology remain unchanged unless implementation introduces a new service or route edge.
- Cloud smoke remains read-only; cloud-specific login remains an explicitly unverified runtime path rather than an implied pass.
- No self-registration, Google sign-in, password reset, user CRUD, company/contact/opportunity CRUD, or unnecessary workspace is added.
