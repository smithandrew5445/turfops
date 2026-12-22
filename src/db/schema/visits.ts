import { sql } from 'drizzle-orm'
import {
  boolean,
  check,
  date,
  foreignKey,
  index,
  integer,
  numeric,
  pgEnum,
  pgTable,
  smallint,
  text,
  timestamp,
  unique,
  uuid,
  bigint,
} from 'drizzle-orm/pg-core'
import { crews } from './crews'
import { divisions } from './divisions'
import { properties } from './properties'

export const visitStatus = pgEnum('visit_status', [
  'scheduled',
  'in_progress',
  'complete',
  'skipped',
  'canceled',
])

// Snow is not "mowing in winter" — trigger, pricing, materials and liability data all
// differ (docs/domain-rules.md §4), so the service type is on the visit and drives which
// of the conditional columns below are expected to be populated.
export const serviceType = pgEnum('service_type', [
  'mowing',
  'cleanup_spring',
  'cleanup_fall',
  'snow',
  'landscape',
  'treatment',
])

// Geofenced capture is deferred (Slice 4) but writes to these SAME columns. Recording the
// source now is what makes that a new writer rather than a migration, and lets the two
// methods be compared for accuracy afterwards.
export const timestampSource = pgEnum('timestamp_source', ['manual', 'geofence'])

// An enumeration, not free text, because "how many mows did rain cost us in July" is a
// report the operator actually runs. Free text cannot be grouped.
export const skipReason = pgEnum('skip_reason', [
  'rain',
  'snow_below_trigger',
  'equipment_failure',
  'customer_request',
  'gate_locked_no_access',
  'unsafe_conditions',
])

export const cancelReason = pgEnum('cancel_reason', [
  'customer_canceled_service',
  'scheduling_error',
  'crew_unavailable',
  'duplicate',
  'converted_to_different_service',
])

