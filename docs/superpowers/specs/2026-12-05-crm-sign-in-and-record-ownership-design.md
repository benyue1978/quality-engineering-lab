# CRM Sign-in and Record Ownership

## Goal

Add email-and-password sign-in for pre-provisioned users before CRM record creation. Give every authenticated request a stable internal user ID so the next CRM issue can enforce record ownership. Keep the health endpoint public for deployment smoke checks.

## Scope

- Add `POST /api/auth/login`, `POST /api/auth/logout`, and `GET /api/auth/me`, plus a CSRF-token endpoint used by the browser before state-changing requests.
- Add a login screen and a minimal signed-in view with the current user's email and a sign-out action. Keep `/health` public.
- Store password hashes and server-side sessions in PostgreSQL. Support two fictional pre-provisioned users in local, test, `cloud-dev`, and `demo` environments.
- Define the first-release ownership contract for companies, contacts, and opportunities. Do not add CRM record tables or routes in this issue.
- Add backend, database, independent API, and browser coverage for the acceptance criteria in Issue #10.

Self-service registration, Google sign-in, password reset, user-management CRUD, and CRM CRUD are out of scope. Administrative user management is tracked separately in #18 and is not a prerequisite for #6.

**Decision update:** Issue #18 supersedes this design's initial read-only application-user grant. The runtime database identity now receives `SELECT`, `INSERT`, and `UPDATE` on `app_user`, with no `DELETE`, so authorized backend routes can manage accounts. See the [administrative user-management design](2026-12-05-administrative-user-management-design.md) for role checks, session revocation, first-run setup, and timestamps.

**Provisioning direction superseded by Issue #18:** The demo-account and migration-time provisioning described below are historical decisions. Fresh databases now start with no application users, the first administrator is created through the `/setup` UI, and legacy accounts remain ordinary users until promoted. Startup, migrations, and cloud deployment do not create accounts. See the [first-run admin setup design](2026-12-05-administrative-user-management-design.md) and [Issue #18 continuation plan](../plans/2026-12-05-first-run-admin-setup.md) for the current behavior.

## Authentication and session design

### User records and credentials

Add an application-user table with a generated UUID primary key, a unique normalized email, and an Argon2id password hash. Normalize email addresses on input before lookup and storage. Verify an Argon2id dummy hash for unknown email addresses so the generic invalid-credentials response does not expose account existence through an obvious timing difference. Never return hashes or include passwords, cookies, or session data in logs.

Add an explicit, idempotent command to provision the two demo users. It reads each user's email and password from environment variables and upserts the password hash without replacing the existing user ID. Run it only after migrations, using the migration identity. Application startup remains schema- and seed-write-free.

For cloud deployments, use separate GitHub Environment values for `cloud-dev` and `demo`: fictional email addresses are environment variables and passwords are secrets. Before deploying the Railway migration service, the workflow transfers the two passwords to that service using standard input, without printing their values. The migration service runs migrations and then provisions the users. Each environment must have distinct passwords for its two users and its own pair of values. Missing values fail the one-shot job and block the backend deployment. Local and CI credentials are generated for the run and are not checked in.

### Server-side sessions

Use the maintained `@fastify/session` plugin with a PostgreSQL-backed store that uses the backend's existing `pg` pool. The store is project-owned and implements the plugin's current `set`, `get`, `compareAndSet`, and `destroy` contract. This keeps session persistence in PostgreSQL without introducing a second database client or an Express session adapter.

Add a versioned migration for session records. Store only a digest of the opaque session ID, the session data, a generation value for compare-and-set updates, and an expiry timestamp. Expired records are rejected and periodically removed. Grant the runtime database role only the session-table operations it needs; grant it read access to application users. The provision command uses the migration role.

Regenerate the session ID after successful authentication, then store the stable user ID as the only identity data in the session; the CSRF plugin also stores its token secret there. Use a 12-hour idle timeout. Configure the cookie as HttpOnly, SameSite=Lax, and Secure for HTTPS requests; use the repository's trusted reverse-proxy configuration so Railway's HTTPS termination is recognized. The session-signing secret is required at startup and comes from local runtime configuration or the platform secret store.

### CSRF and browser origins

Use `@fastify/csrf-protection` with its session integration. `GET /api/auth/csrf` creates or reuses an anonymous session and returns a no-store token. The browser sends that token in an `X-CSRF-Token` header on login, logout, and future cookie-authenticated state-changing requests. Successful login regenerates the pre-authentication session so its ID and CSRF state cannot carry into the authenticated session.

Keep browser API traffic same-origin through the existing `/api` frontend rewrite. Do not enable CORS on the backend. Reject state-changing browser requests when the `Sec-Fetch-Site` header is present and is not `same-origin`; always require the session-bound CSRF token regardless of request headers. This blocks cross-origin browser access without maintaining a per-deployment Vercel origin list, so preview URL changes do not affect deployment order. Direct API clients do not depend on CORS and must still provide a valid CSRF token for cookie-authenticated writes.

### API behavior

