# src/domain — business logic, plain TypeScript

The middle of the system. Visit status transitions, estimating math, profitability
calculations, snow-contract billing rules, seasonality windows. Data in, data out.

**Zero framework imports.** No React, no Next.js, no `next/*`. This directory would survive
a move off Next.js entirely, and it is unit-testable with no database and no render. The
ESLint `no-restricted-imports` rule fails the build if you break this.

## Belongs here

Pure functions and the types they operate on, in **feature folders**: `domain/visits/`
holds everything about visits. No `services/`, `types/`, or `utils/` split — that makes one
change touch five directories and means you can never see a feature whole.

Colocate tests: `visit-status.ts` beside `visit-status.test.ts`.

## Must NOT import

- `src/app/**` — routes
- `src/components/**` — React
- `next`, `next/*`, `react`, `react-dom`
- `src/db/**` — domain functions receive data as arguments; callers do the querying
- `src/adapters/**` — vendor calls belong in `actions/`, not in pure logic

Importing `src/lib/` (money, result) is fine.

## Rules

- Expected failures return `Result<T>` from `src/lib/result.ts` (ADR-0003). Bugs throw.
- No barrel files (`index.ts` re-exports) — they wreck tree-shaking and invite import
  cycles. Import from the specific module.
- Money is integer microdollars (`bigint`) via `src/lib/money.ts`. Never floating point.
- Required test coverage: every error path and every status transition, including the
  illegal ones.