export const visits = pgTable(
  'visits',
  {
    id: uuid('id').primaryKey().defaultRandom(),

    // `restrict`: a completed visit is a financial and legal record. Deleting a property
    // must never cascade away the history that proves work was done and billed.
    propertyId: uuid('property_id')
      .notNull()
      .references(() => properties.id, { onDelete: 'restrict', onUpdate: 'cascade' }),

    divisionId: uuid('division_id')
      .notNull()
      .references(() => divisions.id, { onDelete: 'restrict', onUpdate: 'cascade' }),

    // Nullable and, for now, unconstrained: recurrence is not in Slice 1, so there is no
    // `agreements` table to point at yet. Every row is null until TURF-0xx creates that
    // table, at which point `add constraint … foreign key` is a non-destructive ALTER —
    // no backfill, nothing to rewrite. Null also stays correct permanently for one-offs
    // (cleanups, special projects), which never have an agreement.
    agreementId: uuid('agreement_id'),

    // Same additive reasoning as agreement_id: billing is a later slice. Non-null here
    // will mean "already on an invoice", which is what blocks edits to revenue.
    invoiceId: uuid('invoice_id'),

    serviceType: serviceType('service_type').notNull(),

    // A calendar date, not a timestamptz: a visit is scheduled for "Tuesday", not for
    // 09:00Z. Storing an instant would shift the day across DST and make the route sheet
    // wrong twice a year.
    scheduledDate: date('scheduled_date').notNull(),

    status: visitStatus('status').notNull().default('scheduled'),

    /**
     * THE CREW BOOKED ON THIS VISIT. TURF-031 promoted it from free text to an FK.
     *
     * `restrict`: a crew anchors job-costing history and is retired, never deleted (crews.ts).
     *
     * Nullable, deliberately and unchanged from Slice 1: a visit can be created before dispatch
     * decides who takes it, and the office board has an "Unassigned" column that exists to show
     * exactly those rows at 6am. `visits_complete_requires_costing` below is what makes the crew
     * mandatory by the time it matters — a visit cannot reach `complete` without one.
     */
    crewId: uuid('crew_id').references(() => crews.id, {
      onDelete: 'restrict',
      onUpdate: 'cascade',
    }),

    /**
     * The crew's NAME, denormalised — and it is not the source of truth any more.
     *
     * KEPT RATHER THAN DROPPED, and this is judgement call 2 from the ticket brief. The column
     * name stays `assigned_crew`; the new column beside it is `crew_id`. Two reasons:
     *
     *  1. It keeps every query's RETURN SHAPE stable. `getRouteForDate`, the day board and the
     *     property list all hand a crew NAME to their view models, and the field screen, the
     *     board columns and the action bar render it. Renaming or removing this column would
     *     turn a schema migration into an edit to src/components, src/actions and src/lib/auth —
     *     files this ticket does not own — and a four-table FK migration is not the change to
     *     bundle a UI refactor into.
     *  2. It cannot drift. `visits_crew_fk` below is a COMPOSITE foreign key on
     *     `(crew_id, assigned_crew)` referencing `crews (id, name)`, so this string is
     *     physically incapable of naming anything other than the crew `crew_id` points at, and
     *     `on update cascade` rewrites it when the crew is renamed. That is what closes the
     *     ticket's headline failure — the rename that gave a crew login an empty day — even for
     *     the code still matching on the label.
     *
     * The pairing check below is what makes that guarantee total: a composite FK is MATCH SIMPLE
     * by default, so a row with `crew_id` set and this column null would skip the constraint
     * entirely. Both null (unassigned) or both set (assigned); never one of each.
     */
    assignedCrew: text('assigned_crew'),

    /**
     * WHERE THE OFFICE PUT THIS STOP IN TODAY'S ROUTE (TURF-068).
     *
     * THE ESCAPE HATCH ADR-0009 SPECIFIED, taken up as written rather than superseding it:
     *
     *   "`route_sort_order` is per property, not per day or per crew … it will not express
     *   'today crew 2 takes the north half in reverse'. When that need is real, the fix is a
     *   sequence on the visit rather than an optimizer."
     *
     * NULLABLE IS THE WHOLE DESIGN. Null means "fall back to the property's standing
     * `route_sort_order`", so every visit that existed before this column, and every visit
     * created without touching the board, sorts exactly as it did. Nothing was backfilled and
     * nothing needed to be.
     *
     * A SORT KEY, NOT A POSITION, and conflating the two is the trap this comment exists to
     * prevent. `sequence` in `getRouteForDate` is a DERIVED, dense, 1-based display number
     * assigned positionally after the ORDER BY; this is a SPARSE stored value written in gaps of
     * ten. So there is deliberately no unique constraint (ties break on `visits.id`), no check on
     * the range, and gaps are the normal state rather than corruption — which is what lets a stop
     * be inserted between two others without rewriting every row after it (ADR-0009 names
     * gap-based ordering as the thing worth doing if reordering became frequent; it has).
     *
     * NO INDEX. The read filters to one date and excludes deleted rows first, so a day is tens of
     * rows and sorting them in memory beats seeking an index. Add one when a query plan asks.
     *
     * PER DAY, NOT STANDING, and that is the point rather than a limitation. Visits are
     * individually mutable (CLAUDE.md) — a rained-out morning reshuffles today and must not touch
     * the route the crew drives every other week. A stop that is ALWAYS third belongs on the
     * property, not here.
     */
    displaySequence: integer('display_sequence'),

    // Foreman-recorded, to the nearest few minutes, often at end of route. Deliberately
    // NOT per-worker punch in/out — that is enterprise construction ceremony this trade
    // does not run (§2). Required on a snow visit for slip-and-fall defence.
    arrivalAt: timestamp('arrival_at', { withTimezone: true }),
    arrivalSource: timestampSource('arrival_source'),
    departureAt: timestamp('departure_at', { withTimezone: true }),
    departureSource: timestampSource('departure_source'),

    // (departure - arrival) x crew size, stored rather than derived because the foreman
    // must be able to override it for breaks or cross-crew help.
    laborHours: numeric('labor_hours', { precision: 6, scale: 2 }),

    /**
     * HOW MANY PEOPLE WERE ON SITE — the denominator `labor_hours` is meaningless without.
     *
     * TURF-020. `labor_hours` is DEFINED as (departure - arrival) x crew size, and until this
     * column existed the crew size was nowhere in the database. So the one number every
     * profitability query divides by could not be checked against the timestamps that supposedly
     * produced it: 6.00 labor hours on a 3-hour visit is two people, or a typo, and nothing said
     * which. `visits_labor_hours_reconcile` below is what closes that.
     *
     * ON THE VISIT, NOT ON `crews` — decided by TURF-031, which added a real `crews` table and
     * deliberately left crew size off it. Crew composition changes daily: somebody calls out, a
     * third hand comes along on a big property. A nominal size on `crews` would be read as the
     * real one by the first report needing a denominator, which is exactly the unauditable number
     * this column exists to remove. The question "was that two people for 3 hours or three for 2?"
     * is a question about ONE VISIT.
     *
     * `smallint`, not `integer`: this counts people in a pickup truck. Bounded 1..20 below —
     * generous for a crew of two to four, and still tight enough that a fat-fingered 22 is caught
     * rather than silently halving every per-worker figure for that week.
     *
     * Nullable, because a scheduled visit has no crew size yet and a historical row may never get
     * one. Required at `complete` by `visits_complete_requires_costing`.
     */
    crewSize: smallint('crew_size'),

    /**
     * Who was at this stop, as the crew typed it (TURF-069). Optional, and null on most visits.
     *
     * TEXT, never a reference to `crew_person_assignments`, and never filled in from it: the roster is
     * usually wrong on a snow night, and copying it here would turn a stale list into a record. It does
     * not feed `crew_size` either.
     */
    whoWasHere: text('who_was_here'),

    equipmentUsed: text('equipment_used'),

    // Integer microdollars (see src/lib/money.ts), never float. bigint because int4 overflows
    // at $2,147.48. Nullable on purpose: a seasonal flat snow contract bills
    // the season, so an individual push legitimately generates no separate revenue — which
    // is different from "we forgot to enter it".
    revenueMicros: bigint('revenue_micros', { mode: 'bigint' }),

    // Office-entered or derived once per-worker pay rates exist. Office-only, never shown
    // on a crew screen (CLAUDE.md).
    laborCostMicros: bigint('labor_cost_micros', { mode: 'bigint' }),

    /**
     * "accumulation" is the trade term (§7). Snow only — it decides billing on a per-inch
     * tiered contract, so it is measured, not estimated.
     *
     * INCHES CLEARED ON THIS PASS, never the storm total. On a long storm the crew plows at
     * 11pm, 3am, and 7am — three visits. Recording 2/3/2 (this pass) rather than 7/7/7 (storm
     * total) is the difference between three low-tier pushes and three top-tier pushes on a
     * per-inch contract, which is several hundred dollars per account. The next reader will
     * assume storm total, so it is stated here (green-thumb).
     *
     * 0 ON A COMPLETED VISIT IS A SALT-ONLY RUN — ice or freezing rain, a real billable event with no
     * plowable depth (the crew's "Under 1″ / ice" preset, TURF-014). A stop NOT serviced because it
     * fell short of the trigger is a skip with `snow_below_trigger`, not a 0 here.
     */
    accumulationInches: numeric('accumulation_inches', { precision: 4, scale: 1 }),

    // Interim text capture: mowing uses no billable materials, but snow always does (salt)
    // and treatment/landscape usually do. Structured line items (material FK, quantity)
    // are a later, additive table; a nullable text column plus the two cost columns keeps
    // "50 lbs salt — $8 cost, $35 billed" recordable today without guessing that schema.
    materialsUsed: text('materials_used'),
    /**
     * An ESTIMATED cost, not a measured one — and the distinction has to survive into the
     * report that reads it (green-thumb).
     *
     * Nobody runs a scale on a spreader. The operator buys a pallet of bagged salt or three
     * tons off the pile in November, then on a Feb 3 storm empties "about a hopper and a half"
     * across 14 driveways. What the foreman genuinely knows per stop is QUANTITY to the nearest
     * bag; the dollar figure is quantity x the season's unit cost, computed in the office.
     *
     * Two consequences to design the Slice 6 report around rather than discover:
     *  1. Summing this across a season will NOT equal the salt invoice. Bags get spread on our
     *     own lot, some is wasted, some is still on the pallet in April, and "half hopper"
     *     estimates do not add up to a ton. The report must show the per-visit estimate AND the
     *     actual purchase total with the variance VISIBLE — an operator who sees "estimated
     *     $198, actually bought $4,200 across 62 pushes" learns something; one shown a single
     *     tidy wrong number learns to ignore the software.
     *  2. Unit cost moves mid-season ($6.50/bag in November, $11 in a January shortage).
     *     Freezing the cost per visit at write time is therefore CORRECT history. Never
     *     recompute past visits from a current price.
     *
     * Reconciling properly needs a materials-purchase/inventory table that does not exist yet.
     * Not built now, deliberately (TURF-016) — recorded so it is not a surprise in January.
     */
    materialsCostMicros: bigint('materials_cost_micros', { mode: 'bigint' }),
    materialsBilledMicros: bigint('materials_billed_micros', { mode: 'bigint' }),

    /**
     * WHY SOMETHING THAT MELTS ICE WENT DOWN ON A PROPERTY THAT REFUSED IT (TURF-028 (d)).
     *
     * A BUSINESS FACT, NEVER A CONSENT, and the column name carries that: not
     * `no_salt_acknowledged`, not `no_salt_override`, not `..._confirmed_by`. ADR-0016 turns on
     * exactly this distinction — a crew member cannot bind a customer to accepting damage, so a
     * column whose name asserts they did would be a false record with a schema behind it. What is
     * recordable is what happened and why: "Sheet ice on the front walk, safety call."
     *
     * ITS OWN COLUMN RATHER THAN APPENDED TO `materials_used`, and this is a defect caught in review
     * before it shipped. `composeMaterials` truncates the composed string at 500 characters from the
     * END, so appending the reason last means a long quantity silently eats it — the UI showed a
     * reason, the column holds none, and no test would notice. A separate column also lets the office
     * QUERY for "applied something that melts, gave no reason", which an appended substring cannot
     * support without parsing.
     *
     * NULL IS THE NORMAL STATE, on two different paths that must not be confused. On the vast
     * majority of visits there is no restriction to explain. On the ones where there IS a conflict,
     * null means "nobody wrote down why" — which is the row the office worklist exists to surface,
     * because the reason is why a $400 replanted bed conversation goes one way or the other.
     *
     * NOT REQUIRED BY ANY CONSTRAINT, deliberately. A CHECK forcing a reason whenever a melting
     * product is recorded would need to know what the PROPERTY permits, which lives on another table
     * — and enforcing it in the field would mean refusing a completion, which loses the arrival and
     * departure timestamps that ARE the snow liability record. The requirement is enforced on the
     * office worklist instead, against an actor who can be blocked at no cost.
     */
    noSaltExceptionReason: text('no_salt_exception_reason'),

    crewNote: text('crew_note'),

    completedAt: timestamp('completed_at', { withTimezone: true }),

    skipReason: skipReason('skip_reason'),
    skipNote: text('skip_note'),

    // Only meaningful on a skipped visit. Rain is not billable; a locked gate that is the
    // customer's fault is. The check constraint below pins the reasons that can never bill.
    isBillable: boolean('is_billable'),

    // FK to the replacement visit, not a bare date, so the rain-delay chain
    // (skipped Aug 5 → completed Aug 8) is traceable. `set null` on delete: losing the
    // pointer is acceptable, losing the skipped visit is not.
    rescheduledToVisitId: uuid('rescheduled_to_visit_id').references(
      (): import('drizzle-orm/pg-core').AnyPgColumn => visits.id,
      { onDelete: 'set null' },
    ),

    cancelReason: cancelReason('cancel_reason'),
    cancelNote: text('cancel_note'),
    // No FK yet: Better Auth owns the users table and it lands in TURF-011. Adding the
    // constraint later is additive because every row is null until then.
    canceledByUserId: uuid('canceled_by_user_id'),
    canceledAt: timestamp('canceled_at', { withTimezone: true }),

    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),

    // Soft delete. A completed visit is a record, not a row to discard: it may already be
    // invoiced and it is the evidence behind every job-costing number.
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (t) => [
    // FK index. Serves: select … from visits where property_id = $1 and deleted_at is null
    // order by scheduled_date desc (the visit activity feed on property detail, TURF-006).
    index('visits_property_date_idx').on(t.propertyId, t.deletedAt, t.scheduledDate.desc()),

    // Serves the day's work, the single most-run query in the app:
    // … where scheduled_date = $1 and status = 'scheduled' and deleted_at is null.
    index('visits_schedule_idx').on(t.scheduledDate, t.status, t.deletedAt),

    // FK index. Serves: … where division_id = $1 and scheduled_date between $2 and $3
    // (per-division revenue and volume reporting).
    index('visits_division_idx').on(t.divisionId, t.scheduledDate),

    // FK index, and serves: … where agreement_id = $1 order by scheduled_date
    // (an agreement's generated visits, once recurrence ships). Partial — every row is
    // null in Slice 1, so a full index would be pure write cost.
    index('visits_agreement_idx')
      .on(t.agreementId, t.scheduledDate)
      .where(sql`${t.agreementId} is not null`),

    // FK index, and serves the unbilled-work queue:
    // … where invoice_id is null and status = 'complete'.
    index('visits_invoice_idx').on(t.invoiceId).where(sql`${t.invoiceId} is not null`),

    // FK index for the reschedule chain lookup.
    index('visits_rescheduled_to_idx')
      .on(t.rescheduledToVisitId)
      .where(sql`${t.rescheduledToVisitId} is not null`),

    // Serves: … where status = 'in_progress' (the office "who is on site now" view) and
    // the crew's own open-visit lookup.
    index('visits_status_idx').on(t.status, t.deletedAt),

    /**
     * THE COMPOSITE FOREIGN KEY that makes the denormalised label unable to lie.
     *
     * `(crew_id, assigned_crew) → crews (id, name)` with `on update cascade`. Renaming a crew
     * rewrites the label on every visit in the same statement, so no reader — including the ones
     * still string-matching (src/actions/visits.ts, src/lib/auth/roles.ts) — can be pointed at a
     * name that no longer exists. `restrict` on delete for the usual reason: this row is
     * job-costing history.
     *
     * A plain FK on `crew_id` alone plus a separate text column would have left the two free to
     * disagree, which is the entire bug TURF-031 is about, merely moved one column to the left.
     */
    foreignKey({
      name: 'visits_crew_fk',
      columns: [t.crewId, t.assignedCrew],
      foreignColumns: [crews.id, crews.name],
    })
      .onDelete('restrict')
      .onUpdate('cascade'),

    // FK index. Serves the crew-scoped route read — … where crew_id = $1 and scheduled_date = $2
    // — which is `getRouteForDate` for a crew login, the single most-run query in the app, plus
    // the per-crew season roll-ups in Slice 6.
    index('visits_crew_date_idx').on(t.crewId, t.scheduledDate, t.deletedAt),

    // MATCH SIMPLE means a composite FK is skipped entirely when ANY column is null, so
    // `crew_id` set with a null label would bypass `visits_crew_fk` and store a crew with no
    // name. Both or neither.
    check(
      'visits_crew_id_and_label_together',
      sql`(${t.crewId} is null) = (${t.assignedCrew} is null)`,
    ),

    // Serves: … where skip_reason is not null and scheduled_date between $1 and $2
    // (the rain-day / skip-reason report, §1 — the reason enum exists for this query).
    index('visits_skip_reason_idx')
      .on(t.skipReason, t.scheduledDate)
      .where(sql`${t.skipReason} is not null`),

    // `duplicate` is a real cancel reason, so two visits on one date are legal and this is
    // deliberately NOT a unique constraint on (property, date, service_type).

    // >= 0, not > 0. A salt-only de-ice pass is 2-5 minutes and is the most common short visit in
    // the trade; a crew tapping Start and Complete in the same minute stores 0.00 honestly. No
    // floor is applied anywhere — see the long note in resolveCompletion for why a quarter-hour
    // floor would make the owner drop his best winter accounts (green-thumb).
    check(
      'visits_labor_hours_not_negative',
      sql`${t.laborHours} is null or ${t.laborHours} >= 0`,
    ),

    // A departure before arrival is always a typo and would produce negative labor hours,
    // which silently corrupts revenue-per-hour for the whole crew that week.
    check(
      'visits_arrival_before_departure',
      sql`${t.arrivalAt} is null or ${t.departureAt} is null or ${t.arrivalAt} <= ${t.departureAt}`,
    ),

    // A timestamp without its source cannot be audited once geofencing writes here too.
    check(
      'visits_arrival_source_present',
      sql`(${t.arrivalAt} is null) = (${t.arrivalSource} is null)`,
    ),
    check(
      'visits_departure_source_present',
      sql`(${t.departureAt} is null) = (${t.departureSource} is null)`,
    ),

    // Job costing is the point of the system: a visit cannot reach `complete` without the
    // who/when/how-long that every downstream analysis divides by.
    //
    // `crew_size` joined this list in TURF-020. Without it `labor_hours` is a number with no
    // denominator — see that column's comment.
    check(
      'visits_complete_requires_costing',
      sql`${t.status} <> 'complete' or (
            ${t.arrivalAt} is not null
        and ${t.departureAt} is not null
        and ${t.laborHours} is not null
        and ${t.crewSize} is not null
        and ${t.assignedCrew} is not null
        and ${t.completedAt} is not null
      )`,
    ),

    // A crew is between one person and a pickup truck's worth. See the column comment for why the
    // ceiling is deliberately loose but present.
    check(
      'visits_crew_size_plausible',
      sql`${t.crewSize} is null or (${t.crewSize} >= 1 and ${t.crewSize} <= 20)`,
    ),

    /**
     * LABOR HOURS MUST RECONCILE WITH THE TIMESTAMPS AND THE HEADCOUNT — the point of TURF-020.
     *
     * `labor_hours` is defined as (departure - arrival) x crew_size. This is what stops the stored
     * value silently disagreeing with the three inputs that define it, which is the whole failure
     * the ticket describes: the owner reads $34/hr on a paying account, cannot tell whether the
     * account is unprofitable or the data is wrong, and drops a good customer.
     *
     * THE TOLERANCE IS ASYMMETRIC, AND THAT ASYMMETRY IS THE DESIGN.
     *
     * Below the product is NORMAL. Breaks, a fuel stop, one hand leaving early, and travel inside
     * the visit window are all real, and every one of them makes true worked time LESS than
     * elapsed x headcount. The foreman is meant to be able to record that — the column exists as an
     * override precisely so he can. So there is no lower bound beyond zero.
     *
     * Above the product is IMPOSSIBLE. Three people cannot work more hours than three times the
     * time they were on site. Exceeding it means a typo, a units error, or a crew size that does
     * not match who actually came — the unauditable number this ticket exists to remove. Cross-crew
     * help does NOT breach this: it is recorded on `visit_crew_assists`, with its own hours and its
     * own headcount, exactly so the primary crew's arithmetic stays checkable.
     *
     * THE TOLERANCE HAS TWO PARTS, AND BOTH WERE MEASURED RATHER THAN GUESSED.
     *
     * 1. `+ 5.0/60.0` INSIDE the multiplication — the ARRIVAL AND DEPARTURE ARE THEMSELVES ROUNDED.
     *    The column comment on `arrival_at` says it outright: foreman-recorded, to the nearest few
     *    minutes, often at end of route. So the recorded span is uncertain by a few minutes at each
     *    end, and a 4-minute salt pass can round to a span of ZERO while three people honestly
     *    worked 0.20 hours. A tolerance applied outside the multiplication cannot express that,
     *    because the error scales with headcount: three people each contribute their own share of
     *    the rounding. This term is per-worker for exactly that reason.
     *
     *    An earlier version of this constraint used only the epsilon below and REJECTED that salt
     *    pass — a real false rejection, caught by the existing domain test for zero-length visits.
     *    It would have told a crew their honest record was invalid, which is the failure the
     *    `labor_hours` design goes out of its way to avoid (see `resolveCompletion`).
     *
     * 2. `+ 0.01` OUTSIDE it — numeric(6,2) storage rounding. `labor_hours` is rounded to
     *    hundredths, so a stored figure can sit up to 0.0034 above the exact product (worst case
     *    measured across every span/size combination: 0.00333). Without it a 1-minute one-person
     *    pass storing 0.02 would be rejected.
     *
     * STILL TIGHT ENOUGH TO CATCH THE TICKET'S OWN SCENARIOS, which is the test that matters:
     * 6.00 hours on a 3-hour one-person visit is refused (ceiling 3.09), and 8.00 on a 2-hour
     * three-person visit is refused (ceiling 6.26). A tolerance that let those through would make
     * the constraint decorative.
     *
     * Written to be null-safe on every input so it constrains only rows that carry all four values.
     */
    check(
      'visits_labor_hours_reconcile',
      sql`${t.laborHours} is null
        or ${t.crewSize} is null
        or ${t.arrivalAt} is null
        or ${t.departureAt} is null
        or ${t.laborHours} <= (
          extract(epoch from (${t.departureAt} - ${t.arrivalAt})) / 3600.0 + 5.0 / 60.0
        ) * ${t.crewSize} + 0.01`,
    ),

    // The reason is what makes `skipped` honest. Without it crews mark rain-outs
    // `complete` to avoid friction and the costing data is worthless (§1).
    check(
      'visits_skipped_requires_reason',
      sql`${t.status} <> 'skipped' or (${t.skipReason} is not null and ${t.isBillable} is not null)`,
    ),

    // These four reasons are never billable under any agreement in this trade — billing a
    // customer for our own equipment failure or for rain loses the account.
    check(
      'visits_never_billable_skip_reasons',
      sql`${t.skipReason} is null
          or ${t.skipReason} not in ('rain', 'snow_below_trigger', 'equipment_failure', 'unsafe_conditions')
          or ${t.isBillable} = false`,
    ),

    check(
      'visits_canceled_requires_reason',
      sql`${t.status} <> 'canceled' or (${t.cancelReason} is not null and ${t.canceledAt} is not null)`,
    ),

    // Reason columns belong only to the state that produced them; a skipped visit carrying
    // a cancel reason means the transition logic was bypassed.
    check(
      'visits_skip_fields_only_when_skipped',
      sql`${t.status} = 'skipped' or (${t.skipReason} is null and ${t.skipNote} is null)`,
    ),
    check(
      'visits_cancel_fields_only_when_canceled',
      sql`${t.status} = 'canceled' or (${t.cancelReason} is null and ${t.cancelNote} is null and ${t.canceledAt} is null)`,
    ),

    // Accumulation only means something for snow, and a snow visit with 0" recorded is a
    // below-trigger skip, not a push.
    check(
      'visits_accumulation_snow_only',
      sql`${t.accumulationInches} is null or (${t.serviceType} = 'snow' and ${t.accumulationInches} >= 0)`,
    ),

    // Money is unsigned here: a credit belongs on an invoice, not on a visit record.
    check('visits_revenue_non_negative', sql`${t.revenueMicros} is null or ${t.revenueMicros} >= 0`),
    check(
      'visits_labor_cost_non_negative',
      sql`${t.laborCostMicros} is null or ${t.laborCostMicros} >= 0`,
    ),
    check(
      'visits_materials_cost_non_negative',
      sql`${t.materialsCostMicros} is null or ${t.materialsCostMicros} >= 0`,
    ),
    check(
      'visits_materials_billed_non_negative',
      sql`${t.materialsBilledMicros} is null or ${t.materialsBilledMicros} >= 0`,
    ),

    check('visits_no_self_reschedule', sql`${t.rescheduledToVisitId} <> ${t.id} or ${t.rescheduledToVisitId} is null`),
  ],
)

