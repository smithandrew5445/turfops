# TURF-031: "Crew" is a text string in four tables, so a rename silently splits a season's data

Slice: 2 exposed it; the fix is one coordinated migration, sized for early Slice 3 or Slice 6 prep.
Status: **done** — migration `0003_crews_table_and_crew_id_fks.sql`. A `crews` table, plus `crew_id` on
all four dependants with the **composite FK `(crew_id, label) → crews (id, name)`** and
`on update cascade`, so renaming a crew rewrites all four tables in one statement instead of silently
splitting a season's data across "Crew A" and "Crew 1". The denormalised label survives beside the id
and is pinned to it, so no read path had to change on the day the migration landed. Four FK constraints
confirmed live.
One consequence worth knowing, and it bites the seed rather than the app: **crew ids on a migrated
database are the MIGRATION's random uuids, not the seed's derived ones**, so every crew-bearing row the
seed or the demo reset writes is remapped through what the database actually holds
(`crewIdsByName`). That is also why `crews` is exempt from the demo purge.
Size: M

Done BEFORE TURF-033 deliberately: assignment rows are exactly the kind of history that makes a
later crew-identity migration expensive, and today the whole backfill is 71 visits, 3 assists,
10 assignments and 1 user.

## Why
There is no `crews` table. A crew is the literal string `'Crew A'`, duplicated across:

| Table | Column |
|---|---|
| `visits` | `assigned_crew` |
| `visit_crew_assists` | `assisting_crew` |
| `crew_equipment_assignments` | `crew` |
| `users` | `assigned_crew` |

Nothing enforces that these agree. The failures are all silent:

- The owner renames "Crew A" to "Luis's crew" in one place. `getRouteForDate` matches on the
  string, so a crew login sees an **empty day** — the worst possible failure on a field screen.
- A typo (`'Crew  A'`, two spaces) creates a second crew that splits the season's revenue and
  hours across both, and the right-sizing before/after silently drops half its visits.
- There is nowhere to record crew size, which TURF-020 needs to make `labor_hours` auditable,
  and nowhere to store the crew colour Slice 2's master address list is meant to be coded by.

Slice 2 deliberately used `text` in `crew_equipment_assignments` rather than adding a fifth
representation or promoting one column in isolation — that keeps the fix a single migration.

## Acceptance criteria
- [x] A `crews` table: `id`, `name` (case-insensitively unique, non-blank), `is_active`,
      `sort_order`, and a **colour** for the master address list (Slice 2 asks for colour-coding)
- [x] Nullable `crew_size` or a crew-membership table, whichever TURF-020 needs — decided with
      that ticket, not guessed here — **DEFERRED to TURF-020 as `visits.crew_size`, deliberately.
      See § crew_size below.**
- [x] All four columns above become `crew_id uuid` FKs with `on delete restrict` (a crew is
      retired, never deleted — it anchors job-costing history)
- [x] The migration backfills by distinct trimmed name in one transaction, and **fails loudly if
      any row cannot be matched** rather than nulling it
- [x] Two names differing only in case or whitespace are reported for manual merge before the
      migration proceeds — they are the bug this ticket exists to stop
- [x] `getRouteForDate` and the crew-scoped visit queries join on `crew_id`; no query string-matches
      a crew name afterwards
- [x] The seed produces the same route for the demo crew login before and after

## How it was built — `drizzle/0003_crews_table_and_crew_id_fks.sql`

**NOT DESTRUCTIVE.** No column dropped, no row deleted.

The four text columns all **survive**, denormalised beside their new `crew_id` and pinned to it by
a **composite foreign key** `(crew_id, <label>) → crews (id, name)` with `on update cascade`. That
choice is what makes this a schema change rather than an application rewrite:

- **A rename now rewrites all four tables in one statement.** The headline failure in this ticket —
  rename in one place, `getRouteForDate` string-matches, crew login opens to an empty day — is
  closed *even for code that still reads the label* (`src/actions/visits.ts`, `src/lib/auth`,
  `src/auth`, and every component). Verified: renaming `Crew A` to `Luis's crew` propagated to all
  46 visits, 3 assists, 7 assignments and 1 user, and the crew's route stayed at 7 stops.
- **Query return shapes are unchanged**, so no component needed editing. Queries expose a crew
  *name* exactly as before; it now comes off the joined `crews` row.
- A `check ((crew_id is null) = (label is null))` on `visits` and `users` closes the MATCH SIMPLE
  hole, where a composite FK is skipped entirely if either column is null.

The migration is ordered gate → create+populate → add nullable → backfill+verify → constrain, so
every constraint is proved by data already in place. `add column … not null` cannot work on a
populated table, which is the one thing drizzle-kit's generated ordering gets wrong here.

### Both gates fire, tested against deliberately dirty scratch data

- **Ambiguity gate** (step 1) aborts before creating anything, on a two-space typo, a case variant,
  and a variant split *across two tables* — the case a per-table check misses:
  `TURF-031 aborted: crew names differing only in case or whitespace need a manual merge first:
  crew a -> Crew  A, Crew A`
