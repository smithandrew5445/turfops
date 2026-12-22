import { sql } from 'drizzle-orm'
import {
  check,
  date,
  foreignKey,
  index,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core'
import { users } from './auth'
import { crews } from './crews'

export const EMPLOYMENT_TYPES = ['employee', 'seasonal', 'subcontractor'] as const

/**
 * WHO IS NOMINALLY ON WHICH CREW, AND SINCE WHEN (TURF-069, Half A).
 *
 * The same shape and the same rule as `crew_equipment_assignments`: append a row, close a row. The
 * current roster is the rows whose `released_on` is null. Someone who leaves is closed, never deleted.
 *
 * NAMES ARE TEXT, AND NOTHING MAY REFERENCE A ROW HERE. A foreign key from a visit would assert that
 * everyone who works a stop has a row, and on a snow night the driver is often a subcontractor hired
 * two hours ago (docs/domain-rules.md).
 *
 * A STANDING CLAIM, NOT ATTENDANCE. It is right for mowing season and wrong on most snow nights, so
 * it must never pre-fill who was on a visit, and `visits.crew_size` is not derived from it.
 *
 * The seed writes no rows and the demo reset empties the table (`PURGE_ALL`). What may be stored about
 * a person is ruled in docs/security-baseline.md § the person-shaped boundary: nothing past these
 * columns without going back to it.
 */
export const crewPersonAssignments = pgTable(
  'crew_person_assignments',
  {
    id: uuid('id').primaryKey().defaultRandom(),

    crewId: uuid('crew_id')
      .notNull()
      .references(() => crews.id, { onDelete: 'restrict', onUpdate: 'cascade' }),

    // The crew's name, denormalised and pinned by the composite FK below, as on the equipment table.
    crew: text('crew').notNull(),

    firstName: text('first_name').notNull(),
    lastName: text('last_name').notNull(),

    // Text with a check rather than a pgEnum, so adding a type is an ordinary migration.
    employmentType: text('employment_type', { enum: EMPLOYMENT_TYPES }).notNull(),

    // Inclusive on both ends, like the equipment table, so the two join on the same date rule.
    assignedOn: date('assigned_on').notNull(),
    releasedOn: date('released_on'),

    assignedByUserId: uuid('assigned_by_user_id').references(() => users.id, {
      onDelete: 'set null',
      onUpdate: 'cascade',
    }),

    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    // Serves "who was on this crew on this date", the people half of "who was on which truck".
    index('crew_person_assignments_crew_range_idx').on(t.crewId, t.assignedOn, t.releasedOn),

    foreignKey({
      name: 'crew_person_assignments_crew_fk',
      columns: [t.crewId, t.crew],
      foreignColumns: [crews.id, crews.name],
    })
      .onDelete('restrict')
      .onUpdate('cascade'),

    // One open row per person per crew. Partial, so the same person can come back next season; and
    // case-insensitive, because "luis" beside "Luis" would count one person twice.
    uniqueIndex('crew_person_assignments_one_open_per_person')
      .on(t.crewId, sql`lower(${t.firstName})`, sql`lower(${t.lastName})`)
      .where(sql`${t.releasedOn} is null`),

    // Same gate as `crews_name_normalized`: a stray space would slip past the unique index above.
    check(
      'crew_person_assignments_names_normalized',
      sql`${t.firstName} <> '' and ${t.lastName} <> ''
        and ${t.firstName} = btrim(regexp_replace(${t.firstName}, '\\s+', ' ', 'g'))
        and ${t.lastName} = btrim(regexp_replace(${t.lastName}, '\\s+', ' ', 'g'))`,
    ),

    check(
      'crew_person_assignments_employment_type_known',
      sql.raw(`employment_type in (${EMPLOYMENT_TYPES.map((type) => `'${type}'`).join(', ')})`),
    ),

    check(
      'crew_person_assignments_range_ordered',
      sql`${t.releasedOn} is null or ${t.releasedOn} >= ${t.assignedOn}`,
    ),
  ],
)
