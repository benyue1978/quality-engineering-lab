# Company Detail Page Redesign Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Redesign `/companies/:companyId` as the approved single-column contact workflow while preserving its API and existing contact behavior.

**Architecture:** Keep `CompanyDetailPage` as the route-owned view, using the existing companies API and workspace header styles. Separate detail, form, validation, and pagination messages so each state stays next to its relevant content; keep layout rules scoped to the detail page.

**Tech Stack:** React 19, React Router 7, TypeScript, Tailwind CSS v4 theme tokens, Vitest, React Testing Library, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-06-company-detail-page-redesign.md`

## Global Constraints

- Change only the company detail/contact page and its owning frontend tests/styles; do not redesign other routes in this implementation.
- Keep English copy, the system sans-serif, semantic theme tokens, flat surfaces, and the visible two-link mobile workspace navigation.
- Preserve authentication, `/api` routing, CSRF protection, contact idempotency, required name, optional email, and cursor pagination.
- Do not add dependencies, fabricated product data, generic `Try again`/`Retry` controls, or changes to backend contracts.
- Do not commit or push without authorization.

## Review Focus

- A whitespace-only name passes native `required`, so custom validation must focus and describe the name field.
- A failed company-detail request must not appear as an empty contacts list.
- Contact creation errors must not clear or replace an independent pagination error, or vice versa.
- A failed load-more request must leave the current rows and the normal `Load more contacts` action available.
- A newly added contact and later pages must retain the displayed `name`, then ID order and avoid duplicate rows.

---

### Task 1: Detail page shell and load recovery

**Files:**
- Modify: `frontend/src/companies/CompanyDetailPage.tsx`
- Modify: `frontend/src/styles.css`
- Test: `frontend/src/main.crm.test.tsx`

**Interfaces:**
- Reuse `getCompany(companyId, options?)` from `frontend/src/companies/companies-api.ts` without changing its signature or API contract.
- Reuse the `.companies-appbar`, `.companies-brand`, and `.companies-navigation` styles from the redesigned company list.
- Render one `main#company-detail-main` landmark beneath the workspace bar and target it with a visible-on-focus `Skip to main content` link.

- [x] **Step 1: Add a failing shell and recovery test**

Add `shows a skip link and workspace navigation on the company detail route`. Assert the skip link points to the main landmark, the navigation is outside `main`, `Companies` is marked as the active location, and `Account` remains available.

Add `shows a recovery link instead of an empty contacts list when company loading fails`. Render an unknown company route; assert the accessible error says `We couldn't load this company. Refresh the page or return to Companies.`, the `Back to companies` link is present, and the no-contacts empty state is absent.

- [x] **Step 2: Verify both tests fail for the missing shell and recovery copy**

Run: `pnpm --filter @lab/frontend exec vitest run src/main.crm.test.tsx -t "skip link and workspace navigation|recovery link instead of an empty contacts list"`

Expected: both new assertions fail against the current company detail page.

- [x] **Step 3: Add the detail-page shell and load recovery UI**

Refactor the early loading/error returns into the proposed workspace shell so loading, loaded, and failed states all retain the skip link and navigation. Use `aria-current="location"` for the Companies section and extend its existing active-link rule to style both `page` and `location` values without changing the company-list appearance. Keep the existing company request behavior. Use `Company details` as the fallback heading when the company name is unavailable; place the recovery text and link in `main`.

- [x] **Step 4: Verify the shell and recovery tests pass**

Run the command from Step 2. Expected: both tests pass and existing company route tests remain green.

### Task 2: Contact form validation and request errors

**Files:**
- Modify: `frontend/src/companies/CompanyDetailPage.tsx`
- Modify: `frontend/src/styles.css`
- Test: `frontend/src/main.crm.test.tsx`

**Interfaces:**
- Reuse `createContact(companyId, input, idempotencyKey)` and `createIdempotencyKey()` unchanged.
- Keep contact form error, whitespace validation error, detail error, and pagination error in separate state.

- [x] **Step 1: Add a failing whitespace-validation test**

Add `focuses the contact name field when its value contains only spaces`. Submit a whitespace-only name; assert `Contact name is required.`, `aria-invalid="true"`, an `aria-describedby` target, and focus on the name input.

Add `labels email as optional and omits it from a contact without an email address`. Assert the field's accessible name is `Email (optional)`, spell checking is disabled, submit only a valid contact name, then assert the contact is added and the POST body omits `email`.

Update the contact create-failure assertion to require the approved error copy and no generic retry wording. Update contact pending-save assertions to expect `Adding contact…`.

