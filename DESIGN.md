---
name: Quality Engineering Lab
version: 1
description: A precise, light-first workbench for quality engineering and CRM workflows.
---

# Quality Engineering Lab Design System

## 1. Visual Theme and Atmosphere

Design the product as a working engineering instrument: clear, deliberate, and dependable. Use a cool neutral canvas, strong text contrast, thin rules, and one saturated blue-green accent. Create character through information hierarchy and alignment, not decorative effects.

This is a set of task pages, not a marketing site. Use a compact top application bar for product identity, route navigation, and account actions. Start each route with a clear page title and its primary task. Present company, contact, and user records in readable working views, not promotional card grids.

The visual reference is the [IBM analysis in VoltAgent/awesome-design-md](https://github.com/VoltAgent/awesome-design-md/blob/main/design-md/ibm/DESIGN.md), licensed under MIT. This project adapts its flat surfaces, hairline dividers, compact spacing grid, and single-accent discipline. The source analyzes IBM marketing pages and does not cover application tables or form error states; those rules are defined for this product below. This is not an IBM or Carbon implementation. Do not use IBM marks, logos, proprietary fonts, or marketing copy.

## 2. Color Palette and Roles

Use semantic colors consistently across routes and states.

| Token | Value | Role |
| --- | --- | --- |
| `--color-brand` | `#006C66` | Primary actions, active navigation, links, focus outline |
| `--color-brand-hover` | `#005852` | Hovered primary actions and links |
| `--color-brand-pressed` | `#004844` | Pressed primary actions |
| `--color-brand-soft` | `#E5F3F1` | Selected rows and subtle active surfaces |
| `--color-ink` | `#182324` | Main text and headings |
| `--color-ink-muted` | `#536264` | Supporting text |
| `--color-ink-subtle` | `#667678` | Secondary metadata; use sparingly |
| `--color-canvas` | `#F7F8F8` | Page background |
| `--color-surface` | `#FFFFFF` | Forms, menus, and primary content surface |
| `--color-surface-muted` | `#EEF1F1` | Quiet secondary regions |
| `--color-hairline` | `#CDD6D6` | Dividers and control borders |
| `--color-hairline-strong` | `#9AA9AA` | Emphasized boundaries |
| `--color-success` | `#246A45` | Successful operation status |
| `--color-warning` | `#805600` | Warnings needing attention |
| `--color-danger` | `#A12C24` | Errors and destructive actions |
| `--color-info` | `#245C8A` | Informational status |

The brand accent evolves the existing forest green into a clearer signal teal. Use it for interactive emphasis, not for large decorative fields. Status colors are reserved for status and feedback; pair color with text or an icon so color alone never carries meaning.

## 3. Typography Rules

Use the native system sans-serif stack for interface text and a native monospace stack only for identifiers, timestamps, and technical values. Do not add a font dependency for this refresh.

| Role | Size and line height | Weight |
| --- | --- | --- |
| Page title | 30–34px, 1.2 | 600 |
| Section heading | 20–22px, 1.3 | 600 |
| Body and form values | 16px, 1.5 | 400 |
| Table values | 14–16px, 1.45 | 400 |
| Labels and controls | 14–16px, 1.4 | 500–600 |
| Supporting metadata | 13–14px, 1.4 | 400–500 |

Keep prose left-aligned. Use sentence case. Avoid oversized light-weight display headlines, all-caps eyebrows, compressed tracking, and long centered paragraphs.

## 4. Component Styling

### Buttons and links

- Give each page one visually primary action. Use a solid brand fill and white text for it; use a flat bordered or text treatment for secondary actions.
- Use compact rectangular controls with a 3px radius. Avoid pill buttons and decorative arrow suffixes.
- Controls are at least 44px high and preferably 48px on touch layouts. Pending and disabled states remain legible and explain their state in text.
- Keep links recognizable. Icon-only controls require an accessible name.

### Forms

- Place visible labels above controls and associate hints with inputs using `aria-describedby` when appropriate.
- Use white surfaces, 1px hairline borders, and a 3px radius. Focus uses a 2px brand outline with a 2px offset.
- Show validation and request errors beside the relevant form or field, using plain actionable language.
- Distinguish required, optional, pending, success, and error states without relying on color alone.

### Tables and record lists

- Use flat working surfaces with clear column headings and thin horizontal row rules. Do not wrap every record in its own rounded card.
- Align text columns left and numeric counts right. Put row actions in a predictable final column or accessible action menu.
- Preserve semantic table markup. On narrow screens, reflow records into labeled stacked rows rather than forcing page-wide horizontal scrolling.
- Keep loading, empty, and request-error states in the list region and state the next useful action.

### Navigation and surfaces

- Use a compact top bar. Mark the current route with text weight and a subtle brand indicator, not a large filled tile.
- Separate sections with spacing and hairlines. Use a tinted surface only when it clarifies grouping.
- Reserve restrained shadows for overlapping dialogs and menus. Keep ordinary panels and rows flat.

## 5. Layout Principles

- Use a 4px spacing scale: 4, 8, 12, 16, 24, 32, and 48px.
- Keep the main working area near 1200px maximum width; tables may use the available width inside it.
- Align page titles, forms, tables, and messages to one content edge.
- Put the primary task near the top. Avoid dashboard hero panels, decorative banners, and symmetrical feature-card grids.
- Use whitespace to separate tasks without pushing useful content below the first viewport without a product reason.

## 6. Depth and Elevation

Create hierarchy with typography, spacing, surface tone, and 1px dividers. Do not use shadows to elevate ordinary cards. A subtle shadow is appropriate only for a surface that overlaps page content.

## 7. Do's and Don'ts

### Do

- Ground the interface in actual company, contact, and user tasks.
- Use semantic CSS custom properties for colors, radii, spacing, and focus styles.
- Preserve keyboard access, visible focus, readable contrast, and reduced-motion preferences.
- Write concise copy that describes what the user can do or what happened.

### Don't

- Do not use gradients, glows, blur, glass effects, or decorative animation.
- Do not use a centered hero followed by three equal cards.
- Do not decorate every section with a rounded card, icon tile, or shadow.
- Do not add emoji or icons that do not communicate an action or state.
- Do not invent customer names, metrics, testimonials, or product capabilities.
- Do not use low-contrast gray for essential text or convey state through color alone.
- Do not copy IBM branding, Carbon logos, proprietary fonts, or another product's copy.

## 8. Responsive Behavior

Use content-driven changes at these starting points and adjust when real content requires it.

| Viewport | Behavior |
| --- | --- |
| 960px and wider | Full top navigation; use two-column forms only when they remain easy to scan |
| 640–959px | Reduce gutters; keep the primary action visible; allow navigation to wrap or collapse |
| Below 640px | Collapse navigation into an accessible menu; stack fields; reflow tables into labeled rows |

Maintain 44px minimum touch targets, 16px body text where possible, wrap long names and email addresses, and prevent viewport overflow. Respect `prefers-reduced-motion` and avoid nonessential motion.

## 9. Agent Prompt Guide

Before a substantial UI change, summarize the user task, information hierarchy, reused components, copy, and loading, empty, error, and populated states. Wait for the product owner's approval before changing the interface. Then:

1. Follow this file and the existing architecture in `ARCHITECTURE.md`.
2. Reuse React, Vite, and plain CSS. Do not add Tailwind, a component library, fonts, icons, or animation packages without an approved need.
3. Use semantic CSS custom properties instead of one-off visual values.
4. Preserve authentication, authorization, same-origin `/api` routing, and existing behavior.
5. Compare desktop and mobile browser output with this file and inspect the Git diff for style drift.

## Reference License

The IBM reference is from [VoltAgent/awesome-design-md](https://github.com/VoltAgent/awesome-design-md/blob/main/design-md/ibm/DESIGN.md). The reference collection is licensed under MIT. Its required copyright and permission notice is preserved in [the accompanying license notice](docs/licenses/voltagent-awesome-design-md-MIT.txt).