// Cross-crew help is PER VISIT, not per property (§3). Recording it on the property would
// lose the time series that answers "did Crew 1's help make Crew 2 more efficient over
// time" and "is Crew 1 finishing early because their route is too light".
export const visitCrewAssists = pgTable(
  'visit_crew_assists',
  {
    id: uuid('id').primaryKey().defaultRandom(),

    // `cascade`: an assist row has no meaning without its visit, and it is not itself a
    // financial record — the visit it hangs off is.
    visitId: uuid('visit_id')
      .notNull()
      .references(() => visits.id, { onDelete: 'cascade', onUpdate: 'cascade' }),

    // TURF-031. `restrict` and a denormalised label beside it, for exactly the reasons given on
    // `visits.crew_id` — and NOT NULL here, unlike on visits: an assist row whose whole content
    // is "another crew helped" has no meaning without saying which crew.
    crewId: uuid('crew_id')
      .notNull()
      .references(() => crews.id, { onDelete: 'restrict', onUpdate: 'cascade' }),

    // The name, denormalised and held in step by `visit_crew_assists_crew_fk` below. The day
    // board renders these strings directly (`assistingCrews`, day-board.ts), so keeping the
    // column is what keeps that query's return shape unchanged.
    assistingCrew: text('assisting_crew').notNull(),

    // Nullable: sometimes the office only knows that Crew 1 helped, not for how long, and
    // recording the help without the hours is still worth more than recording nothing.
    // When present it counts AGAINST the assisting crew's revenue-per-hour and reduces the
    // labor cost attributed to the primary crew.
    laborHours: numeric('labor_hours', { precision: 6, scale: 2 }),

    /**
     * HOW MANY OF THEM CAME — the same gap as `visits.crew_size`, one level down (TURF-020).
     *
     * An assist recorded that another crew helped, not how many people. "Crew 1 helped for 2
     * hours" is 2 worker-hours or 6 depending on whether one hand or three came over, and those
     * hours are subtracted from one crew's productivity and added to another's. Getting it wrong
     * moves the number in BOTH directions at once, which is worse than a single-sided error: it
     * flatters the crew that was helped and penalises the crew that helped.
     *
     * Nullable and independently so: the office may know a crew helped, for how long, but not with
     * how many — and `assist_hours_need_size` below deliberately does NOT force the pair, because
     * the column comment above already establishes that partial knowledge is worth recording. What
     * it does force is that a headcount without hours is meaningless, which is the other direction.
     */
    assistingCrewSize: smallint('assisting_crew_size'),

    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    // FK index. Serves: select … from visit_crew_assists where visit_id = $1
    // (rendering the assisting crews on visit detail).
    index('visit_crew_assists_visit_idx').on(t.visitId),

    // FK index, and serves: … where crew_id = $1 (per-crew assisting-hours totals, office-only).
    // On the ID now rather than the label — TURF-031's "no query string-matches a crew" applies
    // to the index that would have tempted one.
    index('visit_crew_assists_crew_idx').on(t.crewId),

    // One row per crew per visit — a second row would double-count that crew's hours in
    // every profitability figure. ON `crew_id`, not the label: keyed on the string, 'Crew A' and
    // 'crew a' were two permitted rows for one crew, which is the double-count this constraint
    // was written to prevent leaking through the very typo the ticket is about.
    unique('visit_crew_assists_visit_crew_unique').on(t.visitId, t.crewId),

    // The composite FK — see the long note on `visits_crew_fk`. Same mechanism, same reason: the
    // label cannot name a crew other than the one `crew_id` points at, and a rename cascades.
    foreignKey({
      name: 'visit_crew_assists_crew_fk',
      columns: [t.crewId, t.assistingCrew],
      foreignColumns: [crews.id, crews.name],
    })
      .onDelete('restrict')
      .onUpdate('cascade'),

    check(
      'visit_crew_assists_hours_positive',
      sql`${t.laborHours} is null or ${t.laborHours} > 0`,
    ),

    // Same bound and same reasoning as `visits_crew_size_plausible`.
    check(
      'visit_crew_assists_size_plausible',
      sql`${t.assistingCrewSize} is null or (${t.assistingCrewSize} >= 1 and ${t.assistingCrewSize} <= 20)`,
    ),

    // A headcount with no hours records nothing usable — 3 people for an unknown duration cannot be
    // added to anyone's worker-hours. The reverse IS allowed, deliberately: hours without a
    // headcount is the partial knowledge the `labor_hours` comment says is worth keeping.
    check(
      'visit_crew_assists_size_needs_hours',
      sql`${t.assistingCrewSize} is null or ${t.laborHours} is not null`,
    ),
  ],
)

