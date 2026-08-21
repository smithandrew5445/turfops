import { sql } from 'drizzle-orm'
import { boolean, check, index, integer, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core'

// "Division" is the trade term (docs/domain-rules.md §7). Rows are user-editable and NOT
// hard-coded to Lawncare/Landscape/Snow: operators commonly add Treatment, Irrigation, or
// Holiday Lighting, and a fertilization division often needs a separate state license.
export const divisions = pgTable(
  'divisions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    name: text('name').notNull(),

    // Divisions are referenced by every visit, so they are retired rather than deleted.
    // Deleting one would orphan job-costing history; the FK from visits is `restrict`.
    isActive: boolean('is_active').notNull().default(true),

    // Display order in pickers and on the route sheet. Operators think in a fixed order
    // (Lawncare first, Snow last), not alphabetically.
    sortOrder: integer('sort_order').notNull().default(0),

    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    // Case-insensitive uniqueness: "snow" and "Snow" are the same division to an operator,
    // and two of them would silently split a season's revenue across both.
    uniqueIndex('divisions_name_unique_ci').on(sql`lower(${t.name})`),

    // Serves: select … from divisions where is_active order by sort_order, name
    // (the division picker on visit create and the office filter bar).
    index('divisions_active_sort_idx').on(t.isActive, t.sortOrder, t.name),

    check('divisions_name_not_blank', sql`length(btrim(${t.name})) > 0`),
  ],
)