- **Backfill guard** (step 4) aborts rather than nulling, naming table, column, value and row
  count: `TURF-031 aborted: rows carry a crew label that matched no crews row:
  visits.assigned_crew='   ' (1 rows)`. Confirmed the row was **not** nulled and the transaction
  rolled back whole.

On the demo today the ambiguity gate finds nothing — two crews, one spelling each. Built anyway,
because it must run correctly on the owner's real data later.

### Proof on a real copy

`pg_dump turfops` into a scratch database, migration applied as a single transaction. Row counts
before → after: visits 71 → 71, visit_status_events 185 → 185, visit_crew_assists 3 → 3,
equipment 16 → 16, crew_equipment_assignments 10 → 10, customers 10 → 10, properties 16 → 16,
users 2 → 2, crews 0 → **2**. Backfill: Crew A 46 visits / 3 assists / 7 assignments / 1 user;
Crew B 25 / 0 / 3 / 0. Zero unmatched rows, zero label-vs-id disagreements.

The demo crew login's route for 2026-08-21 is **byte-identical** before and after (7 stops, same
ids, same order), and again after re-seeding. A migrated database and a from-scratch
`migrate` + `seed` produce structurally **identical schemas**.

### Now unstorable at the database level

Two-space typo, case duplicate, leading/trailing space, blank name, unknown colour token, a label
disagreeing with its id, an id with no label. Deleting a crew with history is `restrict`; deleting
an unused crew is allowed.

## Judgement calls

1. **`sort_order` is worth having, and it orders the office day board's columns** (and the crew
   pickers that follow it). Today the board sorts by `name.localeCompare`, so renaming a crew moves
   its column — the owner reads that board at 6am in a fixed left-to-right order. It is explicitly
   **not** route order; route order is `properties.route_sort_order`, per property (ADR-0009).
2. **The four columns keep their names.** `crew_id` is added *beside* `assigned_crew` /
   `assisting_crew` / `crew`, not instead of. Renaming would have pushed a four-table FK migration
   into `src/components`, `src/actions` and `src/lib/auth` — and the composite FK means the old
   columns cannot drift, so consistency is enforced rather than merely hoped for.
3. **Case-insensitive uniqueness is a `unique index on lower(name)`, in the database.** Application
   code cannot enforce it: the seed, a future admin UI, psql and the backfill are all writers, and
   SELECT-then-INSERT is racy. `divisions`, `equipment` and `users` already do exactly this.
   Whitespace needs the separate `crews_name_normalized` check, since `lower()` does not fold
   interior spaces — `'crew a'` and `'crew  a'` are different strings to a `lower(name)` index, and
   that pair is half the bug this ticket is about.

## `crew_size` — deferred to TURF-020, as `visits.crew_size`

Not added to `crews`, and this is a decision rather than a punt. TURF-020 defines `labor_hours` as
`(departure − arrival) × crew size` and requires the number to be **auditable against the
timestamps of one visit**. Crew composition changes daily — TURF-020's own framing is "was that two
people for 3 hours, or three for 2?", a question about a single visit. A nominal size on `crews`
would be read as the real one by the first report needing a denominator, which is precisely the
unauditable number TURF-020 exists to remove.

`palette` is right that `/board` cannot show revenue-per-worker-hour today. TURF-020 is what
unblocks it, and it is small and additive: `visits.crew_size`, an assisting worker count on
`visit_crew_assists`, and the check constraint tying the three together. The seed **already
computes `labor_hours` from a `crewSize` it has nowhere to store** — `CompleteSpec.crewSize` in
`src/db/seed/data.ts` — so the data to backfill it exists in the seed today.

## Follow-up: the stored crew colour

`crews.color_tone` now exists, `not null`, checked against the five design tokens, and seeded to
**exactly what the current FNV-1a hash already produces** (`Crew A` → snow, `Crew B` → complete) so
applying this repaints nothing. `src/db/schema/crews.test.ts` fails if that stops being true.

What a follow-up must change in `src/components/office/property-list-view-model.tsx` and
`src/db/queries/properties-list.ts` (**`conduit`'s files, not touched here**):

- `getCrewByProperty` already joins `crews`; it should additionally select `crews.colorTone` and
  put it on `PropertyCrewDbRow`.
- `assemblePropertyList` should read that value instead of calling `crewToneFor(name)`.
- `crewToneFor` then has one remaining caller, `day-board.ts` — which should take the tone from the
  same join rather than re-deriving it. Once both are moved, `crewToneFor` and its FNV-1a helper
  can be deleted.
- **The test forbidding "sort the crews and index into a palette" must keep passing.** A stored
  per-row value satisfies it by construction: it cannot depend on which other crews are present.
  Do not replace the hash with anything set-dependent.
- `PropertyListFilters.crew` is still an exact label. Switching it to a crew id is a separate,
  larger change (it is a URL contract), and is not required by this ticket.

## Notes
Promoting `assigned_crew` alone would leave the other three dangling, which is why this is one
ticket and not four. Pairs with TURF-020 (crew size) and TURF-029 (`visit_equipment`) —
TURF-029 is the same "text column that should be an FK" migration and the two can share a commit.