- [x] **Step 2: Verify the validation test fails**

Run: `pnpm --filter @lab/frontend exec vitest run src/main.crm.test.tsx -t "contact name field|email as optional|contact create key|pending"`

Expected: validation and label assertions fail; the current save-failure and pending copy also differ from the approved proposal.

- [x] **Step 3: Implement the approved form state and copy**

Add name-field validation state and input ref; focus the field on a whitespace-only draft and associate its error with `aria-describedby`. Keep email optional and native `type="email"`. Show create failures by the form with `Contact could not be added. Check your connection and the contact details.`; display `Adding contact…` while pending; keep the normal `Add contact` action and existing idempotency key behavior.

- [x] **Step 4: Verify the form behavior and idempotent resubmission**

Run the command from Step 2. Expected: targeted tests pass, including idempotent resubmission through the normal `Add contact` action with the same key.

### Task 3: Contact ordering, pagination errors, and page styling

**Files:**
- Modify: `frontend/src/companies/CompanyDetailPage.tsx`
- Modify: `frontend/src/styles.css`
- Modify: `frontend/src/main.crm.test.tsx`

**Interfaces:**
- Continue using `getCompany(companyId, { cursor })` and the existing `CompanyDetail.nextCursor`.
- Keep the existing `CompanySummary`/`Contact` API shapes unchanged.

- [x] **Step 1: Add failing contact-order and pagination-error tests**

Add `keeps contacts in name-and-ID order after adding a contact`; load two contacts, add a name that sorts between them, and assert the rendered list order.

Extend the frontend API mock with `failContactPage?: boolean`, which returns HTTP 500 only for a contact detail request with a cursor. Add `keeps the current contacts and load-more action when pagination fails`; assert `More contacts could not be loaded. Select Load more contacts to continue.`, no generic retry wording, and that already visible contacts remain.

Add coverage for independent form/pagination errors, mixed-case names where API collation differs from browser locale sorting, and sorted order after a created contact overlaps a later cursor page.

- [x] **Step 2: Verify the order test fails and pagination regression passes**

Run: `pnpm --filter @lab/frontend exec vitest run src/main.crm.test.tsx -t "name-and-ID order|current contacts and load-more action"`

Expected: the order test fails against append-only insertion. Pagination failure handling was already separated during Task 2, so its regression test passes at this step; the independence test verifies that later form changes do not erase pagination state.

- [x] **Step 3: Preserve API contact ordering and distinct pagination state**

After a successful create, reload enough cursor pages from the API to preserve the currently visible contacts and include the new contact; let the database's `name`, then ID collation determine the order. If refresh fails, append the saved contact temporarily, keep any existing pagination failure intact, and explain that the user can refresh the page. Do not expose a separate retry action.

- [x] **Step 4: Implement the approved responsive visual hierarchy**

Use a compact 30–34px system-sans company heading, a flat add-contact form before the full-width semantic contacts list, hairline dividers, a secondary load-more button, and no decorative cards. Scope detail styles to `.company-detail-page`; use theme tokens for color, radius, and shadow. On mobile, stack fields and show each contact's name above its email. Wrap 200-character names and 254-character email addresses without horizontal page overflow.

- [x] **Step 5: Verify contact ordering, pagination, and existing contact behavior**

Run the command from Step 2, then `pnpm --filter @lab/frontend test`. Expected: targeted tests pass and the full frontend suite passes, including existing pending-save and duplicate-contact coverage.

### Task 4: Visual closure and records

**Files:**
- Update: `docs/superpowers/specs/2026-12-06-company-detail-page-redesign.md`
- Update: Issue #30

- [x] **Step 1: Capture isolated desktop and mobile previews**

Run Playwright at 1440×900 and 390×844 using deterministic QA fixtures with no credentials or customer records. Confirm the detail, contacts, and empty states render and the mobile document has no horizontal overflow.

- [x] **Step 2: Run final frontend checks**

Run: `pnpm --filter @lab/frontend test`, `pnpm --filter @lab/frontend typecheck`, `pnpm --filter @lab/frontend build`, `pnpm lint`, and `git diff --check`.

Expected: all commands exit with status 0; report the actual result for each.

- [x] **Step 3: Review design guidelines and the final diff**

Review `CompanyDetailPage.tsx` and its page styles against `DESIGN.md` and `web-design-guidelines`. Fix in-scope findings; record screenshots, checks, limitations, and issue status in the spec and Issue #30. Do not modify other page implementations.