// TURF-003 requires every transition logged with timestamp and actor. Kept as an append-only
// side table rather than columns on `visits` because a visit has one current status but an
// unbounded number of transitions, and because "who marked this complete" is the first
// question asked when a costing number looks wrong.
export const visitStatusEvents = pgTable(
  'visit_status_events',
  {
    id: uuid('id').primaryKey().defaultRandom(),

    // `cascade` is safe only because visits are soft-deleted; a hard delete of a visit is
    // an administrative act that should take its audit trail with it.
    visitId: uuid('visit_id')
      .notNull()
      .references(() => visits.id, { onDelete: 'cascade', onUpdate: 'cascade' }),

    // Null when the visit was created, since there is no prior state to move out of.
    fromStatus: visitStatus('from_status'),
    toStatus: visitStatus('to_status').notNull(),

    // No FK until Better Auth owns the users table (TURF-011). Nullable because a
    // system-generated transition has no human actor.
    actorUserId: uuid('actor_user_id'),

    // Idempotency key for field mutations (ADR-0003 §3): a crew member tapping "Complete"
    // five times at a spinner must produce one transition, not five.
    idempotencyKey: text('idempotency_key'),

    occurredAt: timestamp('occurred_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    // FK index. Serves: select … from visit_status_events where visit_id = $1
    // order by occurred_at (the visit's audit timeline).
    index('visit_status_events_visit_idx').on(t.visitId, t.occurredAt),

    unique('visit_status_events_idempotency_unique').on(t.visitId, t.idempotencyKey),

    check('visit_status_events_no_self_transition', sql`${t.fromStatus} is distinct from ${t.toStatus}`),
  ],
)
