# Company Detail and Contacts Redesign — Design Proposal

**Status:** Phase 1 approved; company detail implementation complete, with final verification recorded below.

**Related work:** [Issue #30](https://github.com/benyue1978/quality-engineering-lab/issues/30)

## 1. Product and task

- **Platform:** Responsive web application for desktop and mobile browsers.
- **Audience:** Authenticated users maintaining contacts for one company.
- **Page:** `/companies/:companyId`.
- **Core action:** Add a contact. Users also scan the company's existing contacts.
- **Data source:** Use the existing company and contact records returned by the authenticated API. Do not invent company/contact names, contact totals, or other business data.
- **Existing behavior to preserve:** Company ownership checks, CSRF protection, contact idempotency, required contact name, optional email, API ordering by name and ID, and cursor-based “Load more contacts.”

## 2. Layout approaches considered

1. **Single-column task flow — selected by the product owner.** Keep the contact form before the full-width contacts list. This gives the add-contact action clear priority and reflows directly on mobile. The list begins below the compact form.
2. **Two-column workspace.** Place the contacts list and add form side by side on desktop, then stack them on mobile. This exposes more contact rows above the fold but narrows both areas and changes order at the mobile breakpoint.
3. **Directory-first with a disclosed form.** Show the contacts first and open the form from an “Add contact” control. This keeps the list prominent, but hides the core action behind another step.

The selected single-column flow matches the existing company list page and preserves the current inline add-contact behavior.

## 3. Visual direction and constraints

Follow the root `DESIGN.md`: use the semantic teal accent, system sans-serif, English interface copy, flat surfaces, and hairline dividers. Use the Tailwind v4 theme tokens. Do not add decorative cards, icons, gradients, or a new component package.

Reuse the compact workspace bar from the redesigned Companies page. Keep both workspace links visible on mobile, matching the approved two-link navigation on that page. The `Companies` link represents the active workspace section; `Account` remains the secondary link.

## 4. Information hierarchy and layout

1. **Workspace bar:** product identity, `Companies` as the active location, and `Account`.
2. **Company heading:** the API-provided company name as the page title, followed by `Company details and associated contacts.` Long names wrap without clipping.
3. **Add-contact form:** a flat section with the required `Contact name` field, optional `Email` field, and one primary `Add contact` action. No decorative panel background.
4. **Contacts list:** full-width semantic rows, with the API-provided name first and email below it when present. Use horizontal dividers and no invented total count.
5. **Pagination:** a secondary `Load more contacts` action after the current rows.

Desktop concept (at least 960px):

```text
Quality Engineering Lab        Companies (active)                Account

[Company name from API]
Company details and associated contacts.

Add a contact
Contact name                         Email (optional)
[________________________________]   [________________________]
[Add contact]

Contacts
Contact name from API                Email from API
────────────────────────────────────────────────────────────────────
Contact name from API                Email from API
────────────────────────────────────────────────────────────────────
[Load more contacts]
```

Mobile concept (below 640px):

```text
Quality Engineering Lab
Companies                                      Account

[Company name from API]
Company details and associated contacts.

Add a contact
Contact name
[____________________________]
Email (optional)
[____________________________]
[Add contact]

Contacts
Contact name from API
Email from API
────────────────────────────
Contact name from API
────────────────────────────
[Load more contacts]
```

Use a keyboard-accessible skip link and keep the workspace navigation outside the main landmark, as on the redesigned Companies page. Below 640px, retain the two visible workspace links per the approved mobile navigation choice for this workspace.

## 5. Existing components and behavior to reuse

- `getCompany`, `createContact`, and `createIdempotencyKey` from `frontend/src/companies/companies-api.ts`.
- Existing session guard and route at `/companies/:companyId`.
- Existing `.companies-appbar`, `.companies-brand`, and `.companies-navigation` styles for the workspace bar.
- Existing `.auth-form`, `.auth-button`, and `.auth-button-secondary` styles where they fit the approved flat layout; keep contact row and field styles page-specific.
- Native `<main>`, `<nav>`, `<form>`, `<label>`, `<input>`, `<button>`, and `<ul>/<li>` semantics.

Do not change the backend or API schema. Keep implementation and tests in the frontend workspace. Do not redesign the Companies list, administration, sign-in/setup, or health pages in this change.

## 6. Draft interface copy and states

| State or control | Proposed copy |
| --- | --- |
| Page title | Actual company name from the API |
| Description | `Company details and associated contacts.` |
| Form heading | `Add a contact` |
| Required field | `Contact name` |
| Optional field | `Email (optional)` |
| Primary action | `Add contact` |
| Pending create | `Adding contact…` |
| List heading | `Contacts` |
| Newly saved contact outside the loaded list | Show the saved name and email in a temporary `Recently added` section above the ordered contacts |
| Contact row | Actual name and, when present, actual email from the API |
| Initial loading | `Loading company…` |
| Empty contacts | `No contacts yet. Add the first contact above.` |
| Detail load failure | `We couldn't load this company. Refresh the page or return to Companies.` |
| Return link on load failure | `Back to companies` |
| Invalid name | `Contact name is required.` |
| Create failure | `Contact could not be added. Check your connection and the contact details.` |
| Loading another page | `Loading…` |
| More contacts failure | `More contacts could not be loaded. Select Load more contacts to continue.` |

Do not add a generic `Retry` or `Try again` button or copy. Keep repeat submissions under the normal `Add contact` action and preserve the same idempotency key for an unchanged draft.

## 7. Implementation acceptance criteria

After approval of this proposal:

- Implement only the approved company detail and contacts page; preserve existing authentication and API contracts.
- Keep the single-column order: company heading, add-contact form, optional `Recently added` section, then contacts list.
- Preserve the required name, optional email, CSRF and idempotency behavior, contact pagination, and existing API sort order (`name`, then ID). After creation, fetch one fresh first page and replace the loaded window and cursor together. Keep a newly saved contact in `Recently added` unless the first page contains it; then let normal pagination from the fresh cursor move it into the API-ordered list.
- Re-enable the form as soon as the save succeeds. Prevent load-more pagination from changing the contact window or cursor while the first-page refresh owns it. Ignore stale page responses and stop updates after the page unmounts.
- Keep form validation separate from pagination and detail-load errors. Describe field validation for assistive technology, focus the name field on whitespace-only input, and use the native email type for format checking.
- Keep the contacts list out of the empty state when company data failed to load. Show a clear recovery instruction and a link back to Companies.
- Cover loading, populated, empty, detail error, contact validation, pending/save success/save failure, pagination, and duplicate-response behavior in frontend tests.
- Meet keyboard, focus, responsive wrapping, touch target, and theme token rules in `DESIGN.md`.
- Disable spell checking in the email field and provide the correct autocomplete and input type.

## 8. Visual closure

For the approved implementation, capture Playwright desktop (1440×900) and mobile (390×844) views using isolated deterministic QA fixtures, never credentials or customer records. Inspect list wrapping, long names and emails, touch targets, keyboard focus, error states, and horizontal overflow. Review the changed files against `DESIGN.md` and the installed `web-design-guidelines` skill; update this proposal and Issue #30 with actual verification results.

The API client currently represents unsuccessful detail requests as a generic failure, so this proposal does not distinguish “not found” from a temporary service failure. The recovery copy offers both refresh and return to the company list without changing the API contract.

### Implementation and verification record

- Desktop populated page: `artifacts/ui-review/company-detail-desktop.png` at 1440×900.
- Mobile populated page: `artifacts/ui-review/company-detail-mobile.png` at 390×844; measured document width was 390px, with no horizontal overflow and a 48px primary action.
- Post-save state with a contact outside the first API page: `artifacts/ui-review/company-detail-recently-added-desktop.png` at 1440×900 and `artifacts/ui-review/company-detail-recently-added-mobile.png` at 390×844.
- Empty, contact-save error, and pagination error states: `artifacts/ui-review/company-detail-empty.png`, `artifacts/ui-review/company-detail-save-error.png`, and `artifacts/ui-review/company-detail-pagination-error.png`.
- Browser checks used deterministic QA fixtures only, including a 200-character name and 254-character email. The skip link received the first keyboard focus and became visible; pagination loaded the next page; failed pagination kept the existing rows and normal load action.
- A 60-contact mobile fixture confirmed rows after the first 50 use native `content-visibility: auto`; the measured document width stayed at 390px and the last row rendered when scrolled into view.
- After review, the save request and list refresh have separate pending states. The form is available as soon as the save succeeds. A post-save refresh reads exactly one API page and replaces the current window and cursor together; previously loaded later pages can be loaded again from the start. A contact outside the first page appears in `Recently added`; normal pagination from the fresh cursor moves it into the API-ordered list once its page arrives. This keeps database collation authoritative without scanning an entire directory.
- Contact refresh and pagination share cursor ownership. Pagination is disabled during refresh; stale in-flight page responses cannot replace the refreshed cursor. Unmounting prevents a pending refresh response from updating the page. When refresh fails, the saved contact remains visible in `Recently added`, the prior pagination error remains separate, and copy directs the user to refresh the page.
- Company section headings use the documented 20px size; detail-page spacing values follow the documented 4px scale.
- The desktop and mobile populated screenshots were refreshed during PR review to reflect the documented 4px spacing scale. Sanitized route and error-state screenshots are included in the UI PR under `artifacts/ui-review/`.
- Verification on 2026-12-06: frontend tests 64/64; full repository typecheck, frontend production build, repository lint, and `git diff --check` passed. `pnpm test:docker` passed, including the test-runner image build and unit suites (with root `DESIGN.md` available), database integration, setup, health, admin, auth, CRM API/browser, outage, and blocked-startup checks. Two stale CRM browser selectors were updated to match the shared navigation and optional-email label.
- PR #32 review follow-up on 2026-12-06: frontend tests 68/68, full repository typecheck, frontend production build, repository lint, `git diff --check`, and `pnpm test:compose` passed. Desktop and mobile post-save screenshots were refreshed with sanitized deterministic fixtures after loading later pages; the saved contact remains in `Recently added` beside the fresh first page.
- The Impeccable detector reported two global `Instrument Serif` warnings in non-detail styles (`frontend/src/styles.css:74` and `:394`). The approved company detail uses the system sans-serif, so those other-page styles remain outside this change.
