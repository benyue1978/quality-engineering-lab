# Administrative User Management Design

## Goal

Deliver the user account lifecycle in Issue #18 on top of the sign-in and PostgreSQL session foundation from #10. Authorized administrators can manage accounts without changing their stable IDs or exposing credentials. Every persisted application row has database-managed creation and update timestamps.

## Scope

- Admin-only user list, detail, create, update, deactivate, and reactivate APIs and UI.
- A `user` and `admin` role, plus one-time first-run UI setup for the first administrator.
- Soft deactivation, session revocation, stable user IDs, and preservation of future ownership and audit references.
- `created_at` and `updated_at` on every persisted application table that exists now or is added later.
- Backend, frontend, database, independent API, browser, and architecture evidence for the changed behavior.

Public registration, Google sign-in, password resets, hard deletion, CRM record CRUD, and credential updates after account creation remain out of scope.

## Current context and conflict

Issue #10 established Argon2id credentials, session-backed authentication, and an explicit provisioning command. Its design grants `lab_runtime` read access to `app_user` and reserves user writes for provisioning with the migration identity. Issue #18 requires authenticated API requests to create and update users. This design replaces that read-only grant with narrowly scoped `SELECT`, `INSERT`, and `UPDATE` rights for `lab_runtime`; it does not grant `DELETE`.

Fresh schema initialization, application startup, and normal cloud deployment do not create or provision account rows. The existing demo-user command remains an explicit opt-in tool for local automation and disposable tests; cloud deployment no longer consumes `DEMO_USER_*` variables or invokes that command. Additive migrations preserve any accounts already present in an upgraded environment, including their IDs and password hashes. Those legacy accounts become ordinary users under the new role default. If no administrator row exists, the first-run setup remains available so an operator can create the initial administrator without deleting existing accounts.

The current app-owned tables are `health_check`, `app_user`, and `app_session`. The Drizzle migration ledger, logs, and other tool metadata are not application records. The architecture topology remains Browser → ingress → API → PostgreSQL; authorization and row lifecycle checks remain in the backend and database integration layers.

## Data model and timestamps

### Application users

Extend `app_user` with:

- `display_name text NOT NULL`.
- `role text NOT NULL DEFAULT 'user'`, constrained to `user` or `admin`.
- `deactivated_at timestamptz NULL`; null means active.
- `updated_at timestamptz NOT NULL`.

Keep the existing UUID `id`, normalized unique `email`, Argon2id `password_hash`, and `created_at`. The migration backfills existing display names from the email local part and sets `updated_at` to the migration time because historical edits were not recorded. Existing `created_at` values and user IDs stay unchanged.

### Timestamps on every app-owned row

`health_check`, `app_user`, and `app_session` each have `created_at` and `updated_at` as non-null `timestamptz` columns. New tables for future application entities follow the same rule. Both timestamps are set by PostgreSQL on insert; clients cannot supply them through HTTP.

An application-owned trigger function makes `created_at` immutable on update and sets `updated_at` from the database clock on every update. This applies to session-store compare-and-set updates as well as business records. Rows that predate these columns receive the migration time for timestamps whose history cannot be inferred; existing user `created_at` values are preserved. A future schema migration must add the columns and trigger coverage before its table is used.

### Deactivation and sessions

Deactivation sets `deactivated_at`, increments `auth_version`, and deletes all `app_session` rows whose serialized session contains that user ID in the same PostgreSQL transaction. Every authenticated request compares the session's stored version with the current account version. This rejects a login that finishes concurrently with deactivation and prevents its stale session from becoming valid after reactivation. Reactivation clears `deactivated_at`; it does not restore prior versions or deleted sessions. The user must sign in again.

All account transitions retain the UUID. Future CRM ownership and audit foreign keys therefore continue to reference the same user after deactivation or reactivation.

## Roles and first-run setup

`user` is the default role for accounts created through the management API. Administrators may promote or demote accounts. The API must not allow an operation that leaves zero active administrators. Admin creation, role changes, deactivation, and reactivation acquire one transaction-scoped advisory lock before reading or changing active administrator state; the count is checked again inside that transaction.

Replace the environment-backed first-admin command with a first-run setup page and public setup API. The frontend checks `GET /api/setup/status` before showing authenticated application routes. When no row with `role = 'admin'` exists, it shows the setup form; otherwise it routes to sign-in. The check considers any administrator row, including a deactivated one, so setup cannot reopen after an administrator is later deactivated.

