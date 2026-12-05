# CRM Companies and Contacts

## Goal

Deliver the first authenticated CRM workflow: create a company, add a contact to it, find the company in the signed-in user's list, and view the contact on the company detail page. Use the authentication and stable user identity delivered by Issue #10.

## Scope and acceptance

- A signed-in user can create a company and a contact through the UI.
- Company list and detail data, including contacts, persist after reload.
- Required inputs are validated. A contact cannot be created for a missing or inaccessible company.
- Company ownership and creator are assigned from the authenticated session. A contact inherits its company's effective ownership and records its creator from the session. Client-supplied ownership or creator fields are rejected by the request schema.
- A user sees only their own companies. A second authenticated user cannot list, read, or add contacts to another user's company.
- Company and contact reads use cursor pages of at most 50 records and the UI can load every page.
- Repeating a create with the same UUID idempotency key and body returns the original record; reusing that key with a different request returns HTTP 409. A new key permits an intentional same-name company.
- OpenAPI and README document the public API contract. Database integration tests cover the relationships and constraints. Playwright covers create, list, detail, reload, and cross-user authorization using two contexts signed in through the real login API.
- Test and demo records use fictional customer data.

## Design decisions

### API and authorization

Keep contacts nested under their parent company:

| Method and path | Behavior |
| --- | --- |
| `GET /api/companies` | List up to 50 companies owned by the current user. `limit` defaults to 50 and `nextCursor` continues the ordered result. |
| `POST /api/companies` | Create a company from `{ "name": string }`. |
| `GET /api/companies/{companyId}` | Return an owned company and one page of up to 50 contacts, with `nextCursor` for the next page. |
| `POST /api/companies/{companyId}/contacts` | Add a contact from `{ "name": string, "email"?: string }` to an owned company. |

Company names and contact names are required, trimmed, and non-empty. Contact email is optional and validated when supplied. Request schemas reject unknown fields, including `ownerUserId` and `createdByUserId`. Invalid bodies, limits, and cursors return HTTP 400. Reusing an idempotency key with a different request returns HTTP 409. A missing company and a company owned by a different user both return HTTP 404. Protected routes return HTTP 401 without a valid session. Successful creates and same-request replays return HTTP 201. Company names remain non-unique.

Derive the acting user ID only from the authenticated session. For a company, set both `owner_user_id` and `created_by_user_id` to that ID. For a contact, set `company_id` and `created_by_user_id`; determine its effective owner by joining through the parent company's `owner_user_id`. Do not store a second owner ID on the contact, which could disagree with its parent. Scope list, detail, and nested contact creation queries to the current user's owned company.

API responses expose CRM fields and timestamps, but not internal creator or owner IDs. Company list rows include a contact count. Company and contact reads use stable keyset ordering by name and UUID, with a maximum page size of 50 and no truncation across cursor pages. The company contact count is maintained by a database trigger so listing companies does not aggregate all contact rows. Create routes require a UUID `Idempotency-Key`; a partial unique index makes a retry of the same operation replay the original record. Every route has Fastify response schemas so `/api/openapi.json` documents the contract.

### Persistence

Add versioned migrations for `company` and `contact` tables, idempotency keys, a maintained contact count, and pagination indexes. Use generated UUID primary keys, non-null foreign keys to `app_user`, and database-owned `created_at`/`updated_at` timestamps with the existing timestamp trigger pattern. Company names are not unique. `contact.company_id` references a company with delete restriction; `contact.created_by_user_id` references an application user with delete restriction. Required names have database checks against empty or whitespace-only values. Add composite indexes matching owner/company filters and stable name/UUID ordering.

Keep tables and types in the database workspace schema. Implement backend data access in a focused companies repository and expose routes through a companies module. Keep database access behind the backend API; the frontend calls same-origin `/api` paths.

### UI

Keep `/health`, sign-in, sign-out, setup, and admin user management behavior intact. Add `/companies` for the authenticated company list and company creation form, and `/companies/{companyId}` for company details and contact creation. The signed-in landing view links to the company list. Show validation and request failures beside the relevant form, and show an empty state when the user has no companies or a company has no contacts. Provide “Load more” controls when a page has a cursor. Reuse an idempotency key when retrying the same failed draft and use a new key after a successful create or changed draft. Reloading the list or detail refetches persisted API data.

### Test and architecture evidence

- Backend tests cover schema validation, identity assignment, ownership scoping, missing/inaccessible company behavior, and OpenAPI response/request schemas.
- A disposable PostgreSQL integration test covers clean migration, user/company/contact foreign keys, required fields, timestamps, and persisted parent/contact relationships.
- Frontend tests cover loading, empty, populated, required-field, submit, and request-error states for the company list and detail views.
- Independent Playwright API and browser tests use fictional records. The API authorization test creates two distinct authenticated contexts through the real login API and proves the second user cannot list, read, or add a contact to the first user's company. The browser test creates a company and contact, visits the list and detail, reloads, and confirms persistence.
- Add the new executable checks to the architecture evidence inventory under the existing same-origin route and ownership requirements. The browser-to-ingress-to-API-to-database topology and workspace graph do not change. Cloud smoke remains read-only.

### Documentation

Document the fields, endpoints, authentication requirement, error statuses, owner assignment, local run/test commands, and fictional-data convention in README and the architecture record. Do not add registration, editing/deletion, search, import, or cloud write smoke checks.

## Alternatives considered

1. **Nested company/contact routes (selected):** parent ownership is resolved from one company identifier for detail reads and contact writes. This makes tenant scoping explicit at the route and query boundary.
2. **Independent contact routes:** contact creation and authorization would need a company ID in each body and additional checks to prove the referenced parent belongs to the caller. This adds another public shape without helping the first workflow.

## Self-review

- The acceptance criteria map to schema and API behavior, UI routes, database integration checks, and independent API/browser evidence.
- No ownership value comes from client input. Contacts inherit ownership from the parent company, as specified by Issue #10.
- The implementation adds no workspace, dependency, service, or deployment path. Health remains public and cloud smoke remains read-only.
- The contact email is optional to keep the first workflow small while still validating it when provided; company and contact names are the required inputs.
