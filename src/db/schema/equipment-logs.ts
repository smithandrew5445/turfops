import { sql } from 'drizzle-orm'
import {
  check,
  date,
  foreignKey,
  index,
  integer,
  pgEnum,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core'
import { equipment, equipmentCategory } from './equipment'
import { users } from './auth'

/**
 * DAILY ODOMETER AND HOUR-METER LOGS — TAX RECORDS, LIABILITY DOCUMENTATION, AND MAINTENANCE SCHEDULING.
 *
 * NAMING DECISION — overrides the ticket. TURF-060 specifies `vehicle_daily_logs` while its own § Notes
 * warns that "naming it that and later needing the general name would force a rename migration or an
 * inaccurate name". `equipment.ts:82-84` already commits that TURF-030's hour-meter readings are "the
 * same shape as Slice 4 odometer readings". So trucks get odometer columns now and mowers get hour-meter
 * columns on the SAME table later, with no rename on a table holding tax records. Owner's decision,
 * 2026-08-26, recorded here per standards.md § Comments.
 *
 * Mileage is the IRS deduction (~$0.67/mile, $10-15k/yr on a work truck) and maintenance intervals.
 * Current practice is a paper log or a photo of the dash at the shop; ~10% of operators capture nothing
 * and guess at tax time. This is the recordkeeping the owner actually needs to run the business.
 *
 * A TYPED INTEGER, NOT A PHOTO (owner decision, TURF-060). The integer is what the deduction and every
 * roll-up read; a photo nobody transcribes is not a tax record. Prefill from the previous reading for
 * that truck so it is usually a small edit rather than six fresh digits. Photo attachment is additive
 * later and needs a `photos` change first — `photos.visit_id` is NOT NULL today, so an odometer photo
 * has no home.
 *
 * ITS OWN TABLE WITH THE OUTBOX EXTENDED, NOT ATTACHED TO A VISIT (owner decision, TURF-060). A truck's
 * miles are not a per-stop fact, and the cross-crew case proves it: crew 1 finishes early and drives to
 * help crew 2, and those miles belong to crew 1's TRUCK while the visit records crew 2's work. Attaching
 * odometer to a visit would attribute miles to the wrong crew in exactly the case the owner cares about
 * most.
 *
 * START-OF-DAY IS A NULLABLE PREFILLED COLUMN, NEVER REQUIRED. Not a third reading — it is what makes
 * each row self-contained. End-only means daily miles are `today.end − yesterday.end`, so a missed day
 * silently absorbs the gap into the next row and the row still LOOKS fine. With both, `end − start` needs
 * no other row, and `today.start ≠ yesterday.end` becomes the honest flag for unlogged miles or a typo.
 * The row tells its own story.
 *
 * NO `deleted_at`, NO `miles_driven` COMPUTED COLUMN, NO STORED DOLLAR FIGURE, NO `crew_id` COLUMN. All
 * per ADR-0014. The derived crew comes from `crew_equipment_assignments` for `log_date`, which gets the
 * cross-crew case right by construction: the truck row knows which crew had it that day, so borrowed-truck
 * miles attribute correctly.
 *
 * State the case the crew-derivation loses: an unrecorded one-day backup-truck swap attributes miles to
 * the wrong crew for that day. Add a nullable override `crew_id` later if that proves common. Do not
 * build it now on a guess.
 */

/**
 * A SEPARATE `odometer_source` ENUM — NOT THE EXISTING `timestamp_source`.
 *
 * The roadmap says `'geofence'` for odometer and that is wrong: a geofence cannot read a dash. The
 * automatic writer is an OBD-II dongle or telematics — different device, different vendor, different
 * accuracy story. Reusing the timestamp enum would put "geofence" beside a mileage figure no geofence
 * produced.
 */
export const odometerSource = pgEnum('odometer_source', ['manual', 'telematics'])

export const equipmentDailyLogs = pgTable(
  'equipment_daily_logs',
  {
    id: uuid('id').primaryKey().defaultRandom(),

    /**
     * `restrict`: this is a TAX RECORD. The row must survive equipment retirement. Deleting a truck must
     * not cascade away the history that justifies an IRS deduction and a maintenance interval.
     */
    equipmentId: uuid('equipment_id')
      .notNull()
      .references(() => equipment.id, { onDelete: 'restrict', onUpdate: 'cascade' }),

    /**
     * DENORMALISED and pinned by the composite FK below — the same trick `visits_crew_fk` uses to enforce
     * a join condition that references cannot express alone.
     *
     * Required adding `unique (id, category)` to `equipment` — the constraint the composite FK references.
     * Without it the category could lie about the machine, and an odometer reading for a mower would sit
     * in the truck report.
     *
     * THE ENUM, NOT `text`, AND THAT IS THE WHOLE FK. A first version typed this `text('equipment_category')`
     * and the migration failed to replay at all: Postgres answers
     * `foreign key constraint "equipment_daily_logs_equipment_fk" cannot be implemented` because a
     * referencing column's type must match the referenced one, and `equipment.category` is the
     * `equipment_category` enum. It broke the ENTIRE integration suite — six files, since every one of them
     * replays the migrations from empty — and it read like a harness problem rather than a type error.
     * Reusing the enum also means a new category is added in one place, and the CHECK below can only name
     * values the enum actually has.
     */
    equipmentCategory: equipmentCategory('equipment_category').notNull(),

    /**
     * A CALENDAR DATE, NOT TIMESTAMPTZ — it joins `visits.scheduled_date`, and an overnight snow run
     * belongs to ONE work day, not a span across two calendar dates.
     */
    logDate: date('log_date').notNull(),

    /**
     * START-OF-DAY AND END-OF-DAY READINGS. Both nullable; the form accepts start + end, or end only, or
     * start only (all valid for partial logs). See the header comment for why start is kept rather than
     * dropped.
     */
    odometerStartMiles: integer('odometer_start_miles'),
    odometerStartSource: odometerSource('odometer_start_source'),
    odometerEndMiles: integer('odometer_end_miles'),
    odometerEndSource: odometerSource('odometer_end_source'),

    /**
     * Free text: "swapped trucks with Crew B", "shop loaner while F-250 is down". The cases the derived
     * crew gets wrong are usually documented in here.
     */
    note: text('note'),

    /**
     * The audit answer an IRS record needs if the reading is ever questioned. Nullable: a backfilled
     * paper log has no actor. `set null` on delete: a departed employee's row must not take the tax
     * record with it — though users are disabled (`users.disabled_at`), not deleted.
     */
    recordedByUserId: uuid('recorded_by_user_id').references(() => users.id, {
      onDelete: 'set null',
      onUpdate: 'cascade',
    }),

    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    /**
     * THE LOAD-BEARING INDEX: `unique (equipment_id, log_date)` — makes the write an idempotent upsert
     * so a double submit at a spinner updates rather than duplicates.
     */
    unique('equipment_daily_logs_equipment_date_unique').on(t.equipmentId, t.logDate),

    /**
     * For the office gap report: "which trucks have no reading on [date]". Lists equipment and flags
     * `today.start < yesterday.end`.
     */
    index('equipment_daily_logs_date_equipment_idx').on(t.logDate, t.equipmentId),

    /**
     * THE COMPOSITE FOREIGN KEY that makes the denormalised category unable to lie.
     *
     * `(equipment_id, equipment_category) → equipment(id, category)` with `on update cascade`. Requires
     * `unique (id, category)` on `equipment` to exist first — the same trick `visits_crew_fk` uses.
     * A log for `category = 'mower_zero_turn'` is rejected at insert if the equipment row says otherwise.
     */
    foreignKey({
      name: 'equipment_daily_logs_equipment_fk',
      columns: [t.equipmentId, t.equipmentCategory],
      foreignColumns: [equipment.id, equipment.category],
    })
      .onDelete('restrict')
      .onUpdate('cascade'),

    /**
     * ONLY MACHINES WITH ODOMETERS. Both `truck` and `skid_steer` already exist in the enum. This
     * prevents a mower log from entering the table at all — which is correct now, and when TURF-030
     * adds hour-meter columns this check will relax to include the hour-metered categories.
     */
    check(
      'equipment_daily_logs_category_has_odometer',
      sql`${t.equipmentCategory} in ('truck', 'skid_steer')`,
    ),

    /**
     * EACH READING PAIRED WITH ITS SOURCE. A reading without its source cannot be audited once
     * telematics writes here too. Both readings or neither is legal; one of each is not.
     */
    check(
      'equipment_daily_logs_start_paired',
      sql`(${t.odometerStartMiles} is null) = (${t.odometerStartSource} is null)`,
    ),
    check(
      'equipment_daily_logs_end_paired',
      sql`(${t.odometerEndMiles} is null) = (${t.odometerEndSource} is null)`,
    ),

    /**
     * AT LEAST ONE READING PRESENT. A row with a date, a truck and no number looks like a kept record
     * and is not, and would fool the gap report into showing a kept record that does not exist.
     */
    check(
      'equipment_daily_logs_at_least_one_reading',
      sql`(${t.odometerStartMiles} is not null) or (${t.odometerEndMiles} is not null)`,
    ),

    /**
     * PLAUSIBILITY BOUNDS — catches the extra-digit transposition (typing 123456 instead of 12345).
     * 2,000,000 miles is generous — well beyond a commercial truck's working life — and still tight
     * enough that a fat finger is caught rather than silently corrupting an annual total.
     */
    check(
      'equipment_daily_logs_start_plausible',
      sql`${t.odometerStartMiles} is null or (${t.odometerStartMiles} >= 0 and ${t.odometerStartMiles} <= 2000000)`,
    ),
    check(
      'equipment_daily_logs_end_plausible',
      sql`${t.odometerEndMiles} is null or (${t.odometerEndMiles} >= 0 and ${t.odometerEndMiles} <= 2000000)`,
    ),

    /**
     * `end >= start` AS THE ONE HARD MONOTONICITY RULE. Both numbers are on the same form in front of
     * the same person, and a negative day corrupts an annual total. This is the only monotonicity rule
     * that is a constraint.
     *
     * DAY-TO-DAY MONOTONICITY IS A SOFT WARNING, NEVER A CONSTRAINT. A per-row CHECK cannot see another
     * row, and a transposed digit at 8pm must not block a foreman trying to close the day. The gap
     * report flags `today.start < yesterday.end`; the operator fixes it the next morning.
     *
     * NO FUTURE-DATE CHECK — needs a non-immutable function (violates Postgres's constraint rules).
     * Bound it in Zod validation.
     */
    check(
      'equipment_daily_logs_end_not_before_start',
      sql`${t.odometerStartMiles} is null or ${t.odometerEndMiles} is null or ${t.odometerEndMiles} >= ${t.odometerStartMiles}`,
    ),
  ],
)
