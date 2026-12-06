# Authentication, Administration, and Health Page Redesign

## Intent

Refresh the remaining application surfaces as one approved batch, using the existing project design system. The goal is a consistent, quiet working interface across authentication, first-run setup, account management, and public health without changing how these flows work.

## Scope

| Route or state | Existing surface | Redesign scope |
| --- | --- | --- |
| `/` and `/login` | Shared login/account component | Sign-in form, session checking/unavailable states, signed-in account view, and sign-out feedback. |
| `/setup` and SetupGate states | First administrator form plus the route gate | Setup-required form, checking, unavailable, already-completed, and completion routing states. |
| `/admin/users` | Administrator-only account lifecycle | User list, create/edit form, role and status actions, loading/error/empty states, and access denial. |
| `/health` | Public service status | Checking, healthy, and unavailable states. Keep it reachable without authentication. |

The catch-all route only redirects to `/`; it is not an independent page. The existing Companies list and company detail remain behaviorally unchanged, but their workspace header will adopt the new shared navigation component so authenticated routes stay consistent.

## Approaches

1. **One coordinated batch (selected):** Approve and implement the remaining surfaces together, with code and verification split into three coherent slices: sign-in/setup, account administration, and health. Reuse one authenticated workspace header across account, companies, and administration routes. This follows the product owner's request to finish the remaining pages in one pass and keeps the navigation and visual language consistent.
2. **Two approval batches:** Complete login/setup first, then administration and health. This shortens each review but repeats the visual review and leaves the application inconsistent between batches.

## Design rules

- Follow the root `DESIGN.md`, Tailwind CSS v4 semantic tokens, flat working surfaces, English copy, and the native system sans-serif stack.
- Use the approved 30–34px page-title scale, 20–22px section-heading scale, 16px body text, and the 4px spacing scale.
- Keep the content left-aligned and task-first. Use the teal accent for the active navigation and the single primary action on each screen.
- Do not add decorative cards, gradient effects, emoji, gratuitous icons, or fabricated product data.
- Do not expose generic `Try again` or `Retry` wording or controls. Keep normal task actions under their existing labels. For state-check failures, direct the visitor to refresh the page.
- Keep existing API routes, authentication/authorization checks, password handling, CSRF behavior, session behavior, user lifecycle actions, and health polling unchanged.

## Page direction

### Sign-in and account

Use a compact public form layout with a 32px system-sans heading, visible labels above the email and password fields, a short factual instruction, and one `Sign in` action. Keep session checking and sign-in errors adjacent to the form. For an authenticated user, use the shared workspace header and a restrained account section showing the real display name and email, plus the existing navigation and `Sign out` action.

Use these recovery messages:

- Session check: `We couldn't check your session. Refresh the page to check your account status.`
- Sign-in request: `Sign in could not be completed. Check your connection or refresh the page.`
- Sign-out request: `Sign out could not be completed. Refresh the page to check your account status.`
- Invalid credentials retain the existing generic `Email or password is incorrect.` copy.

### First-run setup

Use the same typographic and form treatment as sign-in, with `Create the first administrator` as the title and one primary action. Preserve the name, email, and password rules, pending state, conflict handling, and redirect after setup. Remove the standalone `Try again` control from SetupGate; keep a clear refresh instruction on its unavailable state.

Use these messages:

- Setup check: `We couldn't check whether workspace setup is required. Refresh the page before continuing.`
- Setup submission: `Setup could not be completed. Check the details you entered.`

### Administrator users

Use the shared authenticated workspace header, a compact page title and description, an account count, one `Create user` primary action, and a flat data table. Keep create/edit controls in one restrained form region with the existing `Create account`, `Save changes`, and `Cancel` actions. Preserve role labels, active/deactivated status, and created/updated timestamps.

At narrow widths, reflow each table record into a labeled stacked row so account values and actions stay readable without page-wide horizontal scrolling. Preserve table semantics and accessible names. Keep non-admin direct access denied; the API remains the security boundary.

Use these messages:

- List load: `Users could not be loaded. Refresh the page to reload the user list.`
- Save failure: `User changes could not be saved. Check the details and use the form action to submit the changes.`
- Status failure: `User status could not be changed. Refresh the user list to confirm the current status.`
- Keep the existing factual empty-state copy and count derived from API data.

