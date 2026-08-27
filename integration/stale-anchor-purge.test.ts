import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

import { createScratchDatabase, dropScratchDatabase, type Db, type Sql } from './harness'

// THE DATE-ROLL PURGE, AGAINST A REAL DATABASE (TURF-064).
//
// THE BUG. `TODAY = businessLocalDate()`, so three of the seed's keys spell a date derived from the day
// it RUNS, and every id is a UUIDv5 of its key. Seed on two different days and the first day's rows
// stay, because the seed is an upsert that (until now) never deleted. Measured on the demo: 93 visits
// where the seed defines 71 — 22 orphaned visits plus 65 orphaned status events.
//
// WHY THIS NEEDS A REAL DATABASE. `src/db/seed/stale-ids.test.ts` proves the id ARITHMETIC without one,
// and that is where the interesting edge cases live. What it structurally cannot show is the thing that
// actually went wrong: rows accumulating across two runs. That needs two runs and a table to count.
//
// The clock is moved with `vi.setSystemTime` and the seed module re-imported, which is the only honest
// way to produce a second anchor — `TODAY` is a module-level constant, so re-evaluation IS the shift.
//
// This test is why `index.ts` now EXPORTS `seed()` and the CLI lives in `run.ts`. Importing the old
// module ran the seed against whatever `DATABASE_URL` pointed at, as a side effect of the import —
// which made this test impossible to write and forced `demo-reset.ts` to duplicate the upsert logic.

let sql: Sql
let db: Db

beforeAll(async () => {
  const scratch = await createScratchDatabase()
  sql = scratch.sql
  db = scratch.db
}, 180_000)

afterAll(async () => {
  if (sql !== undefined) await dropScratchDatabase(sql)
})

async function count(table: string): Promise<number> {
  const rows = await sql.unsafe(`select count(*)::int as n from ${table}`)
  return Number((rows[0] as { n: number } | undefined)?.n ?? 0)
}

/** Run the seed's own writer against the scratch database, at whatever the current fake clock says. */
async function runSeed(): Promise<void> {
  vi.resetModules()
  const { seed } = await import('@/db/seed/index')
  await db.transaction(async (tx) => seed(tx))
}

describe('a date roll no longer orphans seeded rows', () => {
  it('leaves exactly the seed’s own row count after seeding across a boundary', async () => {
    // FIRST RUN at a fixed anchor.
    vi.setSystemTime(new Date('2026-08-20T15:00:00Z'))
    await runSeed()
    const firstVisits = await count('visits')
    expect(firstVisits).toBeGreaterThan(0)

    // A hand-created row, with a v4 uuid — the non-destructive promise made concrete.
    await sql`
      insert into customers (id, name) values (gen_random_uuid(), 'Hand-made, must survive')
    `
    const handMade = await count('customers')

    // SECOND RUN one day later. Before TURF-064 this left the first run's Hollen rows behind.
    vi.setSystemTime(new Date('2026-08-21T15:00:00Z'))
    await runSeed()

    const { visitRows } = await import('@/db/seed/data')
    expect(
      await count('visits'),
      'seeding across a date boundary left orphaned visits behind',
    ).toBe(visitRows.length)

    // AND THE HAND-MADE ROW IS STILL THERE. This is the assertion that makes the purge trustworthy:
    // it deletes a previous run's rows and nothing else.
    expect(await count('customers')).toBe(handMade)

    vi.useRealTimers()
  }, 300_000)
})
