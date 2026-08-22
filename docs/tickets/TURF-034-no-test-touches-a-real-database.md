# TURF-034: no test touches a real database, and three constraint defects shipped because of it

Slice: cross-cutting — test infrastructure. Sized for before the next schema-carrying slice.
Status: done — 2026-08-22
Size: M

## Why

**Every one of the 1147 unit tests mocks the database.** There is no `vitest.config.ts`, no
integration project, and the one test that mentions `DATABASE_URL` — `src/db/client.test.ts` —
only manipulates the environment variable to prove the client fails cleanly without it. Nothing
in the unit suite opens a connection.

The consequence is not theoretical. **Three separate defects shipped to `main` today, all of the
same class, all invisible to a green suite**, and each was found by accident rather than by a test:

1. **`createVisit` wrote `assigned_crew` without `crew_id`.** Migration 0003 added
   `visits_crew_id_and_label_together`, so every visit creation would have failed in production:
   `new row for relation "visits" violates check constraint`. 910 tests were green at the time.
   `rescheduleVisit` carried the identical bug in its replacement insert. Found only when an e2e
   spec exercised the form.
2. **A duplicate equipment name returned a 500 instead of an inline field error.** Drizzle wraps
   the driver error, so postgres-js's `code: '23505'` lives on `.cause`, not the top level. The
   unit test asserting the inline path **passed** against a hand-built error object that did not
   have the shape the real driver produces.
3. **`customers.invoice_delivery_method` defaulted to `'email'` while
   `customers_email_delivery_requires_email` forbade exactly that with a null `billing_email`.**
   A name-only insert was therefore impossible — the precise thing TURF-009's "name is the only
   required field" design rests on. Fixed by migration 0004. No test had ever inserted a minimal
   customer, because no test inserts anything.

The pattern in all three: **a mock cannot see a check constraint, a unique index, or a column
default.** It answers "does my code do what I told it to" and is structurally incapable of
answering "will Postgres accept this". Those are different questions and this codebase currently
only asks the first.

## The size of the unguarded surface

Measured against the live schema:

```
48 check constraints
18 non-trivial column defaults   (excluding gen_random_uuid() and now())
```

Every one of them is an assertion about valid data that no automated test exercises. `bedrock`
writes these constraints deliberately and comments them well — `visits` alone carries fifteen,
including the job-costing guard that stops a visit reaching `complete` without the who/when/
how-long every downstream analysis divides by. They are among the most load-bearing logic in the
project and they are the least tested.

## Why the e2e suite is not the answer

Playwright does catch this class — it found defects 1 and 2, and `e2e/customers.spec.ts:282`
("opens an account through the form from a NAME ALONE") is now the regression test for defect 3,
passing only against a migrated database. But e2e is the wrong instrument:

- It catches a constraint violation **only once a defect reaches a rendered page**, so a
  constraint on a column no screen writes yet is untested until a screen exists.
- It runs against the **live demo database**, which is why `e2e/restore-visits.ts` exists — an
  earlier spec walked a whole crew route and destroyed the demo data.
- A failure surfaces as a UI symptom, so diagnosis starts several layers from the cause.
- 60 of 138 specs are skipped by project configuration, so coverage is uneven by construction.

## The harness is cheap, and that is verified

All five migrations replay from an empty database into the identical schema:

```
$ createdb turfops_itest
$ for f in drizzle/000{0,1,2,3,4}_*.sql; do psql -q turfops_itest -v ON_ERROR_STOP=1 -f "$f"; done
15 tables, 48 checks
```

So the whole harness is: create a scratch database, replay `drizzle/*.sql`, run assertions inside
transactions that roll back, drop it. No fixtures to maintain, no seed dependency, and it doubles
as a **migration-replay test** — proving the migrations build the schema they claim to, which is
currently only ever verified by hand. `drizzle-kit check` catches drift between schema and
snapshot; it does not catch a migration that cannot execute.

Verified today: a minimal `customers` insert succeeds against a from-scratch replay with 0004
applied, and the pre-0004 version fails. Both directions reproduce.

## The failure this prevents

A constraint is added in a slice where nothing writes the column yet — exactly what happened with
`crew_id`, added by 0003 while `createVisit` predated it. Every unit test stays green, the schema
is correct, the action is wrong, and the defect waits until a UI reaches that path. In the
`crew_id` case that would have been the first time the owner tried to book a job.

## Acceptance criteria

- [x] A separate vitest project or config for integration tests, so `npm test` stays fast and
      mock-only and the DB suite is opt-in by name (`npm run test:db` or equivalent)