### Public health

Keep `/health` public and preserve its single `/api/health` request. Use a compact public brand header, a 32px system-sans `System health` heading, and one flat status row with a labeled dot, status text, and its existing factual description. Do not add retry controls, timestamps, uptime claims, or other data the API does not supply.

## Reuse and implementation boundaries

- Create a small `WorkspaceHeader` that renders the product name, `Companies`, `Account`, and an admin-only `Manage users` link. It accepts the current section so the active link is marked consistently. Reuse it on Companies, Company detail, the signed-in account view, and Admin users.
- Keep the login, setup, and admin forms page-specific; they have different data and security behavior. Reuse the existing shared auth form/button classes and theme tokens where they fit.
- Do not add dependencies or change backend, API, database, deployment, or routing contracts.
- Keep all customer-facing copy in English. Do not capture real accounts or secrets in visual artifacts.

## Acceptance criteria

- All four remaining page surfaces use the documented system sans-serif, typography scale, theme tokens, flat layout, and teal action discipline.
- The workspace header is shared across signed-in routes and exposes `Manage users` only to administrators.
- No customer-facing `Try again`/`Retry` copy or separate retry control remains in the redesigned auth, setup, or admin flows.
- Authentication, setup completion/conflict routing, admin authorization, account create/edit/status actions, and health polling retain their existing behavior and API contracts.
- Loading, unavailable/error, empty, populated, and pending states remain visible and accessible.
- At 390px, sign-in, setup, admin records, and health fit without horizontal page overflow; at 1440px each layout remains compact and legible.
- Add or update focused frontend tests for changed copy, route states, shared navigation, authorization visibility, mobile record labeling, and preserved behavior.
- Capture sanitized Playwright screenshots of all four page surfaces at desktop and mobile sizes; manually review against `DESIGN.md` and `web-design-guidelines`.
- Update this record and Issue #30 with screenshot paths and actual verification results. Do not commit, push, merge, or deploy without authorization.

## Assumptions and risks

- This batch preserves the currently implemented controls and information. It changes presentation and generic error wording, but does not add filters, pagination, password reset, or account capabilities.
- The admin table has six fields and two row actions, so the mobile stacked presentation needs careful label and focus review.
- The unavailable session/setup states currently have in-page recheck buttons. Removing them is intentional and follows the product owner's preference against customer-facing retry actions; the copy directs visitors to refresh.
- The accepted company pages gain an admin-only navigation link when the current user is an administrator. Their content order, form behavior, and API behavior remain unchanged.

## Implementation and visual review

- The shared workspace header is used by Companies, company detail, signed-in account, and Manage users. Its skip link targets each route's main content. Route-specific browser titles identify sign-in, account, setup, company list/detail, administration, and health; the admin title follows session-checking and unavailable states.
- The admin table retains semantic table markup and uses mobile field labels with grouped identity and action content. Desktop and mobile review found no horizontal page overflow.
- When the user list cannot load, the error replaces the list state; the page does not show a zero count or an empty-state message.
- Playwright used isolated, deterministic records (`QA Admin`, `QA Member`, and `example.test` addresses). The run reported no JavaScript errors, unexpected API requests, or unexpected console errors; the signed-out session fixture intentionally returns HTTP 401 from `/api/auth/me`.
- Overview screenshots: `artifacts/ui-review/desktop-overview.png` and `artifacts/ui-review/mobile-overview.png`.
- New page screenshots: `artifacts/ui-review/login-{desktop,mobile}.png`, `account-{desktop,mobile}.png`, `setup-{desktop,mobile}.png`, `admin-users-{desktop,mobile}.png`, and `health-{desktop,mobile}.png`.
- Admin list-load error screenshots: `artifacts/ui-review/admin-users-load-error-{desktop,mobile}.png`.
- Administrator form screenshots: `artifacts/ui-review/admin-users-form-{desktop,mobile}.png`, with full-page captures at `admin-users-form-{desktop,mobile}-full.png`.
- Verification: `pnpm --filter @lab/frontend test` (64 tests across 6 files), `pnpm typecheck`, `pnpm --filter @lab/frontend build`, `pnpm lint`, and `git diff --check` all pass.
