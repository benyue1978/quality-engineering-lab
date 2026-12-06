# Companies Page Redesign — Design Proposal

**Status:** Phase 2 implemented and visually reviewed for the approved empty-list state.

**Related work:** [Issue #30](https://github.com/benyue1978/quality-engineering-lab/issues/30)

## 1. Product and task

- **Platform:** Responsive web application for desktop and mobile browsers.
- **Audience:** Authenticated users maintaining the CRM's company records and associated contacts.
- **Page:** `/companies`.
- **Core action:** Create a company. Users can also scan the current company records and open a record to view or add contacts.
- **Data source:** Use company names and contact counts returned by the existing `/api/companies` flow. Do not add example companies, fabricated totals, or marketing copy. When shown, the count describes the company rows currently visible, not a claim about the total database.
- **Existing project behavior:** Preserve authentication, the existing company creation request and idempotency handling, sorted company rows, and cursor-based “Load more companies” pagination.

## 2. Visual direction and constraints

Follow the root `DESIGN.md`: a cool neutral canvas, semantic teal as the single action accent, flat list rows separated by hairlines, compact navigation, and no decorative hero or repeated card grid. Use the Tailwind v4 theme tokens already defined in `frontend/src/styles.css`. Do not introduce emoji, icon tiles, gradients, decorative arrows, or fabricated data.

The source page copy is English, and `DESIGN.md` specifies a native system sans-serif, a 30–34px page title, and 16px body text. **Confirmed:** keep the product UI in English and retain the system font and project type scale; do not add a Chinese font dependency. The supplied template's Chinese font requirement and 3:1 title-to-body size ratio are not applied because they conflict with those project rules.

There is no component library in the frontend dependencies. Reuse the existing `Link`, semantic form/list markup, and the shared `.crm-*`, `.auth-form`, and `.auth-button` styling. Do not add a component library for this page.

## 3. Information hierarchy and layout

1. **Compact application bar:** product identity at the left; `Companies` as the active route and `Account` at the right. No icon-only navigation.
2. **Page heading:** `Companies` followed by one sentence describing the records. Left aligned, 30–34px, without an all-caps eyebrow or oversized display treatment.
3. **Create form:** a flat, compact row with the visible `Company name` label, input, and one primary `Create company` button. Do not wrap it in a decorative card.
4. **Company list:** the primary working area. When records are visible, show their count, then full-width semantic list rows with the real company name on the left and its contact count on the right. The row opens the company detail route.
5. **Pagination:** keep `Load more companies` after the current rows; give it a secondary visual treatment.

Desktop concept (at least 960px):

```text
Quality Engineering Lab       Companies (active)                 Account

Companies
Keep company records and their contacts together.

Company name  [____________________________________] [Create company]

Company list                                            {n} companies shown
Company name                                           {count} contacts
──────────────────────────────────────────────────────────────────────
Company name                                           {count} contact
──────────────────────────────────────────────────────────────────────
                         [Load more companies]
```

Mobile concept (below 640px):

```text
Quality Engineering Lab
Companies                                      Account

Companies
Keep company records and their contacts together.

Company name
[________________________________]
[Create company]

Company list
Company name
{count} contacts
────────────────────────────
Company name
{count} contact
────────────────────────────
[Load more companies]
```

At 640–959px, allow the header and navigation to wrap while keeping the form and records readable. Do not introduce horizontal page scrolling.

**Page-specific mobile navigation choice:** the approved layout keeps the two destination links visible below 640px on a separate row. This differs from the general menu-collapse guidance in `DESIGN.md`; the direct links were retained for this page's two-route workspace and are keyboard accessible.

## 4. Reused components and primitives

- Existing `CompaniesPage` API calls and state handling.
- Existing `.crm-page`, `.crm-header`, `.crm-navigation`, `.crm-form`, `.crm-company-list`, `.crm-company-row`, `.crm-company-link`, and `.crm-company-meta` selectors where they still fit the approved layout.
- Existing `.auth-form`, `.auth-button`, and `.auth-error` form, button, and error treatments.
- React Router `Link` for navigation.
- Native `<form>`, `<label>`, `<input>`, `<button>`, and `<ul>/<li>` semantics.

There is no existing component kit to install or compose. Keep this page within the project's React and CSS architecture; promote a shared application header only when the later company detail and administration page designs confirm the same pattern.

## 5. Draft interface copy and states

Reuse current truthful copy unless review identifies a clear usability issue:

| State or control | Draft copy |
| --- | --- |
| Page title | `Companies` |
| Description | `Keep company records and their contacts together.` |
| Form heading | `Add a company` |
| Field label | `Company name` |
| Primary action | `Create company` |
| Pending create | `Saving…` |
| List heading | `Company list` |
| Visible count | `{n} company shown` / `{n} companies shown` (shown only after records load) |
| Company row | Actual company name and `{n} contact` / `{n} contacts` from the API |
| Initial loading | `Loading companies…` |
| Empty list | `No companies yet. Add the first one above.` |
| List failure | `We couldn't load the company list. Refresh the page to see the latest records.` |
| Invalid name | `Company name is required.` |
| Create failure | `Company could not be saved. Check your connection and the company name.` |
| Refresh after save failure | `Company was saved, but the company list could not be refreshed. Reload to see the latest records.` |
| Loading another page | `Loading…` |
| More rows failure | `More companies could not be loaded. Select Load more companies to continue.` |

Do not add an in-page `Retry` button. If the initial list request fails, show one clear error message in the list region: `We couldn't load the company list. Refresh the page to see the latest records.` Do not show this error during normal use or present a failed request as an empty list.

## 6. Phase 2 implementation acceptance criteria

After phase 1 approval:

- Implement only the approved `/companies` design; do not redesign other routes in the same patch.
- Preserve the existing API contract, session guard, idempotency behavior, row navigation, sorting, and pagination.
- Keep all color, radius, and shadow values on approved theme tokens; use no decorative icon backgrounds or new icon package.
- Keep the application navigation outside the main landmark and provide a keyboard skip link.
- Cover loading, populated, empty, load failure, create pending/failure, post-create refresh failure, and pagination states in the frontend tests.
- Link field-level validation to the company name input and focus it when validation fails. Maintain keyboard access, focus visibility, reduced-motion behavior, readable contrast, and responsive layouts.

## 7. Visual closure and rollout

For this page after implementation, capture Playwright screenshots at desktop (1440×900) and mobile (390×844), inspect them against `DESIGN.md`, and run the installed `web-design-guidelines` review against the changed frontend files. Check list wrapping, content width, button and input targets, visible focus, and loading/empty/error/pagination states. Inspect the Git diff and keep the CSS token conformance test passing. Do not include account credentials or sensitive company data in screenshots or reports.

## 8. Implementation and visual review

- Reworked only `/companies`, preserving the existing API, sorting, cursor pagination, and company creation idempotency behavior.
- Added a skip link and separated the application bar from the main landmark; linked and focused field validation; clarified the count and error copy without exposing a “Try again” control or phrase.
- Reused the approved theme tokens and shared form/button/list styles. The list handles long company names without horizontal overflow.
- Captured `artifacts/ui-review/companies-desktop.png` (1440×900) and `artifacts/ui-review/companies-mobile.png` (390×844) with an isolated authenticated session and an empty API response. No customer data was read or placed in screenshots. The empty-state renders with no horizontal overflow (document width equals viewport width) and no browser console errors.
- Frontend verification: 41 tests pass, typecheck passes, production build passes, repository lint passes, and `git diff --check` passes. The design-token conformance test passes within the frontend test suite.
- `web-design-guidelines` review found and led to fixes for the missing skip link/main landmark structure, retry wording in errors, and overlong company-name wrapping.
- The existing load-more cursor remains in component state, as required to preserve the current append behavior. Deep-linking a partially loaded company list would require a separate pagination behavior change.

Roll out the same two-pass approval flow page by page: company detail and contacts; administrator user management; sign-in and first-run setup; then the public health page. Each page gets its own phase 1 layout/copy/state proposal, product owner approval, phase 2 implementation, and visual closure.
