# src/components — React, and only React

`palette` owns the visual design and the token set.

- `ui/` — shadcn/ui primitives. Generated, then owned by us. Unstyled-by-audience.
- `office/` — desktop, data-dense compositions.
- `field/` — mobile, gloved, sunlit. Touch targets ≥48px, high contrast, offline-aware.
- `shared/` — used by more than one audience. **Move a component here only when a second
  real consumer exists**, not in anticipation of one.

Same design tokens across office and field; different layout assumptions.

## Belongs here

Presentation. Components receive data as props and render it.

## Must NOT import this

`src/domain/**`, `src/db/**`, `src/actions/**`, `src/adapters/**`. The ESLint rule enforces
the `domain/` case.

## Must NOT import

`src/db/**` — no data fetching in components. A Server Component in `src/app/` fetches and
passes data down. A client component never fetches.

## Rules

- Server Components by default. `'use client'` requires a reason.
- Four states every time: loading (skeletons matching the final layout, not spinners), empty
  (with the action that fills it), error (with retry), populated. An undesigned empty state
  is the most common reason a demo looks unfinished.
- Errors render where the user was working — inline for field-level, banner for
  operation-level. No global error-toast system (ADR-0003).
- Keys from stable IDs, never array index.
- Semantic HTML first, ARIA only when it isn't enough. Visible focus, full keyboard
  operability, WCAG AA minimum.
- More than ~6 props usually means a wrong boundary. Compose instead.
- The product name comes from `src/config/brand.ts`, never a literal (ADR-0004).
