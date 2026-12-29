import { sql } from 'drizzle-orm'
import { bigint, boolean, check, date, index, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core'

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
    /** Set when it came from QuickBooks, which then decides what is owed and whether it is paid (TURF-092). */
    quickbooksId: text('quickbooks_id').unique('invoices_quickbooks_id_unique'),
    amountMicros: bigint('amount_micros', { mode: 'bigint' }).notNull(),
    sentOn: date('sent_on').notNull(),
    dueOn: date('due_on').notNull(),
    paidOn: date('paid_on'),
    remindersPaused: boolean('reminders_paused').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    // Only for ones typed in here. QuickBooks allows the same number twice, and both are owed.
    uniqueIndex('invoices_number_unique').on(t.number).where(sql`${t.quickbooksId} is null`),
    index('invoices_unpaid_due_idx').on(t.paidOn, t.dueOn),
    index('invoices_customer_idx').on(t.customerId),
    check('invoices_number_not_blank', sql`length(btrim(${t.number})) > 0`),
    check('invoices_amount_positive', sql`${t.amountMicros} > 0`),
    check('invoices_due_after_sent', sql`${t.dueOn} >= ${t.sentOn}`),
  ],
)
