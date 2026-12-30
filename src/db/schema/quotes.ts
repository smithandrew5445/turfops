import { sql } from 'drizzle-orm'
import { bigint, check, date, index, integer, pgTable, text, timestamp, unique, uniqueIndex, uuid } from 'drizzle-orm/pg-core'

import { QUOTE_STATUSES, QUOTE_UNITS } from '../../lib/quotes'
import { leads } from './leads'

const oneOf = (column: string, values: readonly string[]) =>
  sql.raw(`${column} in (${values.map((value) => `'${value}'`).join(', ')})`)

/**
 * A PRICE WE GAVE SOMEONE (TURF-093). Never edited: changing one writes a new quote and marks this one
 * `replaced`, so what a customer said yes to is always still here as they saw it.
 */
export const quotes = pgTable(
  'quotes',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    leadId: uuid('lead_id').notNull().references(() => leads.id, { onDelete: 'cascade', onUpdate: 'cascade' }),
    /** What people say on the phone. Starts at 1001, so the first customer does not feel like the first. */
    number: integer('number').notNull().generatedByDefaultAsIdentity({ startWith: 1001 }),
    /** The secret in the customer's link. Kept readable because the owner copies the link more than once. */
    token: text('token').notNull(),
    note: text('note'),
    goodUntil: date('good_until').notNull(),
    status: text('status', { enum: QUOTE_STATUSES }).notNull().default('open'),
    answeredAt: timestamp('answered_at', { withTimezone: true }),
    /** The name typed when saying yes online. Null when the owner recorded the answer. */
    answeredBy: text('answered_by'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique('quotes_number_unique').on(t.number),
    unique('quotes_token_unique').on(t.token),
    // One price on the table at a time.
    uniqueIndex('quotes_one_open_per_lead').on(t.leadId).where(sql`${t.status} = 'open'`),
    index('quotes_lead_idx').on(t.leadId, t.createdAt),
    check('quotes_status_known', oneOf('status', QUOTE_STATUSES)),
    check('quotes_token_long', sql`length(${t.token}) >= 20`),
  ],
)

export const quoteLines = pgTable(
  'quote_lines',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    quoteId: uuid('quote_id').notNull().references(() => quotes.id, { onDelete: 'cascade', onUpdate: 'cascade' }),
    position: integer('position').notNull(),
    description: text('description').notNull(),
    priceMicros: bigint('price_micros', { mode: 'bigint' }).notNull(),
    unit: text('unit', { enum: QUOTE_UNITS }).notNull(),
    /** About how often in a year. Only used to work out what the work is worth. */
    timesPerYear: integer('times_per_year').notNull().default(1),
  },
  (t) => [
    unique('quote_lines_position_unique').on(t.quoteId, t.position),
    check('quote_lines_description_not_blank', sql`length(btrim(${t.description})) > 0`),
    check('quote_lines_price_positive', sql`${t.priceMicros} > 0`),
    check('quote_lines_unit_known', oneOf('unit', QUOTE_UNITS)),
    check('quote_lines_times_sensible', sql`${t.timesPerYear} between 1 and 366`),
  ],
)
