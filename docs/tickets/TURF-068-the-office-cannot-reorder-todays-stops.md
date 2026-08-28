# TURF-068: the office cannot reorder today's stops

**Status:** **done** — 2026-08-28. `visits.display_sequence` (migration 0010), `reorderRoute`, and a
per-row button pair on `/board`. Verified against the demo database: Crew A's 7 stops reversed
gap-based, Crew B untouched, and the crew screen reflects it.
**Size:** M
**Filed:** 2026-08-28
**Depends on:** None

## Problem

**Route order is entirely seed data.** `properties.route_sort_order`
(`src/db/schema/properties.ts:126`, `default 0`) is written by exactly one place in the codebase —
`src/db/seed/data.ts` (:296, :618, and the literal table at :324-582). No Server Action, no form, no
route writes it. `createProperty` deliberately leaves the default and
`src/actions/properties.test.ts:313` pins that with
`expect(lastWrite()).not.toHaveProperty('routeSortOrder')`.

`/today` sorts by `divisions.sort_order`, `properties.route_sort_order`,
`properties.address_line1`, `visits.id` (`src/db/queries/todays-route.ts:237-243`) and then assigns
`sequence` positionally. So the demo's realistic-looking route order is inherited wholesale from the
seed, and **every property created through the UI lands at position 0 within its division**,
tie-broken alphabetically — at the front of the route, not at a place anyone chose.

The workaround for a dispatcher today is a phone call, a sticky note, or lying to the app.

## The ruling: the sequence goes on the VISIT, not the property

`properties.route_sort_order` is the wrong thing to build a UI against, and **ADR-0009 already said
so** (:56-59):

> `route_sort_order` is per **property**, not per day or per crew. So it is one global driving
> order, not a per-day sequence. […] It will not express "today crew 2 takes the north half in
> reverse". **When that need is real, the fix is a sequence on the visit** rather than an optimizer.

That need is now real, and three properties of this codebase make it the only coherent answer:

1. **Visits are individually mutable** (CLAUDE.md). Rain reshuffles today, not the standing route.
2. **Cross-crew help is per visit, not per property** (CLAUDE.md, and
   `src/db/queries/day-board.ts:288-314` implements it). A per-day dispatch decision has to attach to
   the day.
3. **The board already renumbers per crew** (`day-board.ts:161-166`), because "you're on stop 3" has
   to mean the same stop at both ends of a radio call. The displayed `sequence` is *derived* from the
   sort, never stored — which is exactly the shape the write side should mirror.

So: a nullable per-visit sort key, layered *under* the standing order rather than replacing it. The
standing route stays seed-only in this slice and that is deliberate, not an omission — reordering it
is a 150-row bulk operation on a hot table, done rarely, and better served by a future
human-reviewed batch write than by a drag UI.

## What to build

### Schema — additive, one nullable column

```sql
alter table visits add column display_sequence integer;
```

**Nullable is the whole design.** Null means "fall back to the property's standing
`route_sort_order`", so every existing visit and every newly-created visit behaves exactly as it does
today. The new sort:

```
order by divisions.sort_order asc,
         properties.route_sort_order asc,
         visits.display_sequence asc nulls last,
         properties.address_line1 asc,
         visits.id asc
```

**Sequenced stops sort ahead of unsequenced ones**, which is correct: a stop the office explicitly
placed at position 3 must not shuffle back to 8 because five unsequenced stops were added after.

**No unique constraint, no check, no FK.** It is a sort key, not a position — ties break on
`visits.id` and gaps are fine. **No index initially**: the query already filters to one date and a
day is tens of rows, which sort in memory faster than Postgres can seek an index. Add it when a plan
says to.

### Writes — gap-based, never dense

Write `10, 20, 30, …`. ADR-0009:60-62 names this explicitly as the thing worth doing if reordering
became frequent, and it now has. **Do not conflate `display_sequence` with `sequence`**: `sequence`
(`todays-route.ts:246`) is a derived, dense, 1-based display position; `display_sequence` is a sparse
stored sort key. Renumber only when no gap can be found.

### UI — on `/board`, and nowhere else

A reorder control on each stop row, scoped to the crew column it appears in. `/board` already renders
the whole day grouped by crew and is the office's dispatch screen; a second screen would mean a
second query, a second permission surface, and a second place for the day's data to be stale.

**Not on `/properties`.** That list filters by crew as a colour hint but does not GROUP by crew
(`src/db/queries/properties-list.ts`), so reordering it would interleave Crew A's stop 3 with Crew
B's stop 1 — different routes, meaningless order.

**Not on `/today`.** Dispatch sets the route; the crew reads it. Making route order crew-editable
would let a tablet reorder its own day, which is the opposite of the decision.

## What does NOT ship in this slice

- **Any write to `properties.route_sort_order`.** Standing order stays seed-only. The trigger for a
  route-editor screen is standing-order edits becoming frequent, which has not happened.
- **Any write to a visit on a date other than today.** Reordering a day the crew already drove is
  revisionist history on what is partly a financial and liability record.
- **Bulk operations** — no "reorder all crews", no "copy yesterday's order", no renumber-all.
- **Optimization or drive-time suggestions.** No drive-time data exists yet, and per-request routing
  APIs are rejected outright (ADR-0009 § Rejected). The office drags; the system remembers.

