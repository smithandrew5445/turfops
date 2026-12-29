import { sql } from 'drizzle-orm'
import { boolean, check, date, index, integer, jsonb, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core'

import type { DnsRecord } from '../../adapters/notifier/email-domain'
import { invoices } from './invoices'
import { leads } from './leads'

/**
 * THE BUSINESS ITSELF (TURF-090). One row, because one deployment serves one business. Everything a
 * customer sees about the business comes from here, so a new owner sets it up without a code change.
 */
export const businessSettings = pgTable(
  'business_settings',
  {
    id: integer('id').primaryKey().default(1),
    name: text('name').notNull(),
    phone: text('phone'),
    website: text('website'),
    /** Printed under every email. US law requires a postal address on anything promotional. */
    mailingAddress: text('mailing_address'),

    /** The address customers see and reply to. Its domain is the one that has to be verified. */
    email: text('email'),
    emailDomainId: text('email_domain_id'),
    emailDomainVerified: boolean('email_domain_verified').notNull().default(false),
    emailDnsRecords: jsonb('email_dns_records').$type<DnsRecord[]>(),

    /** The master switch. Off until the owner turns it on, so nothing is sent by surprise. */
    messagesOn: boolean('messages_on').notNull().default(false),
    morningEmailOn: boolean('morning_email_on').notNull().default(true),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check('business_settings_one_row', sql`${t.id} = 1`),
    check('business_settings_name_not_blank', sql`length(btrim(${t.name})) > 0`),
  ],
)

/** The owner's own version of a message. No row means the default in `src/lib/messages.ts`. */
export const messageTemplates = pgTable('message_templates', {
  id: uuid('id').primaryKey().defaultRandom(),
  kind: text('kind').notNull().unique(),
  subject: text('subject').notNull(),
  body: text('body').notNull(),
  isOn: boolean('is_on').notNull(),
  waitDays: integer('wait_days'),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
})

export const DELIVERY_STATUSES = ['queued', 'sending', 'sent', 'failed', 'not_sent', 'canceled'] as const

/**
 * EVERY MESSAGE WE DECIDED TO SEND, AND WHAT BECAME OF IT (TURF-015).
 *
 * Written before sending. The unique key is what stops a customer getting the same reminder twice when
 * the daily job runs twice, and the row is the answer to "did they get it?".
 */
export const messageDeliveries = pgTable(
  'message_deliveries',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    idempotencyKey: text('idempotency_key').notNull().unique(),
    kind: text('kind').notNull(),
    recipientEmail: text('recipient_email').notNull(),
    subject: text('subject').notNull(),
    body: text('body').notNull(),
    leadId: uuid('lead_id').references(() => leads.id, { onDelete: 'cascade' }),
    // Kept when the invoice goes: "did we email them?" is asked most about one that was voided.
    invoiceId: uuid('invoice_id').references(() => invoices.id, { onDelete: 'set null' }),
    status: text('status', { enum: DELIVERY_STATUSES }).notNull().default('queued'),
    attempts: integer('attempts').notNull().default(0),
    /** Why it failed or was not sent, in words the owner can read. */
    problem: text('problem'),
    providerMessageId: text('provider_message_id'),
    businessDate: date('business_date').notNull(),
    claimedAt: timestamp('claimed_at', { withTimezone: true }),
    sentAt: timestamp('sent_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('message_deliveries_status_idx').on(t.status, t.createdAt),
    index('message_deliveries_lead_idx').on(t.leadId),
    index('message_deliveries_invoice_idx').on(t.invoiceId),
    check(
      'message_deliveries_status_known',
      sql`${t.status} in ('queued', 'sending', 'sent', 'failed', 'not_sent', 'canceled')`,
    ),
  ],
)

/** Someone asked us to stop. Keyed by address, so it holds if they get in touch again later. */
export const emailOptOuts = pgTable('email_opt_outs', {
  id: uuid('id').primaryKey().defaultRandom(),
  email: text('email').notNull().unique(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
})