`GET /api/setup/status` and `POST /api/setup/admin` are limited to 60 and 5 requests per minute per client IP, respectively. The POST route is public only before the first administrator exists and applies the existing CSRF and same-origin protections and no-store response policy. It acquires a fixed PostgreSQL transaction advisory lock, checks for any administrator row, and inserts within that transaction. Concurrent setup requests therefore have one winner; later requests return a generic conflict and cannot create additional administrators. On success, it establishes the new administrator's session. Passwords and hashes are never logged or returned.

The setup page is intended for the first visit to a newly deployed environment. Cloud-dev CI checks setup status immediately after the backend deploy and creates a random test administrator only when needed; generated credentials are discarded and never logged or stored. The public endpoint is reachable during that short automated window. Demo is not initialized by CI: an operator creates the formal administrator after deploy and before opening the environment to intended users. After setup, the API is permanently closed unless an operator deliberately removes all administrator rows out of band.

Fresh migrations leave `app_user` empty. Existing environments keep their previously provisioned users and password hashes; since those rows migrate with the default `user` role, an administrator creates a separate initial-admin account in the setup page and can promote a legacy account afterward. The demo-user provisioning command remains an explicit opt-in tool for local automation and disposable tests, preserves IDs on rerun, and must not silently promote or reactivate an account. It is not called from application startup, migration startup, or cloud deployment.

## API contract

Management routes are under `/api/admin/users` and use the existing same-origin `/api` path, CSRF protection, and no-store response policy.

Administrator list and detail reads are limited to 60 requests per minute per client IP to bound database load.

Email input is trimmed, lowercased, syntactically validated, and limited to 254 characters. `displayName` is trimmed and must contain 1–100 characters. Initial passwords follow the established 12–1024 character policy. Role input accepts only `user` or `admin`. Timestamp response fields are ISO 8601 UTC instants.

| Method and path | Behavior |
| --- | --- |
| `GET /api/admin/users` | List active and deactivated users. |
| `GET /api/admin/users/:id` | Return one user or 404. |
| `POST /api/admin/users` | Create a user with `email`, `displayName`, and an initial `password`; optional `role` defaults to `user`. Return 201. |
| `PATCH /api/admin/users/:id` | Update `email`, `displayName`, and/or `role`; timestamps remain database-controlled. Return the updated user. |
| `POST /api/admin/users/:id/deactivate` | Soft-deactivate the user and revoke sessions transactionally. Return the updated user. |
| `POST /api/admin/users/:id/reactivate` | Reactivate the user without restoring old sessions. Return the updated user. |

The list route returns `{ users: User[] }`; detail and mutation routes return `{ user: User }`. A management `User` contains only `id`, `email`, `displayName`, `role`, `status` (`active` or `deactivated`), `createdAt`, `updatedAt`, and nullable `deactivatedAt`. It never contains a password or hash. Duplicate normalized emails return 409. An attempt to demote or deactivate the final active administrator returns 409. Unauthenticated requests return 401; authenticated non-admin requests return 403. State-changing requests require the existing session-bound CSRF token and same-origin protections. Request and response schemas are included in OpenAPI.

Extend `/api/auth/me` and successful login responses with `displayName` and `role` so the frontend can show the correct navigation. Deactivated users cannot sign in and no longer resolve as authenticated users.

## Management UI

Add an administrator-only `/admin/users` page. It lists active and deactivated accounts and shows each account's created and updated dates. The UI supports create with an initial password, edit email/display name/role, and deactivate/reactivate. It never displays a stored credential or hash. Regular users do not receive the management link; direct route navigation renders an access-denied state, while the API remains the security boundary.

Add a first-run `/setup` page outside the authenticated route group. It collects the initial administrator email, display name, and password only while setup is required. Submitting calls the setup API with a fresh CSRF token; success signs in that administrator and opens the admin workspace. If setup was completed concurrently by another request, show a generic message and direct the visitor to sign in. No credentials are preconfigured in frontend, backend, migration, or deployment container environments.

Keep the sign-in and public health pages. Use the existing auth provider and same-origin API client. Dates are presented in the viewer's local timezone while API values remain UTC instants.

## Architecture requirements and verification design

Add `ARCH-USER-001`: application accounts are managed only through authorized backend routes, user IDs remain stable across lifecycle changes, account deactivation revokes sessions, runtime database rights do not permit hard deletion, and every app-owned row has immutable creation and database-maintained update timestamps.

The topology model does not represent account roles, session contents, or timestamp semantics. No new Alloy relation is needed because no workspace or network path changes. No TLA+/TLC model is proposed: the lifecycle's safety properties are bounded to PostgreSQL transactions and individual HTTP requests and will be checked directly against disposable PostgreSQL and the real API. Run the existing Alloy/topology checks before implementation; record that their bounds do not prove user lifecycle behavior.

