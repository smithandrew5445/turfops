import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { resetDemoDatabase } from '@/db/destructive/demo-reset'
import { seed } from '@/db/seed/index'

import { createScratchDatabase, dropScratchDatabase, type Db, type Sql } from './harness'

// THE NIGHTLY RESET, END TO END (TURF-087). Seed, deface the way a visitor can, reset, compare.
//
// Whole rows are compared rather than the columns we already know about, because the bug was a column
// nobody had listed: the restore wrote only what the seed mentions, so a visitor's stop order lasted
// forever.

let sql: Sql
let db: Db

beforeAll(async () => {
  const scratch = await createScratchDatabase()
  sql = scratch.sql
  db = scratch.db
  await db.transaction(async (tx) => seed(tx))
}, 180_000)

afterAll(async () => {
  if (sql !== undefined) await dropScratchDatabase(sql)
})

const TABLES = ['customers', 'properties', 'visits', 'equipment', 'info_categories', 'info_articles', 'crews', 'leads', 'lead_events', 'quotes', 'quote_lines', 'invoices', 'business_settings']

/** Every seeded row, without the timestamp the restore is meant to move. */
async function snapshot() {
  const tables: Record<string, unknown> = {}
  for (const table of TABLES) {
    tables[table] = await sql.unsafe(`select to_jsonb(t) - 'updated_at' as row from ${table} t order by id`)
  }
  return tables
}

describe('resetDemoDatabase', () => {
  it('puts back what a visitor changed, including columns the seed never writes', async () => {
    const before = await snapshot()

    await sql`update visits set display_sequence = 10, materials_cost_micros = 5000000 where status = 'scheduled'`
    await sql`update properties set crew_notes = 'defaced', is_active = not is_active`
    await sql`update customers set name = 'defaced', deleted_at = now()`
    await sql`update equipment set serial_number = 'defaced'`
    await sql`update info_categories set is_active = false`
    await sql`update crews set roster_confirmed_on = '2026-01-01'`
    // A visitor wins a seeded lead: the lead must let go of their customer and go back to open.
    const [visitor] = await sql<{ id: string }[]>`insert into customers (name) values ('A visitor') returning id`
    await sql`update leads set stage = 'won', lost_reason = null, follow_up_on = null, customer_id = ${visitor!.id}`
    await sql`insert into lead_events (lead_id, note) select id, 'defaced' from leads`
    await sql`update quotes set status = 'replaced', note = 'defaced', answered_by = 'A visitor'`
    await sql`update quote_lines set price_micros = 1, description = 'defaced'`
    await sql`update invoices set paid_on = '2026-01-01', reminders_paused = true`
    await sql`update business_settings set name = 'defaced', email = 'someone@example.com', email_domain_verified = true, messages_on = false`
    expect(await snapshot()).not.toEqual(before)

    await db.transaction(async (tx) => resetDemoDatabase(tx))

    expect(await snapshot()).toEqual(before)
  })
})
