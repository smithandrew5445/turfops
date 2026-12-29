import { sql } from 'drizzle-orm'
import { bigint, boolean, check, date, index, pgTable, text, timestamp, unique, uuid } from 'drizzle-orm/pg-core'

import { customers } from './customers'

/**
 * WHO OWES WHAT, AND SINCE WHEN (TURF-091).
 *
 * Deliberately not a bill: no line items and no PDF. The owner already sends invoices some other way;
 * this holds just enough to know which are unpaid and to remind people about them.
 */
export const invoices = pgTable(
  'invoices',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    customerId: uuid('customer_id')
      .notNull()
      // Money owed must not vanish with a customer record.
      .references(() => customers.id, { onDelete: 'restrict', onUpdate: 'cascade' }),
    number: text('number').notNull(),
    amountMicros: bigint('amount_micros', { mode: 'bigint' }).notNull(),
    sentOn: date('sent_on').notNull(),
    dueOn: date('due_on').notNull(),
    paidOn: date('paid_on'),
    remindersPaused: boolean('reminders_paused').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique('invoices_number_unique').on(t.number),
    index('invoices_unpaid_due_idx').on(t.paidOn, t.dueOn),
    index('invoices_customer_idx').on(t.customerId),
    check('invoices_number_not_blank', sql`length(btrim(${t.number})) > 0`),
    check('invoices_amount_positive', sql`${t.amountMicros} > 0`),
    check('invoices_due_after_sent', sql`${t.dueOn} >= ${t.sentOn}`),
  ],
)
