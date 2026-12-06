# CRM Companies and Contacts Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [x]`) syntax for tracking.

**Goal:** Deliver the authenticated company and contact workflow in Issue #6, including persistent records and per-user access control.

**Architecture:** Add `company` and `contact` tables to the database workspace, then expose ownership-scoped nested REST routes through Fastify. The React app uses same-origin API helpers under `/companies` and `/companies/:companyId`. Database, backend, frontend, and independent Playwright tests cover their owning boundaries; no workspace or service is added.

**Tech Stack:** Drizzle ORM and PostgreSQL, Fastify 5 and OpenAPI, React Router and Vitest, Playwright, pnpm, and Docker Compose.

---

## File map

| Area | Files | Responsibility |
| --- | --- | --- |
| Database | `database/src/schema.ts`, generated `database/migrations/0005_company_contacts.sql` and metadata, `database/tests/crm-records.test.mjs` | Persist companies and contacts, enforce user and parent relationships, and verify clean migration and data constraints against disposable PostgreSQL. |
| Backend | `backend/src/app.ts`, `backend/src/server.ts`, `backend/src/companies/repository.ts`, `backend/src/companies/routes.ts`, `backend/tests/companies.test.ts` | Assign creator/owner from the valid session, scope all reads and writes by company ownership, and publish the request/response contract. |
| Frontend | `frontend/src/main.tsx`, `frontend/src/LoginPage.tsx`, `frontend/src/companies/companies-api.ts`, `frontend/src/companies/CompaniesPage.tsx`, `frontend/src/companies/CompanyDetailPage.tsx`, `frontend/src/styles.css`, `frontend/src/main.crm.test.tsx` | Add the company list and create form, company detail and contact form, same-origin API calls, and visible loading, empty, validation, and failure states. |
| Independent checks | `testing/specs/companies-api.spec.ts`, `testing/specs/companies.spec.ts`, `scripts/test-compose.sh` | Verify public API behavior, two-user isolation through two real login contexts, and browser create/list/detail/reload persistence in an isolated Compose environment. |
| Architecture and docs | `architecture/requirements.json`, `architecture/inventory.mjs`, `README.md`, `ARCHITECTURE.md` | Trace new executable evidence and document the contract and ownership model. |

## Task 1: Add company/contact persistence with integration coverage first

**Files:**
- Create: `database/tests/crm-records.test.mjs`
- Modify: `database/src/schema.ts`
- Create through Drizzle: `database/migrations/0005_company_contacts.sql` and `database/migrations/meta/0005_snapshot.json`
- Modify through Drizzle: `database/migrations/meta/_journal.json`

- [x] **Step 1: Write the failing disposable-PostgreSQL integration test.** Follow the existing integration-test pattern: create a uniquely named database from `TEST_DATABASE_URL`, run `database/src/migrate.ts` as `lab_migrator`, insert two users, and check that the new tables exist; required names reject empty strings; company owner and creator reference users; contacts reference both a company and creator; timestamps are database-owned; and a contact is read through its parent company. The title is `company and contact rows enforce parent ownership and database constraints`.
- [x] **Step 2: Verify the expected failure.** Start the disposable database with `docker compose --profile test up -d --wait postgres-test`, then run `TEST_DATABASE_URL=postgresql://lab:local-lab@127.0.0.1:54330/lab pnpm --filter @lab/database test:integration`. Confirm the new test fails because migration has not created the company table. Stop the disposable service with `docker compose --profile test stop postgres-test` after the red run.
- [x] **Step 3: Add the typed schema and generate the migration.** Add UUID-keyed `company` and `contact` tables to `database/src/schema.ts`. Company has `name`, `ownerUserId`, `createdByUserId`, `createdAt`, and `updatedAt`. Contact has `companyId`, `createdByUserId`, `name`, optional `email`, `createdAt`, and `updatedAt`. Define non-empty trimmed-name checks, `ON DELETE RESTRICT` foreign keys, an owner index, and a company index. Run `pnpm --filter @lab/database exec drizzle-kit generate --name company_contacts`.
- [x] **Step 4: Finish migration permissions and timestamps.** In the generated SQL, add the existing `set_app_record_timestamps()` triggers to both tables, revoke table rights from `PUBLIC`, and grant `SELECT, INSERT` on only the new tables to `lab_runtime`. Keep the migration role as owner. Confirm the generated snapshot and journal include the same two tables and constraints as `schema.ts`.
- [x] **Step 5: Verify the database change.** Run the integration test again with the disposable database. Then run `pnpm --filter @lab/database typecheck` and `pnpm --filter @lab/database build`. Expected: the test passes on a clean database, including failure of empty-name and missing-parent inserts.

## Task 2: Add ownership-scoped API routes with backend tests first

**Files:**
- Create: `backend/tests/companies.test.ts`
- Create: `backend/src/companies/repository.ts`
- Create: `backend/src/companies/routes.ts`
- Modify: `backend/src/app.ts`
- Modify: `backend/src/server.ts`

