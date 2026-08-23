# TURF-020: `labor_hours` cannot be reconciled — crew size is nowhere in the schema

Slice: 1 — this is the job-costing spine's weakest joint
Status: done — 2026-08-23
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
- [x] `visits.crew_size` — a small integer, NOT NULL where labor hours are recorded
- [x] A check constraint tying the three together, so `labor_hours` cannot silently disagree
      with `(departure − arrival) × crew_size` beyond a stated tolerance (breaks and travel
      within the visit window are real, so exact equality is wrong)
- [x] `visit_crew_assists` records the assisting worker count too
- [x] `docs/domain-rules.md` updated so the definition names a column that exists
- [x] The complete-visit action captures it; on a crew screen it is a stepper, not a text field
      (field-scout: typing with wet gloves does not happen)
- [x] Tests: a two-person 3-hour visit yields 6.0 labor hours and 3.0 elapsed, and the two
      remain independently readable
- [x] Backfill decision recorded for the seeded//existing rows rather than left implicit

## Done — schema 2026-08-22 (`9a7c1dd`), crew screen 2026-08-23

### The schema half

`visits.crew_size smallint`, `visit_crew_assists.assisting_crew_size smallint`, and three checks:
`visits_labor_hours_reconcile`, `visits_crew_size_plausible`, `visit_crew_assists_size_needs_hours`.

**The tolerance is asymmetric, deliberately.** The constraint allows
`labor_hours ≤ (span + 5 min per worker) × crew_size + 0.01` and imposes **no floor**. Below the
product is normal and must stay expressible — a break, a hand who left at noon, one person loading
the trailer while two finish. Above it is not a correction, it is impossible.

My first tolerance was too tight and caused a **real false rejection**: a 4-minute salt pass with 3
people rounds to a zero-length span but honestly has 0.20 labor hours. Caught by an existing test.
The fix was a per-worker grace *inside* the multiplication rather than a flat constant outside it.

An existing domain test also asserted something physically impossible — 1.5 labor hours in a
zero-minute window — and passed because nothing related hours to span. Corrected rather than
worked around.

**Backfill:** the 53 pre-existing complete rows are backfilled by dividing recorded labor hours by
the recorded span and clamping to 1–20 (`drizzle/0007`). That is not a guess: the seed already
computed `labor_hours` from a crew size it had nowhere to store, so the arithmetic recovers exactly
what it used. drizzle-kit generated the migration in an order that would fail on execution — the
constraint before the backfill — and it was hand-reordered.

### The crew screen half, and the bug it uncovered

**`completeVisitSchema` required `crewSize`; `VisitActionBar`'s payload did not send it. So every
crew completion was failing validation.** The crew tapped Complete, saw "Saved on this device" —
true, the outbox had it — and the write was then rejected at the Server Action with *"Crew size must
be a number."*: an error about a control that did not exist, surfacing after they had left the
address.

Found by parsing the payload the component actually builds, rather than by reading either side. Both
were internally consistent and disagreed with each other.

**Why nothing caught it,** which is the part worth fixing:

| Layer | Why it passed |
|---|---|
| Schema unit tests | Tested the schema against payloads the tests wrote |
| Action unit tests | Same — hand-built payloads, all with `crewSize` |
| 116 Playwright tests | The UI's job ends at "Saved on this device", which is TRUE. The failure is later, at flush, in a Server Action |

`src/components/field/completion-payload.test.ts` now holds both halves in one hand: it builds the
payload the way the component builds it and parses it with the schema the action parses it with.
Verified non-vacuous — 4 of its 9 tests fail against the pre-fix payload.

`e2e/crew-size.spec.ts` covers what a contract test structurally cannot: that the stepper the crew
taps is wired to the payload at all, and that the number reaching the column is the one they chose.
Also verified by reverting the fix — the visit never reaches `complete`, the poll times out.

### What shipped

| File | Role |
|---|---|
| `crew-size.ts` | Bounds, `resolveInitialCrewSize`, `parseCrewSize`. Pure, shared by server and client |
| `crew-size-stepper.tsx` | Two 64px targets and a number. No text input |
| `visit-draft.tsx` | Carries `crewSize`, so it survives a reload like the presets do |
| `visit-progress.ts` | `laborHoursForCrew` — span × headcount, rounded once, after multiplying |
| `todays-route.ts` / `visits.ts` | Reads `crew_size` and resolves the day's count |

**It defaults to the day's established count, not to 1.** A crew of three does not become a crew of
one between addresses, and a default of 1 would make the honest answer a two-tap chore at all eleven
stops while the wrong answer is free — which is how a stepper trains a crew to ignore it. Since
`labor_hours` is derived from this, an ignored stepper does not degrade gracefully: it silently
divides the day's cost by three. First stop of the day falls back to 1, which is the one stop where
the count genuinely must be set.

**Rounded once, after multiplying.** Rounding the span first then scaling multiplies the rounding
error by the headcount — at 20 people that is up to 0.1 hours of pure artefact, more than a whole
salt pass.

`e2e/restore-visits.ts` gained `crew_size` in `MUTABLE_COLUMNS`. Without it a completion in a test
would leave the seeded headcounts rewritten — and `crew_size` is exactly what the seed's
`labor_hours` reconcile against, so the leftover would make the demo's most carefully constructed
rows fail their own check constraint on the next re-seed.

### Left undone, deliberately

**`assisting_crew_size` has a column and constraints but no write path** — because
`visit_crew_assists` has no write path at all: nothing in `src/actions`, `src/components` or
`src/app` inserts one. Cross-crew help is currently seed-only. Capturing it is a UI that does not
exist yet, and inventing one here would be scope this ticket did not ask for. The column being
ready is what criterion 3 asked for; **filed as TURF-045 rather than claimed as working.**

TURF-045 is worth reading alongside this one, because the reconcile constraint has made it
*blocking* rather than merely absent: a crew who got help now has labor hours exceeding
`span × crew_size`, and the constraint correctly refuses the completion. Before this ticket that
case silently stored a wrong number. Failing loudly is better, and it is also a stop a foreman
cannot close until TURF-045 ships.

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
