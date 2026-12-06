# PR #32 Review Follow-up Design

**Status:** Approved by the product owner on 2026-12-06.

**Related work:** [Issue #30](https://github.com/benyue1978/quality-engineering-lab/issues/30), [company detail redesign](2026-12-06-company-detail-page-redesign.md), and [Tailwind v4 guardrails plan](../plans/2026-12-06-tailwind-v4-css-guardrails.md).

## Intent

Resolve the remaining internal-review findings on PR #32 with a simpler contact-list refresh and stronger regression coverage for design-token escapes.

## Goals and non-goals

- Keep contact creation responsive and preserve the server's `name, id` ordering and cursor pagination.
- Keep a saved contact visible immediately, including when it is outside the first page.
- Keep the post-save foreground refresh to one API request and avoid losing a contact behind a stale cursor.
- Make the existing design-token guardrail tests reject the reported named-color, modern color-function, same-line shadow, and inline JSX style bypasses.
- Do not change backend APIs, database ordering, contact records, authentication, or add a new UI library or parser dependency.
- Do not add a customer-facing generic retry or “Try again” action.

## Approaches

### Contact list

1. **Reset to page one after save — selected by the product owner.** Fetch the first page once, replace the loaded window and cursor together, and keep the saved contact in “Recently added” unless the returned page includes it. Normal pagination starts from this fresh cursor and can reach the saved contact. This discards the currently expanded page window, but preserves all records on the server and avoids stitching cursor windows.
2. **Preserve the loaded window and reconcile cursors.** Retain all loaded rows while merging refreshed pages and a new cursor. This better preserves the user's current scroll position, but requires reconciling concurrent inserts and page boundaries and can skip, duplicate, or reorder rows.

The first approach is chosen because this API uses keyset pagination ordered by `(name, id)`, so a new contact can land before or after the current cursor. Resetting creates one consistent server window.

### Design-token guardrail

1. **Extend the existing source guardrail — recommended implementation.** Add focused declaration and TSX fixtures for the reported bypasses and extend the current checks without adding dependencies. This matches the existing static conformance test and keeps the change narrow.
2. **Add a CSS/TSX parser dependency.** Parse styles and inline JSX styles structurally. This can support broader syntax, but adds a dependency and migration scope for a small set of known gaps.

The first approach is selected as the narrowest fit. Tests must cover the reported bypass forms and keep approved semantic tokens valid.

## Behavior and constraints

- After a successful POST, re-enable the form immediately and show the returned contact in the first page if present; otherwise show it in “Recently added.”
- Fetch one fresh first page and replace the list and `nextCursor` atomically. Never keep the old cursor after replacing the list window.
- On every successful refresh, remove all returned page IDs from `Recently added`, then keep the current saved contact there only if it is absent from that page.
- If a later page includes the saved contact, remove it from “Recently added” and render it in API order.
- If refreshing the first page fails, keep the saved contact visible in “Recently added,” keep the pagination error separate, and use plain guidance already established in the company-detail spec; do not add a retry button.
- Keep existing in-flight request guards so stale pagination cannot overwrite the new first-page window, and stop updates after unmount.
- Extend token tests to reject the review's examples (`color: red`, modern color functions, same-line text-shadow, and literal color values in JSX style props) while allowing approved `var(--color-*)`, `var(--radius-*)`, and `var(--shadow-*)` references.

## Acceptance and verification

- Add regression tests for resetting after multiple pages are loaded, maintaining “Recently added” when the new item is outside page one, moving it into the ordered list through normal pagination, and keeping consecutive saves unique across overlapping refreshes.
- Add guardrail tests for named colors, modern color functions, same-line shadow declarations, and inline JSX style literals.
- Update the company-detail spec with the chosen refresh behavior, actual test results, and screenshots after implementation.
- Run the relevant frontend tests, typecheck, build, lint, `git diff --check`, and the repository's Compose integration path. Re-capture desktop and mobile screenshots for any changed UI state and update the PR body.

## Implementation record

- After contact creation, the page reads one fresh first page and replaces the list and cursor; a saved contact outside that page remains visible in `Recently added` until pagination reaches it.
- The guardrail tests now detect CSS named colors, modern color functions, JSX inline color literals, and same-line `text-shadow`/`-webkit-box-shadow` declarations without a parser dependency.
- On 2026-12-06, final verification passed: 69 frontend tests, full repository typecheck, frontend build, lint, `git diff --check`, and `pnpm test:compose`. Internal review findings were resolved, including an overlapping-save regression and scanner cases for shorthands, fallbacks, whitespace, template literals, and comments. Desktop (1440×900) and mobile (390×844) captures were inspected for overflow, console errors, refreshed cursor state, and the saved contact's placement.