- [x] **Step 1: Write failing Fastify route tests.** Build the app with the existing in-memory test session store, two active users with different IDs, and an in-memory company repository. Cast the extended auth options through `unknown` in this red-phase test so it compiles before `AuthOptions` gains the repository. Sign in each user through `/api/auth/login` in a separate cookie jar. Assert `GET /api/companies` returns only the caller's companies; `POST /api/companies` stores the session user as owner and creator; `GET /api/companies/:id` includes contacts only for the owner; and `POST /api/companies/:id/contacts` stores the session user as creator. Also assert missing/other-user company IDs return 404, anonymous requests return 401, missing CSRF returns 403, blank names and unexpected ownership fields return 400, responses set `Cache-Control: no-store`, and OpenAPI lists all four CRM operations.
- [x] **Step 2: Verify the expected failure.** Run `pnpm --filter @lab/backend test -- companies.test.ts`. Confirm the test reaches an unregistered CRM route or fails on the absent company repository behavior, rather than failing during test setup.
- [x] **Step 3: Implement the repository.** Define `CompanyRepository` methods for listing by owner, creating a company, reading one company with contacts by owner, and inserting a contact only when the parent company belongs to the caller. Use parameterized SQL. Make contact creation an `INSERT ... SELECT` constrained by both company ID and owner ID so ownership cannot change between an authorization query and insert. Return `null` for missing or inaccessible parent rows.
- [x] **Step 4: Implement routes and authentication checks.** Add GET/POST `/api/companies`, GET `/api/companies/:companyId`, and POST `/api/companies/:companyId/contacts`. Require an active session user and matching `authVersion`, apply same-origin Fetch Metadata and CSRF checks to POST routes, and scope all repository calls to that session user ID. Normalize names by trimming and rejecting values outside 1–200 characters. Validate optional contact email when supplied. Reject unknown body fields, including `ownerUserId`, `createdByUserId`, and `companyId`. Return 400 for invalid input, 401 for unauthenticated requests, 404 for absent or inaccessible companies, 201 for creates, and generic 500 responses for storage failures. Add strict Fastify schemas for bodies, params, responses, and errors; set `Cache-Control: no-store` on CRM API replies.
- [x] **Step 5: Register PostgreSQL services.** Extend `AuthOptions` with the company repository, register company routes in the authenticated Fastify plugin, and construct `PostgresCompanyRepository(pool)` in `backend/src/server.ts`.
- [x] **Step 6: Verify backend behavior.** Run `pnpm --filter @lab/backend test -- companies.test.ts`, then `pnpm --filter @lab/backend test`, `pnpm --filter @lab/backend typecheck`, and `pnpm --filter @lab/backend build`. Expected: CRM behavior and existing auth/user/health tests pass; OpenAPI contains the documented routes.

## Task 3: Add the authenticated company and contact UI with component tests first

**Files:**
- Create: `frontend/src/companies/companies-api.ts`
- Create: `frontend/src/companies/CompaniesPage.tsx`
- Create: `frontend/src/companies/CompanyDetailPage.tsx`
- Create: `frontend/src/main.crm.test.tsx`
- Modify: `frontend/src/main.tsx`
- Modify: `frontend/src/LoginPage.tsx`
- Modify: `frontend/src/styles.css`

- [x] **Step 1: Write failing component and API-boundary tests.** In `frontend/src/main.crm.test.tsx`, cover authenticated company listing/creation, required name controls, company details, contact listing/creation, optional email, and CSRF header use. Mock only `fetch`, not the React components or form submission.
- [x] **Step 2: Verify the expected failure.** Run `pnpm --filter @lab/frontend test -- main.crm.test.tsx`. Confirm the expected modules or rendered CRM controls are missing.
- [x] **Step 3: Implement the API client.** Use `credentials: 'same-origin'` and `cache: 'no-store'` for reads. For each POST, fetch `/api/auth/csrf`, then send the JSON body with `X-CSRF-Token`. Validate the response shape and throw a generic `CompaniesApiError` without exposing request or server contents.
- [x] **Step 4: Implement the list and detail pages.** `CompaniesPage` loads only the current user's list and offers a required company-name form. Each company links to its detail. `CompanyDetailPage` loads the company and nested contacts and offers a required contact-name field plus optional email. After a successful create, clear the form and refresh the relevant server data. Show stable loading, empty, validation, and generic request-failure messages.
- [x] **Step 5: Wire authenticated navigation.** Add `/companies` and `/companies/:companyId` inside the existing `AuthProvider` and setup gate. Add an `Open companies` link to the signed-in account view. Preserve `/health`, `/login`, `/setup`, and `/admin/users` behavior. Use `useParams` for the detail company ID and encode it in API paths.
- [x] **Step 6: Verify frontend behavior.** Run the two focused component tests, `pnpm --filter @lab/frontend test`, `pnpm --filter @lab/frontend typecheck`, and `pnpm --filter @lab/frontend build`. Expected: all new states pass and existing auth, setup, admin, and health tests remain green.