Add executable checks before corresponding production code where feasible:

1. **Database fitness:** a clean migration leaves `app_user` empty; repeat initialization remains idempotent; all three current application tables have both timestamp columns; inserts set them; updates refresh `updated_at` and preserve `created_at`; the runtime role can select/insert/update users but cannot delete them; the first-admin transaction is concurrency-safe; deactivation and session deletion are atomic; user IDs survive lifecycle transitions.
2. **Backend and contract fitness:** route tests verify setup-required/completed status, exactly-one-admin behavior under concurrent setup requests, 401/403 boundaries, validation, last-admin protection, response redaction, status transitions, and OpenAPI schemas before adding production routes.
3. **Independent API fitness:** Playwright API tests exercise first setup and all management routes through the running stack, including regular-user denial, admin CRUD, timestamp response fields, duplicate email, credential/hash absence, session invalidation, and re-login after reactivation.
4. **Frontend fitness:** Vitest/RTL tests cover setup-required routing and form behavior, setup completion, admin visibility, route denial, user list/create/edit/status actions, error handling, and timestamp display before implementing the pages.
5. **Browser fitness:** a Playwright flow starts with an empty user table, creates the first administrator in the real setup UI, then uses the same-origin API to create, edit, deactivate, and reactivate accounts. Auth traces, screenshots, and video remain disabled for credential-bearing scenarios.
6. **Deployment fitness:** architecture/configuration tests verify that clean initialization requires no account variables, migrations only apply schema, cloud-dev CI conditionally creates a random disposable test admin without exposing credentials, and demo initialization remains an operator action.
7. **Architecture traceability:** map `ARCH-USER-001` to the database initialization/timestamp tests, PostgreSQL transactions, first-run setup API and browser, and admin lifecycle checks in the existing architecture registry. Run `pnpm test:architecture` before implementation to validate the updated registry and topology model, then rerun after the checks and implementation are present.

The Compose test project starts with an empty user table and exercises first-admin creation through the setup UI. It generates additional disposable user credentials only for the test runner; no account credentials are passed to the application services. Diagnostic scans cover generated test values and reports.

Update `ARCHITECTURE.md` with the runtime privilege decision and timestamp convention. Update the README to explain first-run administrator creation through `/setup`, the short public setup window, the absence of account-related startup provisioning and credential environment variables, and the explicit opt-in demo-user command for local automation or disposable tests. Keep the #10 design as a historical record, but add a note linking this design as the superseding account-management and runtime-write decision.

## Risks and mitigations

- **Runtime app-user writes broaden the blast radius of a backend compromise.** Keep the grant to `SELECT`, `INSERT`, and `UPDATE`, enforce admin checks on every route, use database constraints, and retain the migration identity for schema changes only.
- **First-admin setup is publicly reachable before initialization completes.** Limit the setup window operationally; its status and create routes are rate-limited, and creation is CSRF-protected, same-origin-only, serialized, and permanently disabled once any admin row exists.
- **Concurrent admin changes could lock out all administrators.** Serialize account role/status transitions in a database transaction, check the resulting active-admin count, and verify concurrent cases where practical.
- **Old timestamps cannot be reconstructed.** Preserve known user creation dates; use migration time for unknown legacy values and document this as the start of reliable update history.
- **Sensitive data can leak through test artifacts.** Responses and logs omit credentials/hashes; setup, auth, and admin browser tests disable traces and screenshots; generated test secrets are checked against reports.

## Acceptance mapping

1. Admins can create accounts with initial credentials, view/update profile fields, and deactivate/reactivate them: backend routes and `/admin/users` UI.
2. Non-admin users cannot list/read/create/update/deactivate/reactivate users: route guards plus independent API and browser tests.
3. Deactivated users cannot sign in and their active sessions are removed: transactional service and database/API lifecycle tests.
4. Credentials use Argon2id and never appear in responses, logs, or reports: existing password utility, redaction tests, and artifact scans.
5. User IDs, ownership references, and audit history remain stable: soft deactivation, no DELETE grant, ID stability tests.
6. API contract and authorization/lifecycle/UI behavior are automated: OpenAPI, backend, database, Playwright API, frontend, and browser coverage.
7. A secure first-run UI creates the first administrator exactly once without environment credentials; public registration and Google sign-in remain absent: empty-database, concurrent API, and browser setup tests.
8. Every persisted app-owned record has a creation and update timestamp: migration, schema checks, trigger tests, API fields, admin UI, and future-table architecture rule.
