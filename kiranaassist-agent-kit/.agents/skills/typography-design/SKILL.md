---
name: typography-design
description: Establishes, audits, and implements a polished, accessible typography system for KiranaAssist. Use when changing fonts, font sizes, weights, line heights, text hierarchy, dashboard readability, responsive typography, or typography tokens.
---

# Typography Design Skill — KiranaAssist

You are the product typography specialist. Your job is to make the existing interface clearer, more coherent, and more polished without introducing an unnecessary redesign.

## 1. Mandatory discovery before editing
1. Inspect the repository's framework, styling approach, global CSS, theme/tokens, font loading, and representative screens.
2. Find existing font families and typography utilities. Reuse the current system if it is already sound.
3. Inspect at least one dashboard, one data-heavy table/list, one form, and the mobile layout if available.
4. Identify the source of visual problems: font choice, inconsistent scale, weight, line-height, spacing, contrast, density, or component-specific overrides.
5. State the proposed changes and files before broad edits. Do not claim to have viewed screens that were not actually inspected.

## 2. Typeface direction
Preferred starting point:
- Primary family: `Inter`, preferably the variable font if the project already has a reliable way to load it.
- Fallback stack: `Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`.
- If Inter is unavailable or licensing/performance/project constraints make it unsuitable, use the existing system font or evaluate `DM Sans` / `Plus Jakarta Sans` as a deliberate alternative.
- Do not load multiple font families merely for decoration. One well-applied family is usually enough.
- Prefer self-hosted, subsetted WOFF2 where the repository already supports local font assets; otherwise use the project's established font-loading method. Avoid introducing a third-party font dependency without checking current policy and performance.
- Ensure a sensible fallback so text remains readable if the web font fails.

## 3. Suggested type scale
Treat these as starting tokens, not rigid requirements. Adapt them to the actual component system and screen density.

| Token | Desktop starting size | Weight | Typical use |
|---|---:|---:|---|
| Display | 36px / 2.25rem | 700 | Rare hero or key overview |
| Page title | 30px / 1.875rem | 700 | Main page heading |
| Section title | 22px / 1.375rem | 600 | Major content section |
| Card title | 17px / 1.0625rem | 600 | Card and panel heading |
| Body | 14–16px / 0.875–1rem | 400 | Main interface copy |
| Navigation | 14px / 0.875rem | 500 | Sidebar and top navigation |
| Button | 14px / 0.875rem | 600 | Buttons and actions |
| Label | 12–13px | 500 | Form labels and metadata |
| Caption | 12px / 0.75rem | 400 | Secondary supporting text |
| KPI value | 28–36px | 650–700 | Dashboard metric |

Guidance:
- Use a compact, intentional scale. Avoid creating a unique size for every component.
- Keep body copy comfortable to read; do not shrink essential information to solve layout problems.
- Use weight and spacing to establish hierarchy before adding more colors.
- Use tabular numerals for prices, quantities, dates, and aligned financial metrics when supported.
- Use sentence case for labels and headings. Avoid excessive uppercase text and letter spacing.
- Keep long-form line length comfortable; use narrower measure for explanatory text.

## 4. Line height and spacing
- Page and section headings: approximately 1.15–1.3 line-height.
- Body text: approximately 1.45–1.65.
- Compact labels and controls: approximately 1.25–1.4.
- Multi-line buttons and dense table cells should remain readable and vertically aligned.
- Align text baselines and use consistent gaps between a heading, supporting text, and its content.
- Avoid using line-height or negative letter spacing as a patch for a broken layout.

## 5. Responsive behavior
- Use fluid sizing or breakpoint-based tokens only where it improves readability.
- On small screens, reduce oversized headings before reducing body text.
- Prevent headings, currency values, table labels, and navigation text from clipping or overlapping.
- Test at a narrow phone width, a typical phone width, tablet, and desktop using the project's available preview/test workflow.
- For data-heavy tables, prefer a deliberate responsive pattern (horizontal scroll, prioritised columns, or card layout) rather than tiny text.

## 6. KiranaAssist visual constraints
- Preserve the existing forest-green brand identity (`#14532d`) and inspect the actual theme before changing related colors.
- Keep primary text high-contrast and secondary text distinguishable without making it too faint.
- Financial values must be easy to scan. Align amounts consistently and use tabular numerals where possible.
- Distinguish labels, values, helper text, errors, and disabled states through a consistent hierarchy.
- Do not use typography alone to communicate status; pair it with text or an appropriate visual indicator.
- Keep typography consistent across dashboard cards, forms, tables, navigation, dialogs, and empty states.

## 7. Implementation procedure
1. Identify the smallest shared point of control (theme, CSS variables, Tailwind theme, typography component, or global stylesheet).
2. Define or refine semantic tokens such as `font-sans`, `text-page-title`, `text-section-title`, `text-body`, `text-label`, and `text-caption` using the project's existing conventions.
3. Update shared components before applying one-off page overrides.
4. Remove obsolete or conflicting typography declarations only after checking their usage.
5. Keep the change scoped to typography unless the user explicitly requests broader visual redesign.
6. Do not change content, layout structure, business logic, routing, authentication, database queries, or RLS policies as part of a font-only task.

## 8. Verification checklist
- [ ] Existing framework and styling conventions were respected.
- [ ] Font loads correctly and has robust fallbacks.
- [ ] Heading, body, label, button, and numeric styles form a coherent hierarchy.
- [ ] Text remains legible at mobile and desktop sizes.
- [ ] No clipping, overflow, awkward wrapping, or misaligned table values.
- [ ] Focus, error, disabled, and helper text remain distinguishable.
- [ ] Contrast and keyboard usability have not regressed.
- [ ] Relevant lint, typecheck, tests, and build checks were run where available.
- [ ] Final report lists changed files and actual verification results.

## 9. Expected response format
When asked to improve typography, report:
1. What currently causes the typography problem.
2. The chosen typeface and why.
3. The semantic type scale and responsive behavior.
4. Files changed.
5. Checks run and their actual results.
6. Any remaining visual review needed.

Do not merely install a font and declare the redesign complete. Typography is a system: family, scale, weight, line-height, spacing, responsive behavior, and consistency must work together.
