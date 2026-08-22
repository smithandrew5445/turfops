# TURF-033: Assignment history can only be written by the seed

Slice: 2 — Suspended status, equipment, and assignment
Status: **done** — shipped in f62b46e at `/equipment/[id]/assignments`. Assignments close when a
machine physically **moves**, with no season logic, so trucks and trailers stay open across the season
boundary while plows close.
The payoff query the table exists for now runs on real data: Crew A is 13% faster per 1,000 sq ft on
the 52" stander (0.172 hrs) than on the 36" walk-behind (0.197) — and that comparison exists **only**
because the assignment row closed when the machine moved on 5/31. Backdating is supported, which made
one of `bedrock`'s own recommendations land: a Postgres exclusion constraint
(`exclude using gist (equipment_id with =, daterange(...) with &&)`, needs `btree_gist`) would stop
two overlapping open spans on one machine, and the schema's stated reason for omitting it — "no
backdating" — is now false. **Still open, tracked here.**
Size: M

## Why
`crew_equipment_assignments` is correct and carries the whole payoff of Slice 2 —
`assigned_on` / `released_on` / `reason`, one open row per machine, closed when the machine
physically **moves** rather than on a season boundary. Nothing in the app can write it.

So the fleet's assignment history is accurate exactly as long as the seed is the only thing that
ever happened. The first real reassignment in March is unrecordable, and from that moment the
right-sizing comparison degrades silently — it does not error, it just attributes a visit to the
wrong machine.

This is split from TURF-032 (the equipment list) deliberately. **Recommendation: two tickets, not
one.** They share tables and nothing else. TURF-032 is a CRUD form over one row. This is a
temporal-record problem: the only correct way to "reassign" is to close the open row with a date
and a reason and open a new one, and a UI that presents assignment as an editable dropdown field
will overwrite history instead of appending to it. That is a different design conversation, a
different failure mode, and it can ship in a later pass without blocking the fleet list. Bundling
them is how the temporal part gets implemented as a dropdown at 5pm on the day the list ships.

## The failure this prevents
The foreman moves the 52" stander from Crew A to Crew B on 5/31 because Crew B picked up the
commercial lots. Nobody can record it. In September the owner asks whether the stander was worth
buying; the query says Crew A ran it all season and averaged the two crews' very different
properties together. The answer is confidently wrong, and there is no way to tell from the output
that it is wrong.

## Acceptance criteria
- [ ] Office-only, gated like `/properties` and `/equipment` — crew cannot enter
- [ ] Assign a machine to a crew, with an `assigned_on` date the user sets (backdating is normal —
      the foreman records Monday's move on Wednesday)
- [ ] Release a machine with a `released_on` date and a `reason`, as the *only* way to end an
      assignment. There is no edit-in-place path that mutates an open row's crew
- [ ] The one-open-assignment-per-machine invariant is enforced before the DB rejects it, with a
      readable error naming the crew currently holding it — not a constraint-violation string
- [ ] `released_on` cannot precede `assigned_on` (the DB check exists; the form must say so)
- [ ] Assigning a **carrier** (truck, trailer) works the same as assigning a mower — trucks and
      trailers legitimately stay open across the season boundary while plows close
- [ ] A machine's assignment history is visible as a list of closed spans plus the open one, so a
      reader can see the 5/31 move that makes the comparison possible
- [ ] Tests: the open-row invariant, backdated assignment, release-then-reassign producing exactly
      two rows, and an e2e that moves a machine between crews and sees both spans

## Notes
Depends on TURF-032 only for the machine list to pick from; the two can be worked in either order
if this one ships its own picker.

Crew is still a text string in four places (**TURF-031**), which this ticket inherits — the crew
side of an assignment is a label, not a foreign key. Worth resolving first if TURF-031 is close,
because assignment rows are exactly the kind of history that makes a later crew-identity migration
expensive.

The surfacing of the right-sizing query itself is Slice 6, not here. This ticket only makes the
history writable by a human.
