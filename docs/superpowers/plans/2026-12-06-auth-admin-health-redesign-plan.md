# Authentication, Administration, and Health Redesign Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Redesign the remaining authentication, setup, administrator, and health screens as one consistent UI batch.

**Architecture:** Keep route ownership, API contracts, authentication and account behavior unchanged. Add a shared authenticated workspace header, then update each page's presentation and copy within the frontend workspace.

**Tech Stack:** React 19, React Router 7, TypeScript, Tailwind CSS v4 theme tokens, Vitest, React Testing Library, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-06-auth-admin-health-redesign.md`

## Global Constraints

- Follow `DESIGN.md`: system sans-serif, 30–34px page titles, 20–22px section headings, 16px body text, and a 4px spacing scale.
- Use existing semantic CSS variables and current frontend conventions; do not add dependencies or raw theme literals.
- Preserve `/api` calls, route guards, authorization, CSRF, session behavior, password rules, account operations, and public health polling.
- Do not add generic `Try again`/`Retry` copy or controls, decorative cards, gradients, emoji, or invented data.
- Do not commit, push, merge, or deploy. Preserve existing work in the shared redesign branch.

## Review Focus

- A non-admin opening `/admin/users` must remain denied and must not see an administrator navigation link.
- Setup completion and conflicting setup requests must retain their current redirect behavior and clear passwords.
- Removing retry controls from unavailable auth/setup states must leave a clear refresh instruction and must not reveal protected routes.
- Admin table reflow must label every value and action at 390px without page-wide horizontal overflow.
- Failed user mutations must not leave a false active/deactivated state or expose credentials.

---

### Task 1: Shared workspace header

**Files:**
- Create: `frontend/src/WorkspaceHeader.tsx`
- Modify: `frontend/src/companies/CompaniesPage.tsx`, `frontend/src/companies/CompanyDetailPage.tsx`, `frontend/src/LoginPage.tsx`, `frontend/src/AdminUsersPage.tsx`
- Test: `frontend/src/main.crm.test.tsx`

- [x] **Step 1: Add navigation tests**

Add authenticated-route integration tests for the Companies active marker, Account link, admin-only Manage users link, and omission of Manage users for regular users.

- [x] **Step 2: Run the focused tests and confirm missing component behavior**

Run: `pnpm --filter @lab/frontend exec vitest run src/main.crm.test.tsx -t "workspace navigation"`

- [x] **Step 3: Implement and adopt the shared header**

Implement `WorkspaceHeader({ activePage: 'companies' | 'company-detail' | 'account' | 'users' })`; use `useAuth()` to conditionally render Manage users. Replace duplicate company headers and use the component in signed-in account and admin views.

- [x] **Step 4: Verify header behavior and current routes**

Run the focused tests and `pnpm --filter @lab/frontend exec vitest run src/main.crm.test.tsx`.

### Task 2: Sign-in and signed-in account

**Files:**
- Modify: `frontend/src/LoginPage.tsx`, `frontend/src/LoginPage.test.tsx`, `frontend/src/styles.css`

- [x] **Step 1: Add tests for session-unavailable and mutation copy**

Assert the session-unavailable screen has the approved refresh instruction and no retry control; keep credential, pending, signed-in, sign-out, and error behavior covered.

- [x] **Step 2: Run `pnpm --filter @lab/frontend exec vitest run src/LoginPage.test.tsx` and confirm the new assertions fail**

- [x] **Step 3: Implement the sign-in and account layouts**

Use a compact left-aligned public form. Render signed-in account content inside the shared workspace shell; show actual display name/email and the existing Companies/admin/sign-out actions. Replace generic retry copy/control with the approved task-specific copy.

- [x] **Step 4: Run `pnpm --filter @lab/frontend exec vitest run src/LoginPage.test.tsx` (10 passed)**

### Task 3: First-run setup and gate states

**Files:**
- Modify: `frontend/src/SetupPage.tsx`, `frontend/src/setup/SetupGate.tsx`, `frontend/src/main.setup.test.tsx`, `frontend/src/styles.css`

- [x] **Step 1: Add tests for setup-check unavailability and setup error copy**

Assert unavailable setup directs visitors to refresh and has no retry button; preserve form validation, pending state, completion routing, conflict handling, and password clearing.

- [x] **Step 2: Run `pnpm --filter @lab/frontend exec vitest run src/main.setup.test.tsx` to verify the setup route and failure states**

- [x] **Step 3: Apply the sign-in form hierarchy to setup**

Use visible labels, system-sans title, a single primary Create administrator action, the approved setup error copy, and refresh instructions for gate failure. Preserve all setup API calls and redirects.

- [x] **Step 4: Run `pnpm --filter @lab/frontend exec vitest run src/main.setup.test.tsx` (5 passed)**

### Task 4: Administrator users page

**Files:**
- Modify: `frontend/src/AdminUsersPage.tsx`, `frontend/src/AdminUsersPage.test.tsx`, `frontend/src/styles.css`

- [x] **Step 1: Add tests for state-specific errors and mobile labels**

Keep authorization, CRUD/status transitions, loading, empty, pending, and error assertions. Add assertions for the approved no-retry copy and `data-label` text for every mobile record field.

- [x] **Step 2: Run `pnpm --filter @lab/frontend exec vitest run src/AdminUsersPage.test.tsx` to verify mobile labels and mutation failures**

- [x] **Step 3: Implement the admin layout and labeled responsive records**

Use the shared header, compact heading, factual count, single Create user action, and flat form/table layout. Reflow table records at the mobile breakpoint with readable labels and accessible focus while preserving the actual account data and operations. Use the approved error copy.

- [x] **Step 4: Run `pnpm --filter @lab/frontend exec vitest run src/AdminUsersPage.test.tsx` (6 passed)**

### Task 5: Public health page

**Files:**
- Modify: `frontend/src/HealthPage.tsx`, `frontend/src/HealthPage.test.tsx`, `frontend/src/styles.css`

- [x] **Step 1: Add design-contract assertions for heading, public health request, and status semantics**

- [x] **Step 2: Run `pnpm --filter @lab/frontend exec vitest run src/HealthPage.test.tsx` to verify status semantics and the public request**

- [x] **Step 3: Implement the compact, flat health status layout**

Use the system-sans title and truthful checking/healthy/unavailable descriptions; preserve the one public `/api/health` request and status dot paired with text.

- [x] **Step 4: Run `pnpm --filter @lab/frontend exec vitest run src/HealthPage.test.tsx` (4 passed)**

### Task 6: Visual closure and batch verification

**Files:**
- Update: `docs/superpowers/specs/2026-12-06-auth-admin-health-redesign.md`
- Update: Issue #30

- [x] **Step 1: Capture all four page surfaces at 1440×900 and 390×844**

Use deterministic sanitized API fixtures. Confirm sign-in, setup, signed-in account, administrator list/form, and public health render without horizontal page overflow or runtime errors. Do not capture credentials.

- [x] **Step 2: Review the final screenshots and changed files against `DESIGN.md` and `web-design-guidelines`**

Fix any in-scope finding; do not run the one-time Impeccable detector again during this batch.

- [x] **Step 3: Run final checks**

Run: `pnpm --filter @lab/frontend test`, `pnpm --filter @lab/frontend typecheck`, `pnpm --filter @lab/frontend build`, `pnpm lint`, and `git diff --check`.

- [x] **Step 4: Record screenshot paths and actual verification results in the spec and Issue #30**

Keep Issue #30 open for any remaining work. Do not commit or push.