- [x] The suite creates its own scratch database, replays every migration in `drizzle/` in
      journal order, and drops it — it must **never** connect to `turfops`, the live demo
- [x] It fails loudly if `DATABASE_URL` points at a database it did not create
- [x] Each test runs in a transaction that rolls back, so tests do not depend on order
- [x] Regression coverage for all three defects above, each asserting **both** directions: the
      valid case succeeds AND the invalid case is still rejected. A test that only proves the
      insert works would have masked defect 3's fix removing a real safeguard
- [x] Every `*_micros` column rejects a negative value (there are check constraints for this and
      nothing tests them)
- [x] `visits_complete_requires_costing` is exercised — a visit cannot reach `complete` without
      arrival, departure, labor hours, crew and completion timestamp
- [x] A minimal insert probe per table: for each table, the smallest legal insert either succeeds
      or fails **only** on a genuinely required `NOT NULL` column, never on a check constraint
      contradicting a default. This is the sweep that found defect 3 and it should be automatic
- [x] Runs in CI if CI exists; if not, documented in README as a pre-merge step

## Explicitly out of scope

Replacing the mocked unit tests. They are fast, they cover branching logic well, and 1147 of them
pass in under two seconds — that speed is worth keeping. This adds a second, slower layer for the
questions mocks cannot answer; it does not migrate the first.

Also out: testing query *performance* or index usage. Index choice is reasoned about in schema
comments and is a different concern from correctness.

## Notes

The portability budget (CLAUDE.md) makes this cheaper than it looks: plain Postgres, standard
connection string, no vendor primitives. The same harness runs against the phase-2 VPS Postgres
with a different `DATABASE_URL` and no other change.

`sentinel` should weigh in on one detail: the scratch database name must be unmistakably
non-production, because the failure mode of getting this wrong is dropping the owner's data. A
guard that refuses any `DATABASE_URL` whose database name lacks a required prefix is the cheap
version.

One honest note for whoever works this: the three defects above were each found by a human or an
agent reading output carefully, not by a suite. That is not a sustainable detection mechanism, and
it is the actual argument for this ticket.

## Resolution — 2026-08-22

`npm run test:db` — **23 tests in 2 files, ~560ms**. Unit suite unchanged at 1391 in 43 files, ~2.3s.
Typecheck and lint clean. Files: `vitest.integration.config.mts`, `integration/harness.ts`,
`integration/schema.test.ts`, `integration/minimal-insert.test.ts`.

**The suite was verified to actually detect defects rather than pass vacuously.** This mattered more
than it sounds, because the first version of the sweep passed vacuously and would have shipped:

- **Reverting migration 0004** to `SET DEFAULT 'email'` → the sweep reports
  `customers: its own defaults violate check constraint "customers_email_delivery_requires_email"`
  (11 failures). Restored.
- **Dropping `visits_crew_id_and_label_together`** from migration 0003 → 2 failures, each naming the
  constraint. Restored; back to 23 passing.

**Two findings worth carrying forward:**

1. **`insert ... default values` is not enough to test a check constraint.** Postgres reports 23502
   for the first NOT NULL column and stops *before* evaluating any check. Reverting 0004 broke ten
   other tests (the ones inserting a customer as setup) while the sweep itself stayed green — a sweep
   that exits on the first required column can never see the defect it exists to find. Required text
   columns are now filled with a placeholder to push past the not-null gate.
2. **That fill then produced a false positive** on `crews_color_tone_known`, a constrained-vocabulary
   column where `'x'` is legitimately invalid. Resolved with `isPlaceholderRejection` — if the failing
   constraint's name mentions a column we filled, we caused it. Deliberately a narrow discriminator
   rather than a skip-list of constraint names: a list needs updating every time a vocabulary column
   is added, and forgetting would mean a silent false positive in someone else's slice.

`sentinel`'s ask is met and then some: the scratch name `turfops_integration_scratch` is **hardcoded
with no environment override** — an override is what gets exported into the wrong shell at 1am — and
the harness rejects `turfops` and `turfops_demo` by name as well. Both conditions are asserted
directly in `schema.test.ts` rather than trusted to the suite passing, because the failure mode is
dropping the owner's live data. The `_scratch` suffix also matches the disposable allow-list in
`src/db/destructive/allowed-database.ts`, so the destructive guard and this harness cannot disagree
about what is throwaway.

No CI exists, so the last criterion is met by README documentation — see **"`npm run test:db` is a
pre-merge step"**, which records the three defects and the rule: run it before merging anything that
touches `src/db/schema/` or adds a migration.
