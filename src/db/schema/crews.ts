import { sql } from 'drizzle-orm'
import {
  boolean,
  check,
  date,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core'

// TURF-031. A crew was the literal string 'Crew A', duplicated across four tables with nothing
// enforcing they agree. This table is the one place a crew is named.
//
// THE FAILURE THIS EXISTS TO STOP, restated because it decides the shape below: the owner renames
// "Crew A" to "Luis's crew" in one place, `getRouteForDate` matches on the string, and a crew
// login opens to an EMPTY DAY on a field screen. The other half is a two-space typo splitting a
// season's revenue and hours across two phantom crews that no report can reconcile.
//
// A CREW IS RETIRED, NEVER DELETED — `is_active`, and every FK into it is `on delete restrict`.
// It anchors job-costing history: the visits, the assists and the equipment assignments a crew
// accumulated are the evidence behind every right-sizing and keep/drop decision, and a delete
// that cascaded them away would silently delete the analysis rather than the label. Same
// reasoning as `divisions`, and deliberately the same mechanism, so there is one pattern here
// and not two.
//
// WHAT A CREW IS NOT: a roster. Crew composition changes daily (TURF-020), so the number of
// people who showed up is a fact about the VISIT, not about this row. There is deliberately no
// `crew_size` column here — see the note below `sortOrder`. Who is nominally on a crew, with dates,
// is `crew_person_assignments` (TURF-069).

/**
 * The crew's swatch on the master address list.
 *
 * TEXT WITH A CHECK, NOT A pgEnum, and that is a considered choice. These five values are design
 * TOKENS that already ship a light and a dark variant clearing WCAG AA in both schemes
 * (src/app/globals.css); the set belongs to the design system and `palette` owns it. A pgEnum
 * would make adding a sixth tone a migration plus a `alter type … add value` that cannot run in
 * a transaction, to record a fact the CSS already decides. A check constraint keeps the database
 * honest — an unrenderable tone is still rejected — at no portability cost.
 *
 * The five values are duplicated from CREW_TONES in
 * src/components/office/property-list-view-model.tsx rather than imported: a schema module must
 * not import a `.tsx` (ADR-0001 layering runs the other way). Kept in step by
 * src/db/schema/crews.test.ts, which fails if the two lists diverge.
 */
export const CREW_TONE_VALUES = ['complete', 'snow', 'landscape', 'skipped', 'idle'] as const

export const crews = pgTable(
  'crews',
  {
    id: uuid('id').primaryKey().defaultRandom(),

    /**
     * What the owner calls this crew — "Crew A" today, "Luis's crew" after a rename.
     *
     * A RENAME IS NOW AN UPDATE TO THIS ONE ROW, and that is the whole point of the ticket. The
     * four dependent tables each keep a denormalised copy of this string alongside their
     * `crew_id`, tied to it by a COMPOSITE foreign key `(crew_id, <name column>) → (id, name)`
     * with `on update cascade`. So renaming here rewrites all four copies inside the same
     * statement, and no writer can ever store a copy that disagrees. That is what makes the
     * empty-day failure unreachable rather than merely unlikely, including for the code that
     * still reads the label (src/actions, src/lib/auth — files this ticket does not own).
     */
    name: text('name').notNull(),

    // Retired, not deleted. A retired crew must stay joinable forever, so this filters PICKERS
    // and never the analysis joins.
    isActive: boolean('is_active').notNull().default(true),

    /**
     * Display order — and this is judgement call 1 from the ticket brief, answered rather than
     * inherited from `divisions` by reflex.
     *
     * IT ORDERS THE OFFICE DAY BOARD'S COLUMNS, and the crew pickers that follow it. `divisions`
     * has the same column for the same reason and `getRouteForDate` already sorts by it, so the
     * board is the one screen that currently orders crews at all — today by
     * `name.localeCompare` (src/db/queries/day-board.ts), which is alphabetical and therefore
     * hostage to the label. Rename "Crew A" to "Luis's crew" and the column jumps from first to
     * last; the owner reads that board at 6am in a fixed left-to-right order and a column that
     * moves because a name changed is a column he mis-reads.
     *
     * IT IS EXPLICITLY NOT ROUTE ORDER. Route order is `properties.route_sort_order`, per
     * property, manually sequenced (ADR-0009) — a crew has no position on a route sheet, it HAS
     * a route sheet. Naming this `sort_order` rather than `route_order` keeps that distinction
     * legible, and matches `divisions.sort_order` so the two mean the same thing.
     *
     * Default 0, like `divisions`: a new crew sorts first-equal and the name tiebreak below
     * keeps the order stable until the owner sequences it.
     */
    sortOrder: integer('sort_order').notNull().default(0),

    /**
     * The crew colour the master address list is coded by (Slice 2).
     *
     * NOT NULL WITH NO DEFAULT: a crew with no colour is a row the list cannot draw, and
     * defaulting it would give every crew the same swatch — which is worse than no colour,
     * because it looks like information and is not.
     *
     * Stored rather than derived, and the reason is the bug the derivation cannot fix. Today the
     * tone is an FNV-1a hash of the normalized label (`crewToneFor`, properties-list.ts), which
     * is stable per label — but it is stable per LABEL, so a rename silently recolours the crew,
     * and two crews can collide on one tone with no way to separate them. A stored value the
     * owner can set fixes both.
     *
     * WHAT MUST NOT COME BACK: "sort the crews present and index into a palette". That recolours
     * everyone the moment a crew appears or drops out of the result set, and there is a test
     * forbidding it (properties-list.test.ts § 'does not depend on which other crews exist').
     * A stored per-row value satisfies that test by construction — it cannot depend on the set.
     */
    colorTone: text('color_tone').notNull(),

    // The last day the owner said this crew's roster was still right without changing it (TURF-069).
    // It answers the "nothing has changed here since…" question, which nothing else could clear.
    rosterConfirmedOn: date('roster_confirmed_on'),

    // There is deliberately NO `crew_size` HERE. TURF-020 defines `labor_hours` as
    // `(departure − arrival) × crew size` and requires the number to be AUDITABLE against the
    // timestamps of one visit. Crew composition changes daily — TURF-020's own "was that two
    // people for 3 hours or three for 2" is a question about a single visit — so the honest home
    // is `visits.crew_size`, which that ticket adds, plus an assisting worker count on
    // `visit_crew_assists`. A nominal size stored here would be read as the real one by the
    // first report that needed a denominator, which is exactly the unauditable number TURF-020
    // exists to remove. See docs/tickets/TURF-031 § Notes for the full reasoning.

    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    /**
     * CASE-INSENSITIVE UNIQUENESS IN THE DATABASE — judgement call 3, decided as a unique index
     * on `lower(name)` rather than application code.
     *
     * The ticket calls two names differing only in case or whitespace "the bug this ticket exists
     * to stop", and application code cannot stop it: the seed script, a future admin UI, psql,
     * and the backfill in migration 0003 are all writers, and `divisions`/`equipment`/`users`
     * already enforce their own case-insensitive uniqueness exactly this way. An
     * application-level check is also racy — two concurrent inserts of "Crew C" and "crew c"
     * both pass a SELECT-then-INSERT and both commit.
     *
     * NOT PARTIAL on an `is_active` or `deleted_at` predicate, unlike `equipment_name_unique_ci`.
     * There is no soft delete here (a crew is retired, and retirement does not free the name),
     * and a retired "Crew A" must keep its name reserved: reusing it would merge two different
     * crews' job-costing history under one label, which is the same silent split the ticket is
     * about, running in reverse.
     *
     * WHITESPACE is handled by the check constraints below rather than here — `lower()` does not
     * fold interior spaces, so 'Crew  A' would slip past a `lower(name)` index alone. See
     * `crews_name_normalized`.
     */
    uniqueIndex('crews_name_unique_ci').on(sql`lower(${t.name})`),

    /**
     * The composite-FK target. Required by Postgres: a foreign key must reference a UNIQUE or
     * PRIMARY KEY constraint, and `(crew_id, name)` on the four dependent tables references
     * `(id, name)` here. Redundant as a uniqueness claim — `id` is already the primary key — and
     * present purely so the four `on update cascade` constraints that keep the denormalised
     * labels honest are creatable at all.
     */
    unique('crews_id_name_unique').on(t.id, t.name),

    // Serves the crew picker and the board's column order:
    // select … from crews where is_active order by sort_order, name.
    index('crews_active_sort_idx').on(t.isActive, t.sortOrder, t.name),

    check('crews_name_not_blank', sql`length(btrim(${t.name})) > 0`),

    /**
     * THE TYPO GATE. `name` must equal its own normalized form: no leading or trailing
     * whitespace, and no run of two or more interior whitespace characters.
     *
     * This is the constraint that makes 'Crew  A' (two spaces) unstorable, and it is the second
     * half of the ticket's headline bug — the half a `lower(name)` unique index cannot catch,
     * because 'crew a' and 'crew  a' are genuinely different strings to `lower()`. With both in
     * place, the two spellings that would split a season's revenue across two phantom crews are
     * rejected at the database rather than reported by a later audit.
     *
     * A CHECK, not a normalizing trigger. A trigger that silently rewrote the operator's input
     * would make the stored name differ from what they typed, and the composite FKs cascade
     * whatever lands here into four tables — so a surprise rewrite would be a surprise rewrite
     * of 71 visit rows. Rejecting is the honest direction.
     */
    check(
      'crews_name_normalized',
      sql`${t.name} = btrim(regexp_replace(${t.name}, '\\s+', ' ', 'g'))`,
    ),

    // An unrenderable tone is a crew the master address list cannot draw. The list is generated
    // from CREW_TONE_VALUES so the constraint and the tokens cannot drift apart in this file.
    check(
      'crews_color_tone_known',
      sql.raw(
        `color_tone in (${CREW_TONE_VALUES.map((tone) => `'${tone}'`).join(', ')})`,
      ),
    ),
  ],
)
