# Administrative User Management Implementation Plan

> **Superseded setup direction:** The implementation in this plan records the first pass for Issue #18. Its explicit first-admin CLI and account provisioning in the Compose/cloud harness were superseded by the approved first-run `/setup` design. Continue with [the first-run setup continuation plan](2026-12-05-first-run-admin-setup.md); do not reintroduce `bootstrap:admin` or deployment-time demo accounts.

> **For agentic workers:** Execute this plan inline with test-driven development. Keep each behavior test ahead of the production code that satisfies it. Check off steps as they are completed.

**Goal:** Implement Issue #18: secure administrator user lifecycle management, first-admin bootstrap, session invalidation, and creation/update timestamps for every app-owned database row.

**Architecture:** Keep the existing browser → ingress → Fastify → PostgreSQL path. Add an admin-only `/api/admin/users` boundary and a `/admin/users` page. Extend the app-user schema with profile, role, and soft-deactivation fields; keep UUIDs stable; revoke user sessions in the same transaction as deactivation. Use PostgreSQL defaults and triggers for timestamps. Grant the runtime role only `SELECT`, `INSERT`, and `UPDATE` on users.

**Tech Stack:** TypeScript, Fastify, React, Vitest, React Testing Library, Playwright, PostgreSQL, Drizzle migrations, pnpm, Docker Compose, and the existing Alloy architecture checks.

---

## File map

- `database/src/schema.ts`, `database/migrations/0003_administrative_user_management.sql`, and the Drizzle metadata files own the current tables and timestamp columns.
- `database/src/bootstrap-admin.ts`, `database/src/provision-demo-users.ts`, `database/package.json`, and root `package.json` own explicit account provisioning.
- `backend/src/auth/repository.ts`, `backend/src/auth/routes.ts`, `backend/src/users/routes.ts`, `backend/src/users/repository.ts`, `backend/src/app.ts`, and `backend/src/server.ts` own account lookup, authorization, management transactions, and route registration.
- `frontend/src/auth/auth-api.ts`, `frontend/src/auth/AuthProvider.tsx`, `frontend/src/main.tsx`, `frontend/src/users/users-api.ts`, `frontend/src/AdminUsersPage.tsx`, and `frontend/src/styles.css` own role-aware auth state, routing, and the UI.
- `backend/tests/auth.test.ts`, `backend/tests/users.test.ts`, and `frontend/src/AdminUsersPage.test.tsx` own implementation-level behavior.
- `database/tests/user-management.test.mjs`, `database/tests/admin-bootstrap.test.mjs`, `testing/specs/admin-users-api.spec.ts`, and `testing/specs/admin-users.spec.ts` own PostgreSQL and independent black-box coverage.
- `scripts/test-compose.sh`, `compose.yaml`, `architecture/inventory.mjs`, `architecture/requirements.json`, `ARCHITECTURE.md`, the #10 design note, and `README.md` own disposable credentials, traceability, and durable setup/architecture documentation.

## Task 1: Establish the clean baseline

**Files:** None.

- [x] **Step 1: Install the locked workspace dependencies.**

Run: `pnpm install --frozen-lockfile`

Expected: install succeeds without changing `pnpm-lock.yaml`.

- [x] **Step 2: Run the current architecture checks and quick tests.**

Run: `pnpm test:architecture && pnpm test`

Expected: both pass on the clean `origin/main` baseline. Record any environment-specific limitation before continuing.

## Task 2: Write the database lifecycle and timestamp fitness tests first

**Files:**
- Create: `database/tests/user-management.test.mjs`
- Modify: `database/tests/authentication.test.mjs`

- [x] **Step 1: Add a disposable-database test for timestamps on every current app table.**

Follow the existing database test pattern: connect to `TEST_DATABASE_URL`, create a UUID-named database, grant the local migration/runtime roles, apply `src/migrate.ts`, and drop the database in `finally`. Assert `health_check`, `app_user`, and `app_session` each contain non-null `created_at` and `updated_at` columns. Insert/update records and check the trigger contract:

```js
const created = await target.query(`
  INSERT INTO app_user (email, display_name, password_hash)
  VALUES ($1, 'First User', '$argon2id$test')
  RETURNING id, created_at, updated_at
`, [`first-${randomUUID()}@example.test`]);
await target.query("SELECT pg_sleep(0.02)");
const updated = await target.query(`
  UPDATE app_user SET display_name = 'Renamed User' WHERE id = $1
  RETURNING created_at, updated_at
`, [created.rows[0].id]);
assert.equal(updated.rows[0].created_at.getTime(), created.rows[0].created_at.getTime());
assert.ok(updated.rows[0].updated_at > created.rows[0].updated_at);
```

