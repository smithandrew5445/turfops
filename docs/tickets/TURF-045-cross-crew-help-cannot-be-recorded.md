# TURF-045: cross-crew help has a table, constraints and seed rows — and no way to record it

Slice: 1 — same joint as TURF-020, one gap further along
Status: todo
Size: M

## Why

`visit_crew_assists` exists. It has a composite FK to `visits` and `crews`, an
`assisting_crew_size smallint`, a `labor_hours` column, three check constraints, and three seeded
rows that render on the office record.

**Nothing writes to it.** Verified: no file in `src/actions`, `src/components` or `src/app`
references `visitCrewAssists`. Cross-crew help is seed-only — the demo shows a capability the
software does not have.

Found while closing TURF-020, whose criterion 3 was "`visit_crew_assists` records the assisting
worker count too". The column and its constraints landed and are correct. The criterion is satisfied
as written. But "the column is ready" and "a crew can record it" are different claims, and only the
first one is true.

## Why it matters more than a missing form

CLAUDE.md names this as one of two standing rules under *Job costing is the spine*:

> Cross-crew help is recorded **per visit, not per property** — "crew 1 finished early and helped
> crew 2 at this address today" must be expressible.

It is expressible in the schema and unrecordable in the app, which is the worst of the three
possible states: the office record renders an assists section, so the absence reads as "this never
happens" rather than as "we cannot capture this".

**The costing consequence is specific.** When Crew A helps Crew B for 40 minutes, the honest record
is Crew B's visit carrying its own `crew_size` plus an assist row for Crew A. Without the assist row
there are only two options available to a foreman, and both corrupt a different number:

1. **Inflate `crew_size` on the visit** — now revenue per worker-hour is right for the job and wrong
   for both crews, because Crew A's hours are attributed to Crew B. Crew A looks idle; Crew B looks
   slow. Those are exactly the numbers the owner uses for keep/drop decisions.
2. **Record nothing** — the visit reads as understaffed for its labor hours, and
   `visits_labor_hours_reconcile` will reject the completion outright once the hours exceed
   `span × crew_size`. So the crew who got help cannot close the stop.

Option 2 is not hypothetical: it is a completion the constraint refuses, in the field, with no way
forward. TURF-020 made `labor_hours` auditable, which means it also made this case *fail loudly*
instead of quietly storing a wrong number. That is an improvement, and it is also why this ticket
is now blocking rather than merely absent.

## The design question, unanswered on purpose

Where the capture lives is a real decision and it is not obvious:

- **On the crew's completion screen**, as "another crew helped here". Closest to the moment, but it
  is the assisting crew's data being entered by the assisted crew — and the helping foreman is the
  one who knows how many people and for how long.
- **On the helping crew's own screen**, as "we helped at another address". More accurate at the
  source, but it needs a way to pick a visit that is not on their route, which is a new search
  surface on a gloved-hands screen.
- **Office-only, after the fact**, from the visit record. Cheapest and most likely to be accurate
  (the office reconciles the day anyway), but it loses the timestamps and depends on someone
  remembering to radio it in.

`green-thumb` and `field-scout` should settle this before any UI is drawn. My weak preference is the
third for phase 1 — it unblocks the costing without adding a field surface — with the first added
later, because the office path is the one that keeps working when nobody taps anything.

## Acceptance criteria

- [ ] A visit's completion can be reconciled when another crew helped: `labor_hours` covering both
      crews does not violate `visits_labor_hours_reconcile`
- [ ] An assist records the assisting crew, the worker count, and the hours — the three things
      `visit_crew_assists` already has columns for
- [ ] The assisting crew's hours are attributable to **that** crew in a per-crew roll-up, not to the
      crew whose visit it was. This is the whole point; a schema that stores it but a query that
      cannot separate it is the same bug one layer down
- [ ] Recording an assist is impossible on a visit that is not complete, or with hours but no worker
      count (`visit_crew_assists_size_needs_hours` already refuses the latter — the UI should not
      let a crew reach it)
- [ ] The office visit record shows assists, and says so when there are none rather than rendering
      an empty section that reads as "no help happens here"
- [ ] Integration test, not just unit: the reconcile constraint is a check constraint, and a mock
      cannot see a check constraint (TURF-034's whole finding)

## Notes

Filed 2026-08-23 while closing TURF-020, and deliberately **not** folded into it. TURF-020 was about
making one number auditable and it did that; this is about a second recording path that the newly
strict constraint has now made necessary. Merging them would have meant either leaving TURF-020 open
on a design question nobody had answered, or drawing a field UI on a guess.

Related: TURF-020 (the constraint that makes this blocking), TURF-031 (`crews` is a real table, so
"which crew helped" is an FK), TURF-017 (billable equipment hours are a separate number again).
