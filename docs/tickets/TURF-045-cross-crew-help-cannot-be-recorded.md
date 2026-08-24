# TURF-045: cross-crew help has a table, constraints and seed rows — and no way to record it

Slice: 1 — same joint as TURF-020, one gap further along
Status: done — 2026-08-24
Size: M

## Why

`visit_crew_assists` exists. It has a composite FK to `visits` and `crews`, an
`assisting_crew_size smallint`, a `labor_hours` column, three check constraints, and three seeded
rows that render on the office record.

**Nothing writes to it.** Verified when this was filed: nothing in `src/actions`, `src/components`
or `src/app` inserted a row. Cross-crew help was seed-only — the demo showed a capability the
software did not have.

**One correction to the original filing, made while fixing it.** I wrote that assists had no readers
at all. They had one: `/board` already rendered the assisting crew's NAME on the stop
(`getAssistsByVisit`). What had no reader was the **hours and the headcount** — which is where the
entire costing value sits, and which is why the misattribution described under § Done is the accurate
statement of the defect rather than "nothing reads this".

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

- [x] A visit's completion can be reconciled when another crew helped: `labor_hours` covering both
      crews does not violate `visits_labor_hours_reconcile`
- [x] An assist records the assisting crew, the worker count, and the hours — the three things
      `visit_crew_assists` already has columns for
- [x] The assisting crew's hours are attributable to **that** crew in a per-crew roll-up, not to the
      crew whose visit it was. This is the whole point; a schema that stores it but a query that
      cannot separate it is the same bug one layer down
- [x] Recording an assist is impossible on a visit that is not complete, or with hours but no worker
      count (`visit_crew_assists_size_needs_hours` already refuses the latter — the UI should not
      let a crew reach it)
- [x] The office visit record shows assists, and says so when there are none rather than rendering
      an empty section that reads as "no help happens here"
- [x] Integration test, not just unit: the reconcile constraint is a check constraint, and a mock
      cannot see a check constraint (TURF-034's whole finding)

## Done — 2026-08-24

**Office-only capture, as the third option above.** The decision went the way the ticket's own weak
preference pointed, and for the reason stated there: it is the path that keeps working when nobody
taps anything. The table takes either shape, so a crew path can be added later with no migration.

### The defect, measured rather than argued

Before this, on the seeded route:

```
board shows    Crew A 4.07 hrs    Crew B 9.45 hrs
actually       Crew A also worked 2.50 hrs on Crew B's stops — credited to NOBODY
```

Crew A's day understated by 38%. And because those hours inflated no one, the error cancelled out of
every total — nothing on the screen looked wrong. `getLaborHoursByCrew` groups `visits.labor_hours`
by the VISIT's crew, and is structurally unable to see an assist: the hours live on a different table
under a different crew id.

Verified live after the fix, reading the rendered payload rather than the code:

```
own hours rendered   : ['4.07', '9.45']
assist hours rendered: ['2.50']
```

### What shipped

| File | Role |
|---|---|
| `visits.schema.ts` | `recordVisitAssistSchema`, `removeVisitAssistSchema` |
| `visits.ts` | `recordVisitAssist` (upsert), `removeVisitAssist`, two form adapters |
| `visit-assist-actions.tsx` | The office control, behind a `<details>` on the completed visit's row |
| `property-activity.ts` | `getAssistsForVisits` — a grouped query, like photos |
| `day-board.ts` | `getAssistHoursByCrew`, and a column for a crew whose whole day was helping |

### Decisions worth keeping

**Assist hours are a SEPARATE figure, not folded into `laborHours`.** They answer a different
question — "was this crew on their own route or bailing out another one?" — and `laborHours` is the
denominator the revenue beside it divides by, so adding borrowed hours would make revenue-per-hour
wrong in the other direction.

**A crew whose whole day was helping gets a board column.** Grouping by stops alone meant a crew who
finished early and spent the afternoon on another route appeared nowhere: their hours recorded, and
the one screen reporting the day's work saying they did none.

**Being mentioned on a stop does not create a column; recorded HOURS do.** An existing test asserted
the first and I kept it, adding the distinction explicitly rather than quietly changing what it meant.

**The booked crew is excluded from the picker, and refused server-side.** "Crew B helped Crew B"
would add that crew's hours to their own total twice through two statements that cannot see each
other — and the unique index cannot catch it, because that (visit, crew) pair is perfectly legal as
far as the index is concerned.

**Upsert, not refuse-duplicate.** An operator correcting "actually it was 2 hours" is the expected
second submission. Refusing would mean deleting the row to fix a typo. The headcount is included in
the update set so it can be CLEARED back to null — a write-once column would trap "3 people" when the
honest answer became "we don't know".

**Hours are required here even though the column is nullable.** The column allows null so the seed
can express real partial knowledge; a form submitted today has an operator in front of it who is
recording the help *because* they know about it. Accepting a blank would manufacture the partial
state rather than record one.

**Remove is a hard delete.** Unlike a visit or a photo, an assist is a costing annotation the office
can simply be wrong about — no external claim depends on it, a soft-deleted one would need every
costing query to remember to filter it, and it is retypeable in seconds.

### Tests

9 action tests, 3 board tests, and **9 integration tests against real Postgres** — the unique index,
the composite FK, `size_needs_hours` in both directions, `hours_positive`, `size_plausible`, and the
upsert-clearing-a-headcount path. Plus the sum-by-assisting-crew query asserted in SQL, which is the
claim the whole ticket rests on. A mock cannot see a check constraint (TURF-034).

## Notes

Filed 2026-08-23 while closing TURF-020, and deliberately **not** folded into it. TURF-020 was about
making one number auditable and it did that; this is about a second recording path that the newly
strict constraint has now made necessary. Merging them would have meant either leaving TURF-020 open
on a design question nobody had answered, or drawing a field UI on a guess.

Related: TURF-020 (the constraint that makes this blocking), TURF-031 (`crews` is a real table, so
"which crew helped" is an FK), TURF-017 (billable equipment hours are a separate number again).