Repeat the update-time/creation-time assertions for the existing `health_check` row and a newly inserted `app_session` row after changing its generation. Verify every row starts with non-null timestamps.

- [x] **Step 2: Assert least-privilege user access and no hard deletion.**

Connect as `lab_runtime`; verify `SELECT`, `INSERT`, and `UPDATE` on `app_user` succeed and `DELETE FROM app_user` fails with PostgreSQL permission code `42501`. Keep the existing denial of DDL and verify session `INSERT`, `UPDATE`, and `DELETE` still work.

- [x] **Step 3: Run the focused database test and confirm it fails for the missing schema behavior.**

Run the repository's documented disposable-database flow:

```sh
docker compose --profile test up -d --wait postgres-test
TEST_DATABASE_URL=postgresql://lab:local-lab@127.0.0.1:54330/lab pnpm test:db
docker compose --profile test stop postgres-test
```

Expected: the new test fails because the current schema lacks timestamp columns and user write grants. Fix any test harness errors until the failure is an assertion about the missing feature.

## Task 3: Add the versioned schema migration and timestamp triggers

**Files:**
- Modify: `database/src/schema.ts`
- Create: `database/migrations/0003_administrative_user_management.sql` using the repository's migration generator, then review/complete the generated SQL
- Create: the corresponding `database/migrations/meta/0003_snapshot.json`
- Modify: `database/migrations/meta/_journal.json`
- Modify: `database/tests/authentication.test.mjs`

- [x] **Step 1: Extend the Drizzle schema only after the database test is red.**

Add `display_name`, constrained `role`, nullable `deactivated_at`, and `updated_at` to `app_user`; add both timestamps to `health_check` and `app_session`. Keep all existing columns and keys. Generate a new migration; do not edit migrations `0000`–`0002`.

- [x] **Step 2: Complete migration backfills and database-owned timestamp behavior.**

Backfill user display names from the email local part; preserve existing `app_user.created_at` and IDs; set unknown legacy `updated_at` values and preexisting health/session timestamps to migration time. Add an update trigger that restores `created_at = OLD.created_at` and sets `updated_at` from `clock_timestamp()` on all three tables. Set insert defaults for both timestamps.

- [x] **Step 3: Replace the user-table grant in the new migration.**

Revoke inherited/public user access, grant `SELECT, INSERT, UPDATE` to `lab_runtime`, and leave `DELETE` revoked. Retain the current session grants. Add a role check constraint allowing only `user` and `admin`.

- [x] **Step 4: Update the existing auth schema assertion and rerun database tests.**

Include session timestamps in the expected column set and assert existing authentication provisioning still preserves user IDs and hashes. Run: `pnpm test:db`.

Expected: timestamp trigger, clean migration, repeat initialization, account provisioning, and grants all pass.

## Task 4: Test and implement explicit first-admin bootstrap

**Files:**
- Create: `database/tests/admin-bootstrap.test.mjs`
- Create: `database/src/bootstrap-admin.ts`
- Modify: `database/package.json`
- Modify: root `package.json`

- [x] **Step 1: Write integration coverage for first-admin provisioning.**

Verify missing/invalid inputs fail without echoing values; valid email is normalized; passwords are Argon2id hashes; first run creates one admin; a repeated run and duplicate email fail without changing IDs or hashes. Check stdout/stderr contain neither the supplied password nor the hash.

- [x] **Step 2: Run the bootstrap test and confirm the expected command behavior is absent.**

Run: `pnpm test:db`

Expected: the successful-bootstrap assertion fails because the dedicated command does not exist yet, while the test harness itself completes normally.

- [x] **Step 3: Implement the standalone command and scripts.**

Require `DATABASE_URL`, `ADMIN_BOOTSTRAP_EMAIL`, `ADMIN_BOOTSTRAP_DISPLAY_NAME`, and `ADMIN_BOOTSTRAP_PASSWORD`; normalize valid email, require a trimmed 1–100 character display name and a 12–1024 character password, hash with the existing Argon2id settings, and insert in a transaction only if no admin row exists. Do not add it to migrations, startup, or demo-user provisioning. Add `bootstrap:admin` and `db:bootstrap:admin` scripts.

- [x] **Step 4: Rerun database integration tests.**

Run: `pnpm test:db`.

Expected: the new bootstrap cases and all previous migration/privilege tests pass.

## Task 5: Add independent API/browser tests and disposable admin setup before routes

**Files:**
- Create: `testing/specs/admin-users-api.spec.ts`
- Create: `testing/specs/admin-users.spec.ts`
- Modify: `scripts/test-compose.sh`
- Modify: `compose.yaml`