## Task 4: Add independent API and browser acceptance tests and architecture evidence

**Files:**
- Create: `testing/specs/companies-api.spec.ts`
- Create: `testing/specs/companies.spec.ts`
- Modify: `scripts/test-compose.sh`
- Modify: `architecture/requirements.json`
- Modify: `architecture/inventory.mjs`

- [x] **Step 1: Write the API acceptance test.** Add one credential-sensitive test titled `creates, reads, and isolates companies and contacts through the public API`. Use the existing `regularCredentials` fixture to provision a second account, then create two separate Playwright API contexts and authenticate both through the real `/api/auth/login` flow. Use fictional company/contact data and assert owner create/list/detail/contact behavior, persistence through a fresh request context, rejection of client-supplied ownership fields, and the second user's empty list, 404 detail, and 404 contact write. Set traces, screenshots, and videos to `off` so login attempts stay under the per-IP limit and no credentials enter reports.
- [x] **Step 2: Write the browser acceptance test.** Add `creates a company and contact then restores them after reload`. Sign in through the actual login page using the isolated first-admin credentials, follow the signed-in link to `/companies`, create a fictional company, add a fictional contact on its detail page, reload, and confirm the company and contact remain visible. Disable traces, screenshots, and video to keep authenticated state out of artifacts.
- [x] **Step 3: Integrate isolated runs into the Compose harness.** Exclude the two CRM test titles from the broad parallel `system` invocation in `scripts/test-compose.sh`. Add isolated `companies-api` and `companies-browser` runs with a backend restart before each run, capture a separate report directory for each, and include both report names in the Allure generation loop. Run both CRM suites even if the first fails, retain both results, and preserve a nonzero final status if either failed. Keep the existing disposable database, fresh user setup, cleanup, and secret-redaction flow.
- [x] **Step 4: Verify the acceptance suites.** Run `pnpm test:compose`, which creates disposable Compose projects, creates the first admin through the public setup API, runs database integration and existing API/browser suites, then runs the CRM API and browser suites. Confirm both CRM tests pass and the runner cleans up its Compose projects and volumes. Do not target cloud or a shared persistent environment with these write tests.
- [x] **Step 5: Add architecture evidence.** Add `databaseCrmOwnership` under `ARCH-USER-001` for `database/tests/crm-records.test.mjs` with entry point `company and contact rows enforce parent ownership and database constraints`. Add `composeCompanyApi` under `ARCH-ROUTE-001` and `composeCompanyOwnershipApi` under `ARCH-USER-001`, both pointing to `creates, reads, and isolates companies and contacts through the public API`. Add `composeCompanyBrowser` under `ARCH-ROUTE-001` pointing to `creates a company and contact then restores them after reload`. Update requirement rationales to state that database constraints and Compose API/browser tests cover CRM ownership and same-origin access. Leave `architecture/topology.als`, workspace bounds, and cloud smoke behavior unchanged.
- [x] **Step 6: Verify system-test and architecture typing.** Run `pnpm --filter @lab/testing typecheck` and `pnpm test:architecture`. Expected: all CRM evidence IDs map to the exact test declarations, the route path and topology remain valid, and no workspace edge or cycle is introduced.

## Task 5: Document the contract and complete issue-level verification

**Files:**
- Modify: `README.md`
- Modify: `ARCHITECTURE.md`

- [x] **Step 1: Document the user workflow and API contract.** In README, describe the sign-in prerequisite, company/contact fields, all four routes, HTTP statuses, CSRF use for POSTs, current-user ownership, contact parent ownership, and the isolated Compose test entry point. State that examples and test records are fictional.
- [x] **Step 2: Update the architecture record.** Record that the first CRM workflow persists companies and contacts through the existing browser → ingress → API → PostgreSQL path. State that company owner/creator come from the authenticated user and contact ownership resolves through its company. Keep the health endpoint public and cloud smoke read-only.
- [x] **Step 3: Review the final diff.** Run `git diff --check`, review `git status --short`, and inspect the full diff against Issue #6. Confirm the original worktree's untracked Issue #10 plan is untouched and the new migration is additive.
- [x] **Step 4: Run final verification.** Run `pnpm test:architecture`, `pnpm test:report`, `pnpm lint`, `pnpm build`, and `pnpm typecheck`. Run `pnpm test:compose`, which includes database integration against disposable PostgreSQL. Report any cloud-only or external checks as unexecuted; do not infer results from local tests.

## Self-review

- Issue #6's create/list/detail/reload flow is covered by the browser test and persisted database tables.
- Required name validation and missing-company rejection are checked at Fastify and database boundaries.
- The API contract is represented by Fastify schemas, independent HTTP checks, and README documentation.
- Ownership and creator assignment are derived from the session and parent company; system tests use two separate contexts authenticated through the real login API.
- Database integration checks, architecture evidence, Compose reports, and same-origin routing are included. No unrelated user-management, auth, cloud deployment, or cloud smoke changes are planned.