Cut permanently: any routing API or optimizer, and multi-day/recurring-pattern reordering (which
would have to write back to an `agreements` table that does not exist, and would violate individual
mutability if it did).

## Traps

1. **The reflexive build is a drag UI on `/properties` writing `route_sort_order`,** because the
   column exists and the list already renders. It is wrong for all three reasons above, and the
   write pattern is the worst part: renumbering 150 indexed rows on every drag.
2. **`display_sequence` is not a position.** Treating it as dense and 1-based reintroduces the
   renumber-everything problem the gap-based scheme exists to avoid.
3. **A new column is a new input-validation surface.** The status-transition actions
   (`complete`, `skip`) must not accept `display_sequence` in their payloads, or a hand-crafted POST
   could reorder the route by "completing" a stop. Every visit mutation schema needs to reject it
   explicitly, not merely ignore it.
4. **Reschedule needs no special handling, and this is worth verifying rather than assuming.**
   `rescheduleVisit` does not mutate the original — it skips it and INSERTS a replacement
   (`src/actions/visits.ts:764-790`). So a rescheduled stop arrives on its new day with
   `display_sequence` null and falls back to the standing order, which is the desired
   clear-on-reschedule behaviour, for free. Assert it rather than trusting this paragraph.
5. **This is one axis of dispatch, not "dispatch done".** Crew size (TURF-020) and materials capture
   (TURF-028d) are separate standing gaps in Slice 1. Shipping this must not be written up as
   completing route management.

## Acceptance criteria

- [x] Migration adds `visits.display_sequence integer` (nullable), and `npm run test:db` proves a
      null value still sorts by the standing order — `integration/route-sequence.test.ts`, 6 tests
- [x] The office can reorder one crew's stops for today from `/board`, and `/today` reflects it
- [x] Reordering Crew A does not change Crew B's order
- [x] A visit with a `display_sequence` sorts ahead of unsequenced visits in the same division
- [x] Writes are gap-based (`10, 20, 30, …`), asserted directly rather than inferred from ordering
- [x] The action rejects a date other than today, and rejects a visit not on the named crew
- [x] `display_sequence` is not accepted by any status-transition action — no schema mentions it, and
      Zod strips unknown keys by default, so a payload carrying it is discarded before the write
- [x] A rescheduled visit lands on its new day unsequenced — verified in the source rather than
      assumed: `rescheduleVisit` INSERTS a replacement and its `values()` never names the column
      (`src/actions/visits.ts`), so clear-on-reschedule is free
- [x] `revalidatePath` covers `/board` AND `/today`
- [x] Authorized on `visit:write:schedule`; a crew session sees no reorder control

## How it was actually built, and the four things found only by running it

**Buttons, not drag-and-drop**, and that was a deliberate reversal of the obvious choice. A native
`<button>` is keyboard-operable and announced for free, works with no JavaScript, and an accessible
drag implementation needs exactly this as its keyboard affordance anyway — so drag would have been
strictly additional surface. The real edit on a rain day is "this one goes earlier", which is one tap
either way.

1. **Drizzle binds an embedded number as untyped, so Postgres inferred the whole `CASE` as `text`**
   and rejected the assignment with SQLSTATE 42804. Each branch needs `::int`. Nothing in the type
   system catches this — it is the standing cost of dropping to raw `sql`.
2. **A hardcoded seed date detonated mid-build.** `addScheduled({ key: 'hollen-mow-2026-08-28' })`
   collided with the derived cadence the moment the clock reached that date (the cadence ends ON
   TODAY), producing two rows with one primary key and killing the seed with SQLSTATE 21000. Not a
   drifted date — **the moving date caught up with the fixed one.** Fixed by deriving it, and
   `src/db/seed/data.test.ts` now asserts no duplicate visit ids plus a horizon on future rows.
3. **`String(error)` was hiding every Postgres diagnostic.** Diagnosing that seed failure took five
   attempts, every one defeated by the output rather than the bug: the message is the whole 40KB
   statement and the one line naming the cause scrolls past. `src/db/seed/run.ts` now prints
   `severity`/`code`/`detail`/`constraint_name` separately — and they live on Drizzle's `cause`, not
   on the error.
4. **The fix in (2) introduced a forward-drifting orphan.** `staleVisitIds` walks the anchor
   BACKWARDS only, so seeding on day N wrote `TODAY + 7` and seeding on N+1 left it behind. Caught by
   `integration/stale-anchor-purge.test.ts` reporting 72 visits where the seed defines 71 — one row,
   which is what an unnoticed leak looks like on day one.

Also: the two tests in `e2e/route-order.spec.ts` both mutate Crew A, so the file needs
`mode: 'serial'` IN ADDITION to `withSeededDayLock` — the lock excludes other files and cannot order
tests within one.

## Notes

- Filed 2026-08-28 after the question "how does the office schedule stops for today in the demo?"
  exposed that it does not, beyond creating the visit.
- The related copy defect is **TURF-067**, whose third item is the `createProperty` comment
  justifying the unwritten column by deferring to "the route sheet where the whole day's order is
  visible." This ticket builds that screen; when it lands, that comment becomes a pointer here.
- ADR-0009 needs a consequence appended rather than superseding: the per-visit sequence is the
  escape hatch the ADR itself specified, so the decision holds and its stated limit is being taken
  up as written.