| Route | Behavior |
| --- | --- |
| `POST /api/auth/login` | Validate email and password, enforce the route rate limit, and return `{ user: { id, email } }` on success. Invalid credentials return the same generic 401 response whether the email exists or not. |
| `POST /api/auth/logout` | Require a valid CSRF token, destroy the server-side session, clear the cookie, and return 204. |
| `GET /api/auth/me` | Return the current `{ user: { id, email } }`; return 401 when the session is missing, expired, invalid, or references no provisioned user. |
| `GET /api/auth/csrf` | Return a no-store CSRF token for the current browser session. |
| `GET /api/health` | Remains public and keeps its existing response contract. |

All auth responses use `Cache-Control: no-store`. Document request and response schemas in Fastify's OpenAPI output. Never include credential values in errors or logs.

Limit login requests to five per minute per client IP with `@fastify/rate-limit`. This uses the existing single-replica deployment model and the plugin's in-process store; revisit the store if the API is scaled across multiple replicas.

## Frontend behavior

Add a `/login` form that fetches a CSRF token before submitting credentials. On success, load the current user and show a minimal signed-in view with the user's email and a sign-out button. On reload, `GET /api/auth/me` restores the signed-in state from the session cookie. On 401, show one generic credential error. Sign-out posts with a fresh CSRF token, clears frontend auth state, and returns to `/login`.

Keep the health page directly reachable without authentication. The application landing route can show the login screen when signed out and the minimal signed-in view when authenticated; it does not introduce a CRM dashboard.

## First-release ownership contract

- A company created by an authenticated user is owned by that user's stable ID. The server sets both `owner_user_id` and `created_by_user_id` from the session; clients cannot choose them.
- A contact belongs to a company. Its effective owner is the company's owner, and `created_by_user_id` records the acting user. Authorization checks resolve ownership through the parent company.
- An opportunity belongs to a company and follows the same ownership rule. Its creator is the acting user.
- A stage-change history entry records the acting user's ID as the change actor.
- A user can access a company and its related contacts or opportunities only when the company is owned by that user.

This issue records the contract for #6 and later CRM work. It does not create the company, contact, opportunity, or stage-history tables.

## Error handling and security

- Missing, expired, tampered, or unknown-user sessions produce 401 on protected routes. The health endpoint remains available.
- Bad CSRF tokens or cross-origin browser metadata produce 403. Login throttling produces 429 with a generic response.
- Login errors do not reveal whether an email exists. Logs include neither credentials nor request bodies.
- The backend does not expose credentialed cross-origin access. Same-origin rewrites, Fetch Metadata checks, and session-bound CSRF validation do not depend on the changing Vercel Preview URL.
- Session-store failures fail protected requests closed. They must not silently fall back to process memory.
- Passwords, cookies, temporary credentials, and Playwright storage states stay out of source control, console output, and test reports.
- Auth browser tests disable trace capture. Playwright storage states are written only to a temporary directory outside repository artifacts and are deleted after the run. Future business suites obtain separate user states through the real login API.

## Verification design

- Backend tests cover input validation, generic invalid-credential handling, rate limiting, session regeneration, current-user resolution, CSRF enforcement, logout, and closed behavior when the session store fails.
- Database integration tests cover clean migration, session persistence, compare-and-set behavior, expiration, and runtime-role permissions.
- Independent API tests cover login success and failure, current-user lookup, refresh persistence, logout, expiry, CSRF rejection, rate limiting, and rejection of a protected request without a session.
- A Playwright browser test signs in through the actual login screen and verifies the signed-in view and reload behavior. Authenticated test contexts use separate user storage states created through the login API for reuse by #6.
- Reports identify the tested revision and suite but contain no passwords, session files, or credential-bearing traces.

## Acceptance mapping

1. Login, logout, current-user API, UI, two pre-provisioned users, and distinct cloud credentials are delivered.
2. Password hashes use Argon2id; invalid credentials are generic; login is rate-limited.
3. Sessions use a PostgreSQL store, regenerate at login, expire, and are destroyed at logout. Cookie flags, CSRF checks, and origin restrictions are explicit.
4. Protected requests reject missing, invalid, and expired sessions; `/api/health` remains public.
5. The ownership contract identifies the owner, creator, and stage-change actor for later CRM records.
6. API and browser coverage exercise authentication and reuse isolated user states without publishing credentials.
7. Account provisioning is explicit; registration and Google sign-in remain deferred.

## Platform references

- [`@fastify/session` store and cookie contract](https://github.com/fastify/session)
- [`@fastify/csrf-protection` session integration](https://github.com/fastify/csrf-protection)
- [`@fastify/rate-limit`](https://github.com/fastify/fastify-rate-limit)
- [`node-argon2`](https://github.com/ranisalt/node-argon2)
- [Railway CLI variables](https://docs.railway.com/cli/variable)
- [Vercel generated deployment URLs](https://vercel.com/docs/deployments/generated-urls)
- [OWASP CSRF Prevention Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Cross-Site_Request_Forgery_Prevention_Cheat_Sheet.html)
