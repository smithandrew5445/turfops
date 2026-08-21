# Coding Standards

Binding for humans and agents. `redline` enforces these in review.

## Naming

| Thing | Convention | Example |
|---|---|---|
| Files | `kebab-case` | `visit-status.ts` |
| React components | `PascalCase` | `VisitCard` |
| Functions, variables | `camelCase` | `completeVisit` |
| Constants | `SCREAMING_SNAKE` | `WASTE_FACTOR` |
| Types, interfaces | `PascalCase` | `AppError` |
| DB tables, columns | `snake_case` | `visits.completed_at` |
| Booleans | `is` / `has` / `can` prefix | `isSuspended` |

**Use trade vocabulary.** A recurring mowing arrangement is an `agreement`, a single
occurrence is a `visit`, a one-off is a `job`. Not `event`, `task`, or `item`. `green-thumb`
owns this vocabulary — ask rather than invent.

## TypeScript

- `strict: true`. No `any` — use `unknown` and narrow. No non-null assertion (`!`) without
  a comment justifying it.
- No type assertions (`as`) to silence the compiler. If the type is wrong, fix the type.
- Prefer `type` over `interface` unless you need declaration merging.
- Derive types from schemas rather than duplicating them: `type Visit = InferSelectModel<typeof visits>`.
- Parse at the boundary, then trust: validated Zod output flows inward as a real type.

## Money and time — the two bug magnets

- **Money is integer MICRODOLLARS in `bigint`. Never floating point, and never cents.** All
  conversion goes through `src/lib/money.ts`; see ADR-0005. `0.1 + 0.2 !== 0.3` will otherwise
  appear on a customer invoice, and cents are too coarse for the sub-cent unit rates this trade
  actually quotes (~$0.0035/sq ft rounds to 0 or 1 in cents — a 3x pricing error).
- **Carry the unit in the name and never mix units in one function.** A column is
  `revenueMicros`, not `revenue`. `allocateMicros` returned *cents* from a micros-typed
  signature once, and its own tests asserted the wrong unit as correct — a green suite
  certified a 10,000x under-bill. Rounding to cents happens once, at the invoice boundary,
  via `microsToCents`/`allocateCents`.
- **Timestamps are `timestamptz`, always.** Store UTC, render local, through one helper.
  Crews work across DST boundaries and 4am snow events.
- Never construct a date from parts without an explicit timezone.

## Database access

- **Inside `db.transaction(async (tx) => …)`, use `tx`. Never the module-level `db`.** Outside
  production the pool is `max: 1`, so a nested `db` call queues behind the connection its own
  transaction is holding. That is a deadlock, and it presents as a **silent hang** — no error, no
  timeout, no log entry. Thread `tx` through every helper a transaction calls.
- **Select columns explicitly. Never bare `select()`.** A Server Component that renders a subset
  still serializes the whole object into the RSC payload, so an unread money column is still a
  money column shipped to a crew tablet. See `docs/security-baseline.md` § 1.
- **Queries never read a session.** They take a `Viewer`/`ScopedViewer` and the caller authorizes
  first (ADR-0002). A query that fetched its own session would make the caller's guard optional,
  and an optional guard is a missing guard.
- **Money crosses the driver boundary as a string.** `bigint` columns arrive as strings; use
  `dbStringToMicros` / `microsToDbString` and nothing else.

## Functions and files

- One clear purpose per function. If you need "and" to describe it, split it.
- Prefer pure functions in `domain/` — data in, data out.
- A file over ~300 lines is a signal, not a rule: something is doing too much.
- No default exports except where Next.js requires them (pages, layouts).
- Early return over nested conditionals.

## React and Next.js

- **Server Components by default.** `'use client'` requires a reason.
- No data fetching in client components — pass data down from a Server Component.
- **Every screen handles four states:** loading (skeletons matching final layout, not
  spinners), empty (with the action that fills it), error (with retry), populated. An
  undesigned empty state is the most common reason a demo looks unfinished.
- Keys from stable IDs, never array index.
- Composition over prop explosion. More than ~6 props usually means a wrong boundary.

## Security — non-negotiable

- **Every Server Action authorizes as its first statement.** It is a public endpoint
  (ADR-0002). UI-level hiding protects nothing.
- **Validate all input with Zod at the boundary.** Parse, don't trust.
- Parameterized queries only, via Drizzle. Never string-concatenated SQL.
- No secrets in client code. Remember `NEXT_PUBLIC_*` is public.
- Crew role cannot read pricing, financials, or the full customer list.
- Validate uploaded file *content type*, not the extension. Server-generated filenames only.

## Testing

- Colocate unit tests: `visit-status.ts` beside `visit-status.test.ts`. Playwright in `e2e/`.
- **Test behavior, not implementation.** A test asserting a mock was called proves nothing.
- Every test must fail if the feature breaks. If it passes against a deliberately broken
  implementation, delete it.
