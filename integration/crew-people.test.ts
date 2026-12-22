import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

import {
  createScratchDatabase,
  dropScratchDatabase,
  expectRejectedBy,
  inRolledBackTransaction,
  type Db,
  type Sql,
} from './harness'

// THE CREW ROSTER AGAINST REAL POSTGRES (TURF-069): the constraints, and the reset that has to leave
// nobody's name on the public demo.

let sql: Sql
let db: Db

beforeAll(async () => {
  const scratch = await createScratchDatabase()
  sql = scratch.sql
  db = scratch.db
  vi.resetModules()
  const { seed } = await import('@/db/seed/index')
  await db.transaction(async (tx) => seed(tx))
}, 180_000)

afterAll(async () => {
  if (sql !== undefined) await dropScratchDatabase(sql)
})

type Person = { first?: string; last?: string; type?: string; from?: string; to?: string | null }

async function addPerson(tx: Sql, person: Person = {}): Promise<void> {
  const { first = 'Test', last = 'Person', type = 'employee', from = '2026-04-06', to = null } = person
  await tx`
    insert into crew_person_assignments
      (crew_id, crew, first_name, last_name, employment_type, assigned_on, released_on)
    select id, name, ${first}, ${last}, ${type}, ${from}, ${to} from crews where name = 'Crew A'
  `
}

describe('crew_person_assignments', () => {
  it('refuses the same person twice on one crew while the first row is open, whatever the case', async () => {
    await inRolledBackTransaction(sql, async (tx) => {
      await addPerson(tx)
      await expectRejectedBy('crew_person_assignments_one_open_per_person', () =>
        addPerson(tx, { first: 'TEST' }),
      )
    })
  })

  it('takes the same person back the next season', async () => {
    await inRolledBackTransaction(sql, async (tx) => {
      await addPerson(tx, { to: '2026-10-30' })
      await addPerson(tx, { from: '2027-04-05' })
      const rows = await tx`select id from crew_person_assignments`
      expect(rows).toHaveLength(2)
    })
  })

  it.each([
    ['a blank name', { first: '' }, 'crew_person_assignments_names_normalized'],
    ['a name with a stray space', { last: 'Person ' }, 'crew_person_assignments_names_normalized'],
    ['an unknown employment type', { type: 'owner' }, 'crew_person_assignments_employment_type_known'],
    ['an end before the start', { to: '2026-04-05' }, 'crew_person_assignments_range_ordered'],
  ] as const)('refuses %s', async (_label, person, constraint) => {
    await inRolledBackTransaction(sql, async (tx) => {
      await expectRejectedBy(constraint, () => addPerson(tx, person))
    })
  })

  it('keeps a crew that has ever had someone on it', async () => {
    await inRolledBackTransaction(sql, async (tx) => {
      await tx`insert into crews (name, color_tone) values ('Crew Z', 'idle')`
      await tx`
        insert into crew_person_assignments (crew_id, crew, first_name, last_name, employment_type, assigned_on)
        select id, name, 'Test', 'Person', 'seasonal', '2026-04-06' from crews where name = 'Crew Z'
      `
      await expectRejectedBy('crew_person_assignments_crew', () =>
        tx`delete from crews where name = 'Crew Z'`,
      )
    })
  })
})

describe('the demo reset', () => {
  it('starts with nobody, and removes everybody a visitor typed', async () => {
    expect(await sql`select id from crew_person_assignments`).toHaveLength(0)

    await addPerson(sql)
    await addPerson(sql, { first: 'Second', to: '2026-10-30' })
    const before = await sql`select id from equipment`

    const { resetDemoDatabase } = await import('@/db/destructive/demo-reset')
    const report = await db.transaction(async (tx) => resetDemoDatabase(tx))

    expect(report.purged).toContainEqual({ table: 'crew_person_assignments', rows: 2 })
    expect(await sql`select id from crew_person_assignments`).toHaveLength(0)
    // Emptying one table must not have emptied its neighbours.
    expect(await sql`select id from equipment`).toHaveLength(before.length)
  })
})
