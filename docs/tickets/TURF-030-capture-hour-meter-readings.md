# TURF-030: equipment hours are never measured, so cost per hour cannot be computed from anything true

Slice: 4 — ships alongside the odometer capture it copies.
Status: todo
Size: S

## Why

This ticket used to say "add a rate history to `equipment.hourly_ownership_cost_micros`."
That was the wrong fix, and `green-thumb` overturned it on 2026-08-21. The column itself is
gone (see the note above `equipmentCategory` in `src/db/schema/equipment.ts`); an
effective-dated history of a fabricated number would only have recorded the fabrication more
carefully.

**The real defect is upstream: nobody measures hours of use.** A cost per hour is
(cost ÷ hours). The operator has receipts, so the numerator is recoverable. The denominator
does not exist anywhere:

- A ZTR and a stander have hour meters. A trimmer, a blower, a trailer, a plow, a V-box and a
  leaf loader have none.
- Even where a meter exists, nobody reads it. There is no habit and no field to put it in.

So any cost-per-hour figure today is (remembered price ÷ guessed life ÷ **guessed hours**)
plus a fuel guess. Three stacked guesses, and their error is *systematic* rather than random:
operators consistently underprice their own equipment wear (`docs/domain-rules.md`). A 2–3x
error in the cost term flips the conclusion the report exists to support.

**Measure the denominator and the whole problem changes shape.** Once hours are real, cost per
hour is computable from receipts, a rate history has something true to record, and *that* is
the moment to build one.

## The design: copy the odometer, exactly

Slice 4 already captures odometer readings on visits, and `docs/domain-rules.md` §2 notes that
foremen photograph the truck odometer. Reading the mower's hour meter on the same pass is a
marginal ask on an existing habit, which is the only kind of new field a crew actually fills in.

Identical shape, deliberately — same columns, same semantics, same
`source: 'manual' | 'geofence'` provenance rule from CLAUDE.md, so geofenced/telematics capture
later writes to the **same fields**:

- a reading (engine hours, `numeric` — meters read to a tenth)
- a timestamp (`timestamptz`)
- the machine (`equipment_id`)
- `source: 'manual' | 'geofence'`

Readings, not deltas. A reading is what a person can see on the machine and re-verify; a delta
is a subtraction someone has to do at 6am, and a wrong one corrupts two periods instead of one.
Hours between two readings is a query.

**Only on the units that have a meter.** Do not add a nullable hours field to every category
and hope — a form that asks for a trimmer's engine hours teaches crews the whole screen is
optional. Gate the prompt on the machine having a meter.

## Acceptance criteria

- [ ] An `equipment_hour_readings` table exists: `equipment_id`, `hours` (`numeric`),
      `read_at` (`timestamptz`), `source` (`'manual' | 'geofence'`), optional `visit_id`,
      optional `recorded_by_user_id`
- [ ] Shape and `source` semantics match the Slice 4 odometer capture; a reader can see they
      are the same pattern. If the odometer capture changes, this changes with it.
- [ ] `equipment` can express whether a machine **has** a meter, and the crew is only prompted
      for machines that do
- [ ] Readings are append-only and monotonic per machine is **not** enforced as a hard
      constraint — meters get replaced and roll over. A correction is a new reading; an
      implausible one is flagged in a report, not rejected at write time
- [ ] A query returns hours accrued per machine between two dates, and it is tested against a
      meter replacement (two ascending runs) rather than only the happy path
- [ ] Office-only for anything cost-adjacent. Hours themselves are fine on a crew screen — a
      crew reading the meter needs to see what it said.

## What this unblocks, and what it does not

Unblocks: cost per hour from receipts and real denominators; then, if a report actually reads
it, an effective-dated rate table with something true to record.

**Does not block right-sizing.** Right-sizing ships with no cost number at all —
`hours_per_1000_sqft` by category and deck width is the entire insight, and every input to it
is data crews already produce. See the note above `equipmentCategory`. Do not let this ticket
become a prerequisite for that report.

## Notes

Related: TURF-017 (billable equipment hours — *billable* hours are a customer-facing figure and
a different thing from meter hours; do not conflate them), TURF-029 (`visit_equipment`, which is
where a per-visit reading would hang), TURF-016 (same class of problem for consumables).