- Required coverage: `domain/` logic, every error path, and every status transition
  including the illegal ones.
- Adapters ship with a `fake.ts` — tests never hit the network or spend money.

## Accessibility

- Semantic HTML first; ARIA only when it is not enough.
- Visible focus indicators. Full keyboard operability.
- WCAG AA minimum; well beyond it for field screens (sunlight).
- Field touch targets ≥48px. Crew screens are never desktop-first.

---

# Comments

**Comment the *why*. The code already shows the *what*.**

## Comment these

Domain rules a reader cannot infer:

```ts
// Snow contracts activate at 2" accumulation — below that, no billable event
// exists even if a crew visits. Per customer agreement, not our choice.
if (accumulationInches < TRIGGER_DEPTH) return { ok: true, data: null }
```

Non-obvious trade-offs:

```ts
// Geocode once at creation and cache forever: properties don't move, and
// per-request geocoding is the largest avoidable cost in this system. See ADR-0005.
```

Workarounds, with a reason and an exit condition:

```ts
// QuickBooks returns 200 with an error body on duplicate customer names, so we
// inspect the payload rather than the status. Remove if their API is fixed.
```

Deliberate non-obvious choices — including things you chose *not* to do.

## Do not comment these

```ts
// ❌ Restates the code
// Loop through visits
for (const visit of visits) {

// ❌ Section headers — the function is too long; split it instead
// ===== VALIDATION =====

// ❌ Commented-out code — delete it, git remembers
// const oldRate = 62.00

// ❌ Changelog in a comment — that is what commits are for
// Updated 2026-08-14 by Andrew: changed rate
```

## Rules

- No JSDoc on self-evident functions. Reserve it for public adapter interfaces where the
  contract needs stating.
- `TODO` requires a ticket ID: `// TODO(TURF-42): handle partial payments`. A bare TODO is
  invisible and immortal.
- Update the comment in the same edit as the code. A stale comment is worse than none.
- If code needs a paragraph to explain, first try making the code clearer.

---

# Tickets

Lightweight and local — a solo project doesn't need Jira. Tickets live in
`docs/tickets/` as markdown, one file per ticket, and are committed with the code.

**ID format:** `TURF-<n>`, sequential, never reused.

Filename: `TURF-042-visit-status-transitions.md`

```markdown
# TURF-042: Visit status transitions

Slice: 1 — Property record + visit tracking
Status: todo | in-progress | review | done
Size: S | M | L

## Why
One line on the business problem. If you can't write this, the ticket isn't ready.

## Acceptance criteria
- [ ] A scheduled visit can move to in_progress, complete, skipped, or canceled
- [ ] A completed visit cannot move back to scheduled
- [ ] Skipping requires a reason; skipped visits are never billed
- [ ] Illegal transitions are rejected with a typed AppError

## Notes
Links to ADRs, wireframes, or specialist input. Optional.
```

Rules:

- **Every ticket names a business reason.** No "refactor X" without saying what it unblocks.
- **Acceptance criteria are testable.** "Works well" is not a criterion.
- One slice at a time (see `docs/roadmap.md`). Finish before starting the next.
- A ticket too large to state in one "Why" is two tickets.

---

# Commits

Format: [Conventional Commits](https://www.conventionalcommits.org).

```
<type>(<scope>): <subject>

<body — the why, if not obvious>

Refs: TURF-042
```

**Types:** `feat`, `fix`, `refactor`, `test`, `docs`, `chore`, `perf`, `style`

**Scopes:** `visits`, `properties`, `quotes`, `invoicing`, `estimating`, `field`, `office`,
`db`, `auth`, `adapters`, `docs`

Rules:

- Subject: imperative mood, lower case, no trailing period, ≤72 chars.
  "add skip reason to visits" — not "Added" or "Adds".
- **The body explains why, not what.** The diff shows what.
- One logical change per commit. Schema change + UI change + refactor = three commits.
- **Never commit a broken build.** Typecheck and tests pass before committing.
- Reference the ticket with `Refs:`. Use `Closes:` when the commit completes it.
- Never commit secrets, `.env`, or generated build output.
- Migrations get their own commit, flagged if destructive.

Examples:

```
feat(visits): add skip reason and non-billable flag

Rain days are routine in this trade. Without a first-class skipped state,
crews are forced to either complete or cancel a rained-out mow — and will
lie to the system instead.

Refs: TURF-042
```

```
fix(estimating): price decorative rock by weight, not volume

Rock sells by the ton while mulch sells by the cubic yard. Outputting yards
for rock had customers under-ordering by roughly half.

Closes: TURF-051
```

## Branches

`<type>/TURF-<n>-<short-slug>` — e.g. `feat/TURF-042-visit-status`

Branch off `main`. Squash-merge so `main` keeps one commit per ticket. Delete after merge.
