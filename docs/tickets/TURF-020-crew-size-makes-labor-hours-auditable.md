# TURF-020: `labor_hours` cannot be reconciled — crew size is nowhere in the schema

Slice: 1 — this is the job-costing spine's weakest joint
Status: todo
Size: S

## Why
`visits.labor_hours` is defined in this schema and in `docs/domain-rules.md` as
**`(departure − arrival) × crew size`**.

**Crew size is not recorded anywhere.**

So the one number every profitability query divides by cannot be checked against the timestamps
that supposedly produce it. `1.93` labor hours on a 58-minute visit is correct only if you
already know two people were there — and nothing in the database says so. `assigned_crew` is a
free-text label ("Crew A"), not a roster, and crew composition changes daily.

Found by `bedrock` while seeding: it could not generate `labor_hours` that reconcile without
inventing a crew size it had no column to store.

"Job costing is the spine" (CLAUDE.md). This is the spine's weakest joint: the input is
unverifiable, so every figure derived from it — revenue per worker-hour, equipment
right-sizing, account keep/drop — inherits an unauditable number.

## The failure this prevents
In October the owner reviews revenue per worker-hour and sees Westfield Commons at $34/hr,
below his $50 threshold. He is deciding whether to drop a paying account.

But `labor_hours` for those visits reads 6.0. Was that two people for 3 hours, or three people
for 2, or one person for 6 with a data-entry error? The timestamps say the visit lasted 3 hours.
Nothing reconciles the two, and he cannot tell whether the account is unprofitable or the data
is wrong. He either drops a good account or keeps a bad one, and in both cases the feature that
was supposed to make the decision made it worse.

Cross-crew help (`visit_crew_assists`) has the same gap: an assist records that another crew
helped, not how many people came.

## Acceptance criteria
- [ ] `visits.crew_size` — a small integer, NOT NULL where labor hours are recorded
- [ ] A check constraint tying the three together, so `labor_hours` cannot silently disagree
      with `(departure − arrival) × crew_size` beyond a stated tolerance (breaks and travel
      within the visit window are real, so exact equality is wrong)
- [ ] `visit_crew_assists` records the assisting worker count too
- [ ] `docs/domain-rules.md` updated so the definition names a column that exists
- [ ] The complete-visit action captures it; on a crew screen it is a stepper, not a text field
      (field-scout: typing with wet gloves does not happen)
- [ ] Tests: a two-person 3-hour visit yields 6.0 labor hours and 3.0 elapsed, and the two
      remain independently readable
- [ ] Backfill decision recorded for the seeded//existing rows rather than left implicit

## Decided by TURF-031: crew size lives on the VISIT, not on `crews`

TURF-031 added a real `crews` table and deliberately **did not** put `crew_size` on it. The reason
is this ticket's own requirement: the number must be auditable against the timestamps of **one
visit**, and "was that two people for 3 hours or three for 2?" is a question about a single visit.
Crew composition changes daily, so a nominal size on `crews` would be read as the real one by the
first report needing a denominator — which is exactly the unauditable number this ticket exists to
remove. `visits.crew_size` (criterion 1 above) stands as written.

**Two things now make this cheaper than when it was filed:**

1. `crews` exists, so "which crew" is an FK and the per-crew roll-ups this feeds are id joins.
2. The seed **already computes `labor_hours` from a crew size it has nowhere to store** —
   `CompleteSpec.crewSize` in `src/db/seed/data.ts`. The backfill for criterion 7 is therefore not a
   guess: the seeded values already reconcile with the timestamps by construction, and the column
   just needs to record what the seed already knows.

**`palette` reports `/board` cannot show revenue per worker-hour** without this: dividing by
`labor_hours` alone reports a two-person crew as twice as productive as a one-person crew doing the
same work. That screen is blocked on this ticket, which is an argument for doing it next. Worth doing in Slice 1 rather than Slice 6, because the analysis reads
historical rows — a season captured without crew size is a season that cannot be costed, and
CLAUDE.md's rule is to build the data even when the analysis ships later.

Related: TURF-017 (billable equipment hours are a separate number from cost labor hours).
