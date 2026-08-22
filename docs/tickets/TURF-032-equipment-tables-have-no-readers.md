# TURF-032: The equipment tables have no readers — Slice 2's "equipment list" is unbuilt

Slice: 2 — Suspended status, equipment, and assignment
Status: **done** — shipped in f62b46e. Four routes: `/equipment` (grouped by kind, carriers resolved),
`/equipment/new`, `/equipment/[id]/edit`, `/equipment/[id]/assignments`. The 21-value category picker
is a native `<select>` with five real `<optgroup>`s, so the grouping is assertable DOM rather than a
styling choice. `equipment_name_unique_ci` is case-insensitive, and the duplicate-name rejection is an
inline field error rather than a 500 — which required reading the driver's code off `.cause`, because
`error.code` is undefined there and the obvious check silently never matches.
There is deliberately **no delete action**: `crew_equipment_assignments.equipment_id` is
`on delete restrict` precisely because that row is the evidence behind a right-sizing decision.
Disposal is `status = 'sold'` or `'retired'`.
Size: M

## Why
Slice 2's second bullet is "Equipment list, easily edited." The schema shipped, migration 0002
shipped, 16 seeded rows shipped — and **nothing in the running app reads or writes either
equipment table.** An operator cannot see their fleet, add a machine, or mark one sold.

This ticket exists because the gap was also *untracked*, which is the failure `redline`'s third
pass caught for Slice 1 and which TURF-023 records. Unbuilt is a schedule; unbuilt and unrecorded
is a roadmap that overstates what shipped.

## Verified state as of c509de8
- No `/equipment` route. The app has five pages: `/`, `/sign-in`, `/today`, `/properties`,
  `/properties/[id]`.
- No equipment query in `src/db/queries/` — the directory holds properties, properties-list,
  property-activity, todays-route, viewer, visits.
- No equipment Server Action. `src/actions/` holds only `sign-in.ts` and `visits.ts`.
- Every `grep -rln equipment src` hit outside `src/db/schema/` and `src/db/seed/` is either the
  OLD free-text `visits.equipment_used` column (TURF-029) or the `equipment_failure` skip reason.
  Neither touches the new tables.
- So `equipment` and `crew_equipment_assignments` are written once by the seed and read by nothing.

The consequence worth naming: the equipment right-sizing payoff **exists and is proven**, and is
reachable only by typing SQL by hand. Crew A is 13% faster per 1,000 sq ft on the 52" stander
(0.172 hrs) than on the 36" walk-behind (0.197), and that comparison exists only because an
assignment row closed when the machine moved on 5/31. No screen shows it.

## The failure this prevents
The owner buys a used stander in March. There is nowhere to record it, so it goes on the same
paper the property details used to live on — which is the exact three-places-that-disagree problem
this app exists to remove, reintroduced for the fleet. By August, the app's equipment table
describes a fleet that no longer exists, and every costing query that joins it is quietly wrong.

## Acceptance criteria
- [ ] An office-only `/equipment` list route, gated like `/properties` — crew cannot enter it
- [ ] The list shows every machine with category, status, and its carrier if it has one
- [ ] Create and edit a machine from the UI, through a Server Action that authorizes first and
      validates with Zod at the boundary (ADR-0002)
- [ ] The category picker handles all **21** `equipment_category` values without becoming a wall
      of radio buttons — grouped (mowing / trimming / snow / vehicles / other), not a flat list
- [ ] The status lifecycle `active | in_repair | sold | retired` is settable, and a machine is
      never deleted — history joins to it
- [ ] A carrier/attachment relationship is expressible: a plow's `parent_equipment_id` points at
      the truck it is mounted on, and the form can set and clear it. A flat form cannot express
      this, and a naive one will produce orphan plows
- [ ] A machine cannot be its own parent (the DB check exists; the form must not offer it)
- [ ] The four screen states from `docs/standards.md`: loading, empty (with the action that fills
      it), error, populated
- [ ] No money-capable field on any crew-reachable surface; equipment carries a purchase price
- [ ] Tests: the action's authorization path, the parent-cycle rejection, and an e2e that creates
      a machine and sees it in the list

## Explicitly out of scope
Crew↔equipment **assignment** UI — that is TURF-033, and the reasoning for the split is there.
Also out: hour-meter capture (TURF-030), and replacing `visits.equipment_used` free text with a
real reference (TURF-029). This ticket is the fleet record only.

## Notes
`hourly_ownership_cost_micros` is deliberately absent from the schema and must not be added to
this form — see **ADR-0014**. Right-sizing ships on the measured speed number and the trailer-fit
constraint.

"Easily edited" is the expensive half of this ticket, not the list. The list is one query; the
editing is a 21-value picker, a lifecycle, and a self-referential relationship.
