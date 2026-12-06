# AI Assisted UI Redesign Research

## Purpose

This note captures the supplied article, “Zero design experience and still build a polished interface: engineering practices for AI coded interfaces in 2026,” and adapts its recommendations to Quality Engineering Lab. The article’s central claim is that vague requests such as “modern” or “premium” tend to produce familiar, generic interface patterns. It recommends turning visual taste into explicit project rules and checking those rules against the browser output.

## Recommended workflow

### 1. Anchor the visual direction

Choose one or two references that fit the product and translate their useful principles into a maintained `DESIGN.md`. The article recommends documenting visual tone, semantic colors, typography, spacing, component states, surfaces, responsive behavior, and explicit do and do not rules. It favors borrowing hierarchy and proportions over copying a brand’s name, logo, illustrations, or copy.

For this project, the visual direction should be chosen from the real Quality Engineering Lab workflows. The design file should describe original tokens and reusable interface rules rather than reproduce another product’s branding.

### 2. Give the coding agent scoped design rules

The article recommends a small, task-relevant design skill or instruction set so the agent follows the selected direction consistently. It cautions against stacking tools whose rules conflict and calls out the supply-chain risk of unreviewed third-party skills.

For this repository, `AGENTS.md` and a project-owned `DESIGN.md` are the first constraints to consider. Any external skill or executable tool should be reviewed for source, scope, maintenance, and licensing before adoption.

### 3. Reuse suitable components and define visual primitives

The article favors composing well-made components over repeatedly writing complex controls from scratch. It also recommends deliberate font roles, readable type hierarchy, sufficient contrast, functional icons, restrained motion, and truthful product copy. It warns against generic gradients, uniform card grids, decorative icons, excessive shadows or blur, invented metrics, and motion without a user purpose.

Quality Engineering Lab currently uses React, Vite, and a shared plain CSS file; it does not use Tailwind or a component library. Therefore the relevant first step is to define and use semantic CSS custom properties and consistent component patterns. Tailwind-specific namespace resets, shadcn/ui, icon packages, and animation libraries are not prerequisites and should only be considered if the selected design demonstrates a concrete need.

### 4. Inspect rendered pages and iterate

The article recommends a browser feedback loop: capture representative desktop and mobile views, inspect layout, hierarchy, wrapping, contrast, and responsive behavior, then make focused corrections. It distinguishes browser automation for repeatable interactions and viewport checks from deeper browser diagnostics for rendering or performance issues.

For this project, visual review should include the existing sign-in and first-run setup flows, companies list and detail, administrator user management, and public health page. Review should cover meaningful loading, empty, error, and populated states while preserving authentication and API behavior. Any automated browser evidence should follow the repository’s existing system-test boundaries and avoid exposing credentials or session data.

### Use a two-pass review before building a page

The article’s practical prompt asks the agent to first return the information hierarchy, layout, reusable components, real copy, and proposed theme variables without writing page code. After the product owner approves that direction, implementation can begin. Its short first-run checklist follows the same order: choose a visual reference, establish style constraints, review any optional design or QA skills before use, adopt component or icon tools only when they help the page, implement one core page, then inspect desktop and mobile browser output and the diff. The stated minute estimates are illustrative rather than a project commitment.

The browser loop uses Playwright for repeatable flows and viewport checks; browser developer tools are a separate option when a rendering or performance problem needs diagnosis. The article also recommends limiting visual output to the parts of a page under review and checking that style values continue to come from shared design tokens.

## Project-specific constraints

- Keep the frontend as a consumer of the backend API; this work should not move data access into the browser or change same-origin `/api` routing.
- Preserve sign-in, first-run setup, authorization, company/contact creation, pagination, and administration behavior.
- Use actual product content and real application data; do not add fabricated statistics or marketing filler.
- Treat accessibility, keyboard focus, responsive layouts, readable text, and reduced-motion preferences as design requirements.
- Prefer the smallest design system that fits the current React and CSS stack. Do not introduce a framework or component dependency without an approved need.

## Evidence limits

This note summarizes the supplied article, not an independent fact check. Its tool release dates, feature availability, popularity counts, pricing, plan quotas, package status, and comparative claims are time-sensitive and lack citations in the pasted text. They are not treated as verified project requirements. Verify any such claim against current primary documentation before adopting a named tool or dependency.

## Source

User-supplied pasted text: “Zero design experience and still build a polished interface: engineering practices for AI coded interfaces in 2026.” Captured on 2026-12-06.
