import postgres from 'postgres'
import { expect, test as setup } from '@playwright/test'

import { TODAY, visitRows } from '../src/db/seed/data'

// THE SEEDED DAY IS TODAY (TURF-072). Runs in the `setup` project, so every signed-in project depends
// on it: a stale seed fails HERE, once, by name, instead of as a dozen crew specs asserting against an
// empty route with unrelated-looking messages. That was a wrong diagnosis twice over (handoff,
// 2026-08-31): it reads exactly like a regression in whatever work is in flight.
//
// THE SEED'S OWN ROWS, NOT "ANY VISIT TODAY". A spec that books a one-off job for today would satisfy
// a bare count while the route the crew specs need is still on the day the seed last ran. So this asks
// for the rows the seed WOULD write today — `TODAY` is re-derived from the clock when this file loads,
// exactly as `npm run db:seed` derives it — and checks that they exist with today's date. Matching on
// id alone is not enough either: some seeded visits keep a fixed id across days, so a stale row has
// the right id and the wrong date.
//
// NOT AN AUTOMATIC RE-SEED, deliberately (the ticket weighs it): silently re-seeding under someone
// debugging against hand-modified rows is a surprise nobody asked for. A named failure that says the
// one command to run is the fix.

setup('the seeded route is today, not the day the seed last ran', async () => {
  const url = process.env.DATABASE_URL
  if (!url) throw new Error('DATABASE_URL is not set; the e2e suite runs against a seeded database.')

  const todaysIds = visitRows.filter((visit) => visit.scheduledDate === TODAY).map((visit) => visit.id)
  expect(todaysIds.length, 'the seed itself schedules nothing today — see src/db/seed/data.ts').toBeGreaterThan(0)

  const sql = postgres(url, { max: 1, onnotice: () => {} })
  try {
    const [row] = await sql`
      select count(*)::int as n from visits
      where id = any(${todaysIds}) and scheduled_date = ${TODAY}
    `
    expect(
      row?.n ?? 0,
      `the seeded day is stale: none of the seed's ${todaysIds.length} visits for ${TODAY} are in the ` +
        'database. Run `npm run db:seed`. This is the environment, not a code failure.',
    ).toBeGreaterThan(0)
  } finally {
    await sql.end()
  }
})
