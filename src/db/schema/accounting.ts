import { sql } from 'drizzle-orm'
import { check, integer, jsonb, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core'

import type { CheckState } from '../../adapters/accounting/quickbooks-desktop'

/**
 * THE LINK TO QUICKBOOKS (TURF-092). One row, for the one business. Holds no QuickBooks login: the
 * password here is one we made up, for the Web Connector to prove itself to us.
 */
export const quickbooksConnection = pgTable(
  'quickbooks_connection',
  {
    id: integer('id').primaryKey().default(1),
    /** Kept when disconnected: QuickBooks remembers it and refuses the same app under a new one. */
    fileId: uuid('file_id').notNull().defaultRandom(),
    /** Null means not connected. */
    passwordHash: text('password_hash'),
    connectedAt: timestamp('connected_at', { withTimezone: true }),
    /** The company file we first read, so opening a different one by mistake cannot rewrite the invoices. */
    companyFile: text('company_file'),

    lastCheckedAt: timestamp('last_checked_at', { withTimezone: true }),
    /** What went wrong last, in words the owner can read. Cleared by the next check that finishes. */
    lastProblem: text('last_problem'),

    /** The check in progress. A new one replaces it, so a check that died half way leaves nothing behind. */
    sessionTicketHash: text('session_ticket_hash'),
    sessionStartedAt: timestamp('session_started_at', { withTimezone: true }),
    sessionCompanyFile: text('session_company_file'),
    sessionState: jsonb('session_state').$type<CheckState>(),
  },
  (t) => [check('quickbooks_connection_one_row', sql`${t.id} = 1`)],
)
