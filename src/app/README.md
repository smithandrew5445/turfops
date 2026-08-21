# src/app — routes and layouts (the framework edge)

Next.js App Router. Route groups mirror the three audiences (ADR-0001):

- `(office)/` — desktop, data-dense. Scheduling, invoicing, job costing.
- `(field)/` — mobile, gloved, sunlit, frequently offline. Crew screens.
- `(public)/` — marketing pages and public calculators.
- `api/` — route handlers **only** where a real URL is required (ADR-0002): QuickBooks
  webhooks, cron, photo upload streaming, embeddable calculators. Everything else is a
  Server Action.

A future customer portal is a fourth route group (`(portal)/`), not a second app.

## Belongs here

Pages, layouts, `loading.tsx`, `error.tsx`, `not-found.tsx`, route handlers. Server
Components fetch through `src/db/queries/` and render `src/components/`.

## Must NOT import this

`src/domain/`, `src/db/`, `src/actions/`, `src/adapters/`, `src/lib/`. This is the outermost
layer — everything points inward, nothing points back out. The ESLint
`no-restricted-imports` rule enforces the `domain/` half of this.

## Rules

- Server Components by default; `'use client'` needs a reason.
- Every screen handles four states: loading, empty, error, populated.
- Default exports only where Next.js requires them (pages, layouts, route handlers).