- [x] **Step 1: Generate isolated bootstrap credentials in the Compose test project.**

Export unique `ADMIN_BOOTSTRAP_EMAIL`, `ADMIN_BOOTSTRAP_DISPLAY_NAME`, and random `ADMIN_BOOTSTRAP_PASSWORD`. Pass them explicitly to `db-init` and `test-runner` through `compose.yaml`. After migrations and ordinary demo-user provisioning, invoke `pnpm --filter @lab/database bootstrap:admin` through `db-init` using the migration URL. Never print these values.

- [x] **Step 2: Extend diagnostic secret scanning.**

Add all bootstrap values to the existing report/log scan in `scripts/test-compose.sh`. Sanitize generated diagnostics before scanning so failure reports remain useful without retaining credentials. Keep them out of committed fixtures and reports.

- [x] **Step 3: Write black-box admin API scenarios before implementing the routes.**

Cover anonymous 401 and regular-user 403 for list/detail/create/update/deactivate/reactivate; admin list/detail/create/update/status transitions; duplicate normalized email; validation; ISO timestamps; password/hash redaction; stable IDs; last-admin protection; and session revocation followed by required re-login after reactivation. Disable trace, screenshot, and video capture.

- [x] **Step 4: Write the same-origin browser flow before implementing the page.**

Sign in through the existing page, open the admin user list, create/edit/deactivate/reactivate an account, verify created/updated dates, then prove a regular user cannot see or use management. Disable browser diagnostics for the credential-bearing spec.

- [x] **Step 5: Run the new specs against the current stack and observe feature failures.**

Run: `pnpm test:compose`.

Expected: current unrelated Compose/auth/health checks pass and the new specs fail because the admin routes and page are absent. A harness/setup failure is not an acceptable red result; correct it before production changes.

## Task 6: Register and verify architecture requirements before production changes

**Files:**
- Modify: `architecture/inventory.mjs`
- Modify: `architecture/requirements.json`
- Modify: `ARCHITECTURE.md`
- Modify: `package.json`
- Modify: `backend/package.json`
- Modify: `docs/superpowers/specs/2026-12-05-crm-sign-in-and-record-ownership-design.md`

- [x] **Step 1: Register `ARCH-USER-001` and the new executable checks.**

Map it to database timestamp/privilege and bootstrap tests, PostgreSQL-backed transaction regressions, and `testing/specs/admin-users-api.spec.ts` plus `testing/specs/admin-users.spec.ts` under the existing Compose job. Preserve the existing topology commands; do not invent a behavioral Alloy model for properties those atoms do not represent.

- [x] **Step 2: Update architecture decisions before implementation.**

Document the `app_user` runtime grant (`SELECT`, `INSERT`, `UPDATE`, no `DELETE`), backend admin authorization, transactional deactivation, the one-time bootstrap boundary, and timestamp rules. Add a note to the #10 design linking this superseding #18 decision while retaining the original rationale.

- [x] **Step 3: Run formal and registry checks before production changes.**

Run: `pnpm test:architecture`.

Expected: existing Alloy commands pass at their recorded bounds, `ARCH-USER-001` maps to every registered database, transaction, API, and browser check, and no new structural command is needed.

## Task 7: Write backend tests, then implement repositories and routes

**Files:**
- Modify: `backend/tests/auth.test.ts`
- Create: `backend/tests/users.test.ts`
- Modify: `backend/src/auth/repository.ts`
- Modify: `backend/src/auth/routes.ts`
- Create: `backend/src/users/repository.ts`
- Create: `backend/src/users/routes.ts`
- Create: `backend/tests/users.postgres.integration.test.ts`
- Modify: `backend/src/app.ts`
- Modify: `backend/src/server.ts`

- [x] **Step 1: Add auth and route contract tests before production changes.**

Use the existing `buildApp` and `TestSessionStore` pattern. Assert role/display name in `/api/auth/me` and login; deactivated users receive 401 and lose their session; admin routes return 401/403; state-changing routes enforce CSRF; and OpenAPI lists each route/schema. Include tests for 409 duplicate email, final-admin protection, password redaction, and user ID retention.

- [x] **Step 2: Run backend tests and verify a behavioral failure.**

Run: `pnpm --filter @lab/backend exec vitest run tests/auth.test.ts tests/users.test.ts`.

Expected: the new assertions fail on missing fields/routes or the wrong status code, while the test files load and existing auth tests pass.

- [x] **Step 3: Implement parameterized user repository operations.**

Return explicit public fields without hashes. Normalize email, validate user IDs/fields, map duplicate email to 409, and use database transactions for role/status changes and session revocation.

