# Company Contact Refresh Simplification Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make a successful contact create reset the server-paginated list to a fresh first page while keeping the new contact visible until normal pagination reaches it.

**Architecture:** Keep the existing POST and keyset API. After the POST succeeds, fetch one fresh first page and replace the visible page window and cursor together. Reuse the “Recently added” section when the contact is not on that page; do not reconcile old and new cursor windows.

**Tech Stack:** React 19, TypeScript, Vitest, React Testing Library, existing company API.

**Spec:** `docs/superpowers/specs/2026-12-06-pr32-review-follow-up-design.md`

## Global Constraints

- Preserve API ordering by `name`, then ID.
- After creation, fetch one fresh first page and replace the list and cursor atomically.
- Keep a saved contact in “Recently added” unless a returned page includes it.
- Do not add a generic retry or “Try again” action.
- Do not change the backend API, database ordering, or authentication behavior.

## Review Focus

- A create from a previously loaded later page must start future pagination from a fresh first-page cursor.
- A contact outside page one must stay visible in “Recently added” until normal pagination returns it.
- A page-one refresh failure must preserve the saved contact and keep pagination and refresh errors separate.
- An in-flight pagination response must not overwrite a post-create first-page response.
- Navigating away during refresh must not cause later state updates or further page reads.

---

### Task 1: Reset the contacts window after creation

**Files:**
- Modify: `frontend/src/main.crm.test.tsx`
- Modify: `frontend/src/companies/CompanyDetailPage.tsx`
- Modify: `docs/superpowers/specs/2026-12-06-company-detail-page-redesign.md`
- Update screenshots: `artifacts/ui-review/company-detail-recently-added-desktop.png` and `artifacts/ui-review/company-detail-recently-added-mobile.png`

**Interfaces:**
- Reuse `getCompany(companyId)` for the fresh first page and its `nextCursor`.
- Keep `createContact(companyId, input, idempotencyKey)` unchanged.
- Keep `CompanyDetail.nextCursor` as the cursor used by “Load more contacts.”

- [x] **Step 1: Add failing regression coverage**

Add `resets the loaded contact pages and reaches a created contact through new pagination`. Seed contacts named A, B, C, D, F, G, and H with `contactPageSize: 2`; load the first three pages, then create E (which sorts after the first two pages but before the old cursor). Assert the post-save request omits `cursor`, only A and B remain in the ordered list, and E appears in “Recently added.” Paginate from the new cursor through page three and assert E appears once in API order and leaves “Recently added.”

Add `ignores an in-flight old-cursor response after a create resets the list`. Hold one load-more response, complete a create and first-page refresh, then release the stale response. Assert it does not replace the fresh window or cursor; a new load-more request still returns the next page.

Add `does not update the new company after the first-page refresh completes`. Hold the post-save first-page response, navigate to another company, then release it and assert the other company remains displayed with no stale contact update.

Add `removes earlier saved contacts from Recently added after overlapping creates`. Hold the first save's refresh, save a second contact that sorts after page one, then assert the second first-page response removes the first contact from `Recently added` while keeping the second contact there. Release the stale first refresh and confirm the first contact is still listed once.

- [x] **Step 2: Verify the regression tests fail**

Run: `pnpm --filter @lab/frontend exec vitest run src/main.crm.test.tsx -t "resets the loaded contact pages|ignores an in-flight old-cursor response|does not update the new company"`

Expected: the reset test fails because the current implementation keeps the old six-row window and cursor after rejecting the bounded refresh, so E cannot be reached by its next page. Race and unmount cases remain as regression checks even if the current implementation already passes them.

- [x] **Step 3: Simplify post-save refresh**

In `CompanyDetailPage.tsx`, replace the two-page `loadContactWindow` reconciliation with one fresh `getCompany(companyId)` request. On success, atomically update `detailRef`, displayed detail, and `nextCursor`; remove the saved ID from “Recently added” only if the returned page includes it. Preserve immediate form unlock, current request-generation guards, refresh error handling, and unmount protection. Remove only refresh state/refs that are no longer needed.

- [x] **Step 4: Verify the contact regression and existing page tests**

Run: `pnpm --filter @lab/frontend exec vitest run src/main.crm.test.tsx -t "resets the loaded contact pages|ignores an in-flight old-cursor response|does not update the new company"`

Expected: all three tests pass, including first-page reset, fresh cursor pagination, stale-response rejection, and route isolation.

- [x] **Step 5: Update the company-detail spec and screenshots**

Replace the old two-page visible-window preservation criterion and verification record with the approved one-page reset behavior. Capture the after-create state on desktop at 1440×900 and mobile at 390×844 using deterministic QA data after loading later pages and then creating a contact. Inspect the screenshot for the first-page window, Recently added section, correct ordering, no horizontal overflow, and no console/API failures.

- [x] **Step 6: Run task verification**

Run: `pnpm --filter @lab/frontend test`, `pnpm --filter @lab/frontend typecheck`, `pnpm --filter @lab/frontend build`, `pnpm lint`, and `git diff --check`.

Expected: all frontend tests pass; typecheck, build, lint, and diff check exit 0. Update the PR description with the refreshed screenshots before pushing.

- [ ] **Step 7: Commit and push the contact fix**

Commit as `fix(ui): reset contact pagination after create` and push the existing `codex/ui-redesign` branch so PR #32 receives the fix and screenshots.
