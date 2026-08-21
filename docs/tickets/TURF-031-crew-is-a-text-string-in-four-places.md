# TURF-031: "Crew" is a text string in four tables, so a rename silently splits a season's data

Slice: 2 exposed it; the fix is one coordinated migration, sized for early Slice 3 or Slice 6 prep.
Status: todo
Size: M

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
- [ ] A `crews` table: `id`, `name` (case-insensitively unique, non-blank), `is_active`,
      `sort_order`, and a **colour** for the master address list (Slice 2 asks for colour-coding)
- [ ] Nullable `crew_size` or a crew-membership table, whichever TURF-020 needs — decided with
      that ticket, not guessed here
- [ ] All four columns above become `crew_id uuid` FKs with `on delete restrict` (a crew is
      retired, never deleted — it anchors job-costing history)
- [ ] The migration backfills by distinct trimmed name in one transaction, and **fails loudly if
      any row cannot be matched** rather than nulling it
- [ ] Two names differing only in case or whitespace are reported for manual merge before the
      migration proceeds — they are the bug this ticket exists to stop
- [ ] `getRouteForDate` and the crew-scoped visit queries join on `crew_id`; no query string-matches
      a crew name afterwards
- [ ] The seed produces the same route for the demo crew login before and after

## Notes
Promoting `assigned_crew` alone would leave the other three dangling, which is why this is one
ticket and not four. Pairs with TURF-020 (crew size) and TURF-029 (`visit_equipment`) —
TURF-029 is the same "text column that should be an FK" migration and the two can share a commit.
