import { sql } from 'drizzle-orm'
import { check, date, index, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core'

import { LEAD_LOST_REASONS, LEAD_SOURCES, LEAD_STAGES } from '../../lib/leads'
import { users } from './auth'
import { customers } from './customers'
import { propertyType } from './properties'

const oneOf = (column: string, values: readonly string[]) =>
  sql.raw(`${column} in (${values.map((value) => `'${value}'`).join(', ')})`)

/**
 * SOMEONE WHO ASKED FOR WORK AND IS NOT A CUSTOMER YET (TURF-089).
 *
 * Separate from `customers` rather than a status on it: every customer screen, the crew route and
 * billing assume an account we work for, and most leads never become one.
 *
 * Winning a lead creates the customer and property and keeps this row pointing at the customer, so
 * where they came from can later be joined to what their work earned.
 */
export const leads = pgTable(
  'leads',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    name: text('name').notNull(),
    phone: text('phone'),
    email: text('email'),

    // Optional until the lead is won: a first call often gives a name, a number and a street at most.
    addressLine1: text('address_line1'),
    city: text('city'),
    state: text('state'),
    postalCode: text('postal_code'),
    propertyType: propertyType('property_type').notNull().default('residential'),

    /** What they asked for, in their words. */
    request: text('request'),

    source: text('source', { enum: LEAD_SOURCES }).notNull(),
    /** Who referred them, or which flyer. Free text until referrals and campaigns exist. */
    sourceDetail: text('source_detail'),

    stage: text('stage', { enum: LEAD_STAGES }).notNull().default('new'),
    followUpOn: date('follow_up_on'),
    lostReason: text('lost_reason', { enum: LEAD_LOST_REASONS }),

    // The day they got in touch, which is not always the day someone typed it in.
    receivedOn: date('received_on').notNull(),

    // `set null`, so a won lead can outlive its customer. That is why no check says "won has a customer".
    customerId: uuid('customer_id').references(() => customers.id, {
      onDelete: 'set null',
      onUpdate: 'cascade',
    }),

    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    // Serves the call list: open leads, soonest follow-up first.
    index('leads_stage_follow_up_idx').on(t.stage, t.followUpOn),
    index('leads_customer_idx').on(t.customerId),

    check('leads_name_not_blank', sql`length(btrim(${t.name})) > 0`),
    // A lead nobody can call or write to cannot be worked.
    check('leads_reachable', sql`${t.phone} is not null or ${t.email} is not null`),
    check('leads_source_known', oneOf('source', LEAD_SOURCES)),
    check('leads_stage_known', oneOf('stage', LEAD_STAGES)),
    check('leads_lost_reason_known', sql`${t.lostReason} is null or ${oneOf('lost_reason', LEAD_LOST_REASONS)}`),
    check('leads_lost_has_reason', sql`(${t.stage} = 'lost') = (${t.lostReason} is not null)`),
    check('leads_closed_has_no_follow_up', sql`${t.stage} not in ('won', 'lost') or ${t.followUpOn} is null`),
  ],
)

/** What happened with a lead, oldest to newest. Append-only: a stage change, a note, or both. */
export const leadEvents = pgTable(
  'lead_events',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    leadId: uuid('lead_id')
      .notNull()
      .references(() => leads.id, { onDelete: 'cascade', onUpdate: 'cascade' }),
    note: text('note'),
    /** Null when the stage did not change. Win rates will be read from these rows. */
    toStage: text('to_stage', { enum: LEAD_STAGES }),
    occurredAt: timestamp('occurred_at', { withTimezone: true }).notNull().defaultNow(),
    userId: uuid('user_id').references(() => users.id, { onDelete: 'set null', onUpdate: 'cascade' }),
  },
  (t) => [
    index('lead_events_lead_idx').on(t.leadId, t.occurredAt),
    check('lead_events_stage_known', sql`${t.toStage} is null or ${oneOf('to_stage', LEAD_STAGES)}`),
    check('lead_events_says_something', sql`${t.toStage} is not null or length(btrim(${t.note})) > 0`),
  ],
)
