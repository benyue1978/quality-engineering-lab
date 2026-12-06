# Tailwind v4 CSS Guardrails Implementation Plan

> **For agentic workers:** Use this plan task by task. The product owner approved Tailwind CSS v4 for this phase.

**Goal:** Add a Tailwind v4 token system that removes default color, radius, box shadow, inset shadow, drop shadow, and text shadow utilities and keeps the existing UI styles tied to approved semantic tokens.

**Architecture:** Integrate Tailwind through its Vite plugin in the frontend workspace. Keep existing component selectors for this phase, use Tailwind theme variables as their design-token source, and omit Preflight so the framework does not reset existing headings, lists, forms, and margins. Add a Vitest conformance check for namespace resets and raw-value or arbitrary-utility escapes.

**Tech Stack:** React, Vite 7.3.8, Tailwind CSS 4.3.5, `@tailwindcss/vite` 4.3.5, Vitest.

---

## Requirements, assumptions, and risks

- Affected system paths: frontend CSS processing and static asset build only.
- Existing architectural requirement IDs: none. Workspace boundaries, browser/API routing, authorization, and runtime behavior do not change.
- Formal model: not applicable; this change adds no workspace edge, runtime route, state transition, or deployment topology.
- Assumption: existing React component classes remain in place while the design system and CSS guardrail are established.
- Risk: Tailwind Preflight would change global base styles. Import only `theme.css` and `utilities.css` to avoid that unrelated behavior change.
- Risk: Tailwind namespace resets prevent default theme utilities from being generated, but arbitrary CSS values can still bypass them. A source conformance test must reject literal color/radius/shadow values outside the theme and arbitrary theme utility values in TSX.

## Files

- Modify `frontend/package.json` and `pnpm-lock.yaml` to add the exact Vite integration packages.
- Modify `frontend/vite.config.ts` to register `@tailwindcss/vite`.
- Modify `frontend/src/styles.css` to import Tailwind theme/utilities without Preflight, define the semantic theme, and route existing CSS values through tokens.
- Create `frontend/src/design-tokens.test.ts` to enforce theme resets and prevent raw theme values or arbitrary color/radius/shadow utilities from bypassing the design system.
- Modify `DESIGN.md` and `ARCHITECTURE.md` to document the approved Tailwind v4 integration and token policy.

## Task 1: Add the design-token conformance check

**Files:** Create `frontend/src/design-tokens.test.ts`.

- [x] Read `frontend/src/styles.css` and assert its `@theme static` block resets the color, radius, and all shadow namespaces to `initial`.
- [x] Read `DESIGN.md` and assert its semantic color, radius, and shadow token values are present in the theme block.
- [x] Strip the theme block and reject hex/RGB/HSL/OKLCH literals, non-token radius/shadow declarations, and direct shadow effects in the remaining stylesheet.
- [x] Scan frontend TSX source and reject default palette utilities, default radius/shadow utilities, and arbitrary color/radius/shadow utilities.
- [x] Run `pnpm --filter @lab/frontend exec vitest run src/design-tokens.test.ts`; it failed before the implementation as expected and passed after the token system was added.

## Task 2: Integrate Tailwind v4 and migrate style tokens

**Files:** Modify `frontend/package.json`, `pnpm-lock.yaml`, `frontend/vite.config.ts`, and `frontend/src/styles.css`.

- [x] Install exact versions with `pnpm --filter @lab/frontend add -D tailwindcss@4.3.5 @tailwindcss/vite@4.3.5`.
- [x] Register `tailwindcss()` in the Vite plugin list.
- [x] Import `tailwindcss/theme.css` in the theme layer and `tailwindcss/utilities.css` in the utilities layer. Do not import Preflight in this phase.
- [x] Define `@theme static` with the namespace resets and tokens from `DESIGN.md`.
- [x] Keep current CSS component selectors in the components layer and replace their hard-coded colors and radii with `var(--color-*)` and `var(--radius-*)` references.
- [x] Run `pnpm --filter @lab/frontend exec vitest run src/design-tokens.test.ts` and confirm the conformance test passes.

## Task 3: Document the front-end styling decision

**Files:** Modify `DESIGN.md` and `ARCHITECTURE.md`.

- [x] Update the agent guide to use Tailwind v4 theme tokens with component CSS and prohibit arbitrary theme values.
- [x] Record Tailwind CSS v4 and the Vite plugin in the architecture's frontend decision. State that the default color, radius, and shadow namespaces are reset, and Preflight is omitted to preserve existing base styles.
- [x] Confirm the issue's implementation remains frontend-only and no API, database, or deployment route changed.

## Verification

- [x] `pnpm --filter @lab/frontend exec vitest run src/design-tokens.test.ts` — 5 tests passed.
- [x] `pnpm --filter @lab/frontend test` — 6 files and 39 tests passed.
- [x] `pnpm --filter @lab/frontend typecheck` — passed.
- [x] `pnpm --filter @lab/frontend build` — passed; Tailwind emitted the approved tokens and omitted default color/radius/shadow namespaces and Preflight.
- [x] `git diff --check` — passed.

Expected result: all targeted frontend checks pass; the build emits the approved tokens and no default color/radius/shadow theme; the working tree contains no changes outside the files listed above.
