# System test accounts

Playwright system tests use disposable identities created for the test run. They do not use an account configured for an application environment, and the application containers do not receive the test passwords.

## Account types

| Identity | How it is created | Used for |
| --- | --- | --- |
| Setup API administrator contenders | `scripts/test-compose.sh` generates `SETUP_API_ADMIN_EMAIL` and `SETUP_API_ADMIN_PASSWORD` for the test runner. | The first-run API race test sends two concurrent requests to an empty database; exactly one request creates the first administrator. |
| First administrator | The Compose harness generates `FIRST_ADMIN_EMAIL` and `FIRST_ADMIN_PASSWORD`. The browser setup test submits them through `/setup`. | Authenticated API and browser tests that need an administrator. |
| Regular users | `createRegularUser` in `fixtures/auth.ts` generates UUID-based email addresses and passwords, then creates the users through the administrator API. | Authentication, authorization, and account-management scenarios. |
| Managed test accounts | Individual API and browser specs generate unique UUID-based identities and passwords. | Create, edit, role change, deactivate, and reactivate regression scenarios. |

The first-admin and setup-race credentials are generated in memory when `pnpm test:compose` or `pnpm test:docker` starts. Compose passes them only to the `test-runner` service. They are not checked into source control or supplied to the frontend, backend, database initializer, or cloud deployment. The test harness scans reports and captured logs for generated credentials and redacts or rejects any leak.

## End-to-end test lifecycle

Run `pnpm test:compose` for the full black-box API and browser regression suite:

1. The harness builds the test images and starts disposable PostgreSQL-backed Compose projects with unique project names.
2. It verifies that the first-run API project's `app_user` table is empty, then runs the concurrent setup API test.
3. It starts a separate fresh project, verifies that its `app_user` table is empty, and creates the first administrator through the real `/setup` browser flow.
4. It runs database integration tests, regular API/browser tests, and the stateful admin and authentication suites against the same disposable stack. The admin and authentication suites run sequentially and restart the backend between login-heavy cases to reset their per-process rate-limit windows.
5. It checks the database-outage behavior and confirms that a failed database initialization prevents the application services from starting.
6. It removes the Compose containers, networks, and database volumes when the run exits.

`pnpm test:docker` runs the same isolated Compose integration flow and also runs the frontend/backend unit and coverage suite in the test-runner container.

## Other Playwright commands

- `pnpm test:system` targets an already-running healthy test stack. It excludes `@first-run`, `@admin-stateful`, and `@unavailable` tests because those cases require an empty database, controlled account state, or a deliberate outage. Authentication tests still need `FIRST_ADMIN_EMAIL` and `FIRST_ADMIN_PASSWORD` to match a disposable administrator already present in that stack; the auth fixture creates any regular users it needs.
- `pnpm test:smoke` runs only read-only health checks. It does not sign in or create accounts, so it is suitable for cloud deployment verification.
- `pnpm test:compose` is the recommended command when first-run setup or administrator lifecycle behavior needs verification. It creates and tears down its own test identities and database state.

For host-based `pnpm test:system`, set `BASE_URL` to the test frontend, `API_URL` to the matching test backend, and the two `FIRST_ADMIN_*` values to credentials for a disposable test administrator. Do not point stateful or credential-bearing tests at demo, cloud-dev, or another environment containing real data. Use the full Compose harness for setup and admin-stateful scenarios.

## CI behavior

The pull-request Compose job runs the same `pnpm test:compose` harness. Cloud deployment smoke tests are separate and read-only. Cloud deployment, application startup, and migrations do not provision test or production accounts.
