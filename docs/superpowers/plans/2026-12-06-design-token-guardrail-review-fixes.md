# Design Token Guardrail Review Fixes Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Close the reported CSS and JSX gaps in the Tailwind design-token conformance check without adding a parser dependency.

**Architecture:** Extend the existing Vitest source scanner and its synthetic fixtures. Scan declarations regardless of line layout, include named colors and modern color functions in color-valued properties, and inspect color-related JSX inline-style values.

**Tech Stack:** TypeScript, Vitest, Tailwind CSS 4.3.5.

**Spec:** `docs/superpowers/specs/2026-12-06-pr32-review-follow-up-design.md`

## Global Constraints

- Keep the `@theme static` semantic tokens as the only source for literal colors, radii, and shadows.
- Allow approved `var(--color-*)`, `var(--radius-*)`, and `var(--shadow-*)` references.
- Do not add dependencies or change runtime styling behavior.
- Preserve the existing reset of Tailwind color, radius, and shadow utility namespaces.

## Review Focus

- Bare named colors such as `color: red` must fail while semantic token references pass.
- Modern CSS color functions such as `color(display-p3 …)` must fail outside the theme.
- Same-line `text-shadow` and `-webkit-box-shadow` declarations must be detected.
- Literal color values in JSX inline style props must fail.
- Existing valid component CSS, token declarations, and semantic Tailwind utilities must remain valid.

---

### Task 1: Add failing guardrail fixtures and checks

**Files:**
- Modify: `frontend/src/design-tokens.test.ts`

**Interfaces:**
- Keep `findTokenDeclarationViolations(source)` for radius and shadow declarations.
- Add `findLiteralColorViolations(source, sourceType)` for CSS declarations and TSX inline-style color properties.
- Keep `readTsxFiles(directory)` for scanning actual TSX source.

- [x] **Step 1: Add regression fixtures**

Add CSS fixtures for named colors, modern color functions, border and outline shorthands, custom-property literals, `var()` fallbacks, comments, same-line `text-shadow`, and same-line `-webkit-box-shadow`; add matching approved token fixtures. Add TSX fixtures for literal colors in color/background properties, spaced style-object braces, and static template literals, plus an approved semantic token reference.

- [x] **Step 2: Verify the new fixtures fail against the current scanner**

Run: `pnpm --filter @lab/frontend exec vitest run src/design-tokens.test.ts`

Expected: the new forbidden fixtures are not reported by the current scanner, demonstrating the bypasses; existing tests remain unchanged.

- [x] **Step 3: Extend the existing scanner**

Update `frontend/src/design-tokens.test.ts` so `findLiteralColorViolations(source, sourceType)` checks CSS color-valued declarations and JSX inline-style color properties. Extend `findTokenDeclarationViolations(source)` to detect `text-shadow` and `-webkit-box-shadow` declarations in any layout. Reject named colors, modern color functions, and literal inline-style color values outside the theme; keep approved theme variable references valid and add no dependencies.

- [x] **Step 4: Verify all guardrail cases pass**

Run: `pnpm --filter @lab/frontend exec vitest run src/design-tokens.test.ts`

Expected: all forbidden fixtures are reported, approved semantic token fixtures pass, and the repository TSX/CSS scan reports no violations.

- [x] **Step 5: Run workspace verification**

Run: `pnpm --filter @lab/frontend test`, `pnpm --filter @lab/frontend typecheck`, `pnpm --filter @lab/frontend build`, `pnpm lint`, and `git diff --check`.

Expected: all checks exit 0. The CI Compose and merge-gate workflow must pass on the pushed PR head before merge.

- [ ] **Step 6: Commit and push the guardrail fix**

Commit as `test(ui): close design token guardrail gaps` and push the existing `codex/ui-redesign` branch. Wait for the updated CI and merge gate before merging PR #32.
