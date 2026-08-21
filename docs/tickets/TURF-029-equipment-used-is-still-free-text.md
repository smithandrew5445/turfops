# TURF-029: `visits.equipment_used` is free text, so right-sizing can only be answered per crew, not per visit

Slice: 2 — deliberately deferred out of it. Must land before Slice 6 builds the right-sizing report.
Status: todo
Size: M

## Why
Slice 2 introduced the `equipment` table and `crew_equipment_assignments`, so
"which mower was crew A running in June" is now a query. `visits.equipment_used` was left
as `text` and is **not** an FK.

That is a real limit, not a cosmetic one. Right-sizing can currently be computed by joining
a visit's date against the crew's assignment range — which is the roadmap's stated question
and it works. What it cannot do is answer the *per-visit* version: "on this particular lawn
the crew took the walk-behind out of the trailer instead of the stander". Today the only
record of that is a string a foreman typed.

## Why it was deferred rather than done
1. **A migration cannot invent the FKs for history that already exists.** 70 seeded visits and
   every real visit the owner has entered carry strings like `'60" Scag, 52" Toro, 2x trimmer,
   blower'` — **multiple machines and quantities in one column**. A single `equipment_id` FK
   cannot represent it, so the correct target is a `visit_equipment` join table
   (`visit_id`, `equipment_id`, nullable `hours`), which is a new table, not an ALTER.
2. `visits.assigned_crew` is still text too (TURF-031). Doing both promotions at once is one
   coordinated migration; doing them separately is two half-migrations.
3. Nothing reads it yet. No screen and no report selects `equipment_used` for anything but
   display.

## The mitigation already in place
`src/db/seed/equipment.ts` names every machine to match the strings in
`src/db/seed/data.ts` exactly (`'52" Toro'`, `'60" Scag'`, `'36" walk-behind'`, `'9\' V-plow'`).
So the backfill is a name match against real rows rather than guesswork. **Keep that
convention when adding equipment by hand** — it is the thing that makes this ticket cheap.

## Acceptance criteria
- [ ] A `visit_equipment` join table exists: `visit_id`, `equipment_id`, nullable quantity/hours,
      with an FK on both sides and `restrict` on the equipment side (a completed visit is a record)
- [ ] Unique on (`visit_id`, `equipment_id`) — a second row would double-count machine hours
- [ ] A backfill script matches existing `equipment_used` strings to `equipment.name`, and
      **reports every string it could not match rather than dropping it**
- [ ] `equipment_used` is retained (not dropped) until the backfill has been reviewed — the
      original foreman text is the only evidence of what the matcher got wrong
- [ ] The Slice 6 right-sizing query is rewritten to prefer the per-visit join and fall back to
      the assignment range only where no per-visit row exists
- [ ] Billable equipment hours (TURF-017) hang off this table, not off `visits` — a skid steer
      and a truck-plus-plow on one visit bill at different rates
- [ ] The matcher records **every machine named in the string, including attachments**, and
      does not collapse an attachment onto its carrier — see the amendment below

## Amendment, 2026-08-21 — `parent_equipment_id` does NOT replace this ticket

`equipment.parent_equipment_id` landed in Slice 2 (green-thumb's ruling: a plow is its own row,
and gear reaches a crew via the trailer or truck it rides on). It is worth stating explicitly
that this does **not** make TURF-029 unnecessary, because the two answer different questions:

- `parent_equipment_id` answers *"what is on that machine / on that trailer right now"* — a
  single mutable pointer, correct only as of today. It is not history.
- `crew_equipment_assignments` answers *"which crew had it, over what dates"*.
- Neither answers *"which machines were used on THIS visit"*, which is what right-sizing needs
  per-visit and what `equipment_used` is still a typed string for. Only `visit_equipment` does.

Two concrete consequences for the work as specified above:

1. **The seed strings got easier to match, not harder.** `'8\' straight blade, F-250'` now maps
   onto two real rows — the `plow` and the `truck` — where before it mapped onto one
   `plow_truck` row that was a fiction. The matcher should produce **two** `visit_equipment`
   rows for it. Do not use `parent_equipment_id` to "simplify" that into one row on the truck:
   the plow's own row is how the office learns a $8,400 blade pushed fourteen nights, which is
   the capital-allocation question the split existed to make askable.
2. **Do not auto-expand a carrier into its contents.** A visit that names the mowing trailer
   must not silently gain a `visit_equipment` row for every trimmer parented to it. `parent`
   means "lives on", not "was used" — the trimmer may have stayed on the trailer all day. An
   inferred usage row is indistinguishable from a recorded one once it is written, and it would
   inflate exactly the hours TURF-017 bills from.

Otherwise the ticket is unchanged: still a join table, still the right target, still blocked on
nothing but being scheduled.

## Notes
Pairs with TURF-017 (billable equipment hours) and TURF-031 (`crews` table). TURF-017's
acceptance criterion "which equipment the hours were billed for is identifiable" is
**satisfied by this table**, so build them together.
