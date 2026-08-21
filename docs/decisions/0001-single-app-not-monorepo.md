# ADR-0001: Single Next.js app, not a monorepo

Date: 2026-08-20
Status: Accepted

## Context

The platform serves three audiences (office desktop, field mobile/tablet, public marketing
and calculators) and will likely gain a customer portal later. A monorepo — Turborepo or
pnpm workspaces — is a common default for projects of this shape.

A monorepo solves *multiple deployable artifacts sharing code*. We have one deployable
artifact. The two benefits usually cited come free in a single app: shared types (one
TypeScript project, imports just work) and module boundaries (enforceable with lint rules
rather than package boundaries).

## Decision

One Next.js app, one `package.json`. Module boundaries enforced by ESLint, not packages.

Layering is strictly one-directional:

```
app/ → actions/ → domain/ → db/
                     ↓
                 adapters/
```

`src/domain/` contains **no framework imports** — no React, no Next.js. Visit status rules,
estimating math, and profitability calculations are plain TypeScript functions taking data
and returning data. Enforced with an ESLint `no-restricted-imports` rule: `domain/` may not
import from `app/`, `components/`, or `next`.

Feature folders, not type folders: `domain/visits/` holds everything about visits. No
`services/`, `types/`, `utils/` split — that makes one change touch five directories and
means you can never see a feature whole.

Route groups mirror the audiences: `(office)`, `(field)`, `(public)`.

## Consequences

- No build orchestration layer, no workspace tooling, no cross-package version drift.
- `domain/` is unit-testable with no database and no render, and would survive a move off
  Next.js entirely.
- The future customer portal is a route group (`app/(portal)/`) sharing this database and
  auth, not a second app. If it ever genuinely needs to split out, a single app with clean
  internal boundaries extracts cleanly — boundaries are what matter, packages are just one
  way to get them.
- Lint rules are weaker enforcement than package boundaries. Accepted: the rule is cheap
  and the failure mode (a stray import) is caught in review by `redline`.

## Rejected

- **Turborepo / pnpm workspaces** — tooling complexity and IDE slowness for no current benefit.
- **A `services/` layer** — that is what `domain/` is.
- **Repository pattern over Drizzle** — Drizzle *is* the abstraction.
- **DI container, GraphQL, state management library** — each a real cost with no second
  use case yet. Server Components plus URL state cover nearly all state needs.
- **Barrel files in `domain/`** — they wreck tree-shaking and invite import cycles. Import
  from the specific module.