- [x] **Step 4: Implement admin authorization and documented routes.**

Return 401 without an active session and 403 for ordinary users. Add list/detail/create/update/deactivate/reactivate routes under `/api/admin/users`; require CSRF and same-origin protections on writes and no-store headers on responses.

- [x] **Step 5: Protect the final active administrator and invalidate sessions atomically.**

Lock active admin rows inside the transaction, reject a transition leaving no active admin, update `deactivated_at`, and delete matching `app_session` rows before commit. Reactivation clears status but does not restore sessions. Auth lookup accepts active users only.

- [x] **Step 6: Register services without adding startup writes and rerun backend tests.**

Pass the existing PostgreSQL pool to auth/user repositories and register the routes. Run: `pnpm --filter @lab/backend test`.

Expected: auth, authorization, lifecycle, OpenAPI, redaction, and transaction tests pass.

- [x] **Step 7: Verify transactional safety against disposable PostgreSQL.**

Run the real user repository with two concurrent final-administrator deactivations and inject a session-delete failure. Assert one administrator remains active after the race and that failed deactivation preserves both the active user and their session. Include the backend regression suite in `pnpm test:db` and the architecture evidence registry.

## Task 8: Write frontend tests before implementing the management page

**Files:**
- Modify: `frontend/src/LoginPage.test.tsx`
- Create: `frontend/src/AdminUsersPage.test.tsx`

- [x] **Step 1: Add admin and ordinary-user navigation expectations.**

For an admin auth response, assert a `Manage users` link is present; for a regular user, assert it is absent.

- [x] **Step 2: Write page tests for list, create, edit, status, and dates.**

Cover loading/error behavior, initial password submission and clearing, profile and role edits, deactivate/reactivate, created/updated date rendering, and absence of password/hash text.

- [x] **Step 3: Run frontend tests and confirm feature failures.**

Run: `pnpm --filter @lab/frontend test`.

Expected: new admin link/page tests fail because the behavior is absent; existing sign-in and health tests remain green.

## Task 9: Implement the role-aware management UI

**Files:**
- Modify: `frontend/src/auth/auth-api.ts`
- Modify: `frontend/src/auth/AuthProvider.tsx`
- Modify: `frontend/src/main.tsx`
- Create: `frontend/src/AdminUsersPage.tsx`
- Modify: `frontend/src/LoginPage.tsx`
- Modify: `frontend/src/styles.css`

- [x] **Step 1: Extend auth types and add typed admin API helpers.**

Validate `displayName` and `role` in auth responses. Add list/create/update/deactivate/reactivate calls with same-origin credentials, no-store caching, JSON headers, and a fresh CSRF token for every write. Keep passwords only in the create request body.

- [x] **Step 2: Add role-aware navigation and protected routing.**

Keep `/health` public. Place application pages under one auth provider, show the admin link only to admins, and render access denied on direct `/admin/users` navigation for ordinary users. The API remains the authorization boundary.

- [x] **Step 3: Implement accessible user list and lifecycle forms.**

Display name, email, role, status, created date, and updated date. Support create, edit, deactivate, and reactivate with labeled controls, pending states, and safe errors. Clear the initial password after submission; never render credentials from API data.

- [x] **Step 4: Run frontend tests.**

Run: `pnpm --filter @lab/frontend test`.

Expected: admin/regular navigation, CRUD interactions, date display, loading/error states, and sign-in tests pass.

## Task 10: Document bootstrap and verify the full change

**Files:**
- Modify: `README.md`

- [x] **Step 1: Document safe one-time bootstrap operations.**

Document `pnpm db:bootstrap:admin`, its three environment variables, migration-identity usage, one-time behavior, and secret cleanup. Do not include real credentials.

- [x] **Step 2: Run architecture and workspace checks.**

Run: `pnpm test:architecture && pnpm test:db && pnpm --filter @lab/backend test && pnpm --filter @lab/frontend test && pnpm lint && pnpm typecheck && pnpm build`.

Expected: all formal, integration, unit, lint, type, and build checks pass.

- [x] **Step 3: Run system checks through Compose.**

Run: `pnpm test:compose`.

Expected: disposable admin bootstrap, API authorization/lifecycle, browser management, auth, health, outage, and failed-initialization checks pass; reports contain no generated credentials or hashes.

- [x] **Step 4: Inspect the final diff and working tree.**

Run: `git diff --check && git status --short && git diff --stat`.

Expected: migrations are additive; all app tables have trigger coverage; every #18 criterion is mapped to tests; no secrets are staged; unrelated work is untouched. Do not commit, push, merge, or deploy without separate authorization.
