import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

import { createScratchDatabase, dropScratchDatabase, type Db, type Sql } from './harness'

// "WHO WAS HERE?" AGAINST REAL POSTGRES (TURF-069): which stop the names come from, what the office
// lookup counts, and that the nightly reset clears what a demo visitor typed.

let sql: Sql
let db: Db
let crewA: string[] = []
let crewB: string[] = []

vi.mock('@/db/client', () => ({
  get db() {
    return db
  },
}))

const OFFICE = { role: 'office' as const, scope: { kind: 'all' as const } }
const NOW = new Date('2027-01-06T06:30:00Z') // 12:30am in Chicago: the date has just changed.
const hoursAgo = (hours: number) => new Date(NOW.getTime() - hours * 3_600_000)

beforeAll(async () => {
  const scratch = await createScratchDatabase()
  sql = scratch.sql
  db = scratch.db
  vi.resetModules()
  const { seed } = await import('@/db/seed/index')
  await db.transaction(async (tx) => seed(tx))
  const idsFor = async (crew: string) =>
    (
      await sql<{ id: string }[]>`
        select id from visits where assigned_crew = ${crew} and status = 'scheduled'
        order by scheduled_date, id limit 4`
    ).map((row) => row.id)
  crewA = await idsFor('Crew A')
  crewB = await idsFor('Crew B')
  expect(crewA.length).toBeGreaterThanOrEqual(3)
  expect(crewB.length).toBeGreaterThanOrEqual(1)
}, 180_000)

afterAll(async () => {
  if (sql !== undefined) await dropScratchDatabase(sql)
})

beforeEach(async () => {
  await sql`
    update visits set status = 'scheduled', arrival_at = null, arrival_source = null,
      departure_at = null, departure_source = null, labor_hours = null, crew_size = null,
      completed_at = null, who_was_here = null
    where id in ${sql([...crewA, ...crewB])}`
})

async function finish(id: string, leftAt: Date, names: string | null, on = '2027-01-05') {
  const arrivedAt = new Date(leftAt.getTime() - 1_800_000)
  await sql`
    update visits set status = 'complete', scheduled_date = ${on},
      arrival_at = ${arrivedAt.toISOString()}, arrival_source = 'manual',
      departure_at = ${leftAt.toISOString()}, departure_source = 'manual',
      labor_hours = 0.5, crew_size = 1, completed_at = ${leftAt.toISOString()}, who_was_here = ${names}
    where id = ${id}`
}

async function carried(id: string, reference = NOW): Promise<string | null> {
  const { getPreviousStopNames } = await import('@/db/queries/todays-route')
  return getPreviousStopNames(OFFICE, id, reference)
}

describe('the names carried to the next stop', () => {
  it('come from the crew’s last stop, even across midnight', async () => {
    await finish(crewA[0]!, hoursAgo(2), 'Sam')
    await finish(crewA[1]!, hoursAgo(1), 'Sam, Alex')
    expect(await carried(crewA[2]!)).toBe('Sam, Alex')
  })

  it('stay blank when the last stop was left blank', async () => {
    await finish(crewA[0]!, hoursAgo(2), 'Sam')
    await finish(crewA[1]!, hoursAgo(1), null)
    expect(await carried(crewA[2]!)).toBeNull()
  })

  it('never come from another crew, or from an earlier shift', async () => {
    await finish(crewB[0]!, hoursAgo(1), 'Other crew')
    await finish(crewA[0]!, hoursAgo(5), 'Earlier shift')
    expect(await carried(crewA[2]!)).toBeNull()
  })

  it('never come from the office roster', async () => {
    await sql`
      insert into crew_person_assignments (crew_id, crew, first_name, last_name, employment_type, assigned_on)
      select id, name, 'Roster', 'Person', 'employee', '2026-04-06' from crews where name = 'Crew A'`
    await finish(crewA[0]!, hoursAgo(1), null)
    expect(await carried(crewA[1]!)).toBeNull()
    await sql`delete from crew_person_assignments`
  })
})

describe('the office day lookup', () => {
  it('shows what each crew wrote that day, and how many stops it covers', async () => {
    await finish(crewA[0]!, hoursAgo(3), 'Sam, Alex')
    await finish(crewA[1]!, hoursAgo(2), 'sam, alex')
    await finish(crewA[2]!, hoursAgo(1), null)
    await finish(crewB[0]!, hoursAgo(1), 'Next day', '2027-01-06')

    const { getCrewDay } = await import('@/db/queries/crew-roster')
    const day = await getCrewDay({ role: 'office' }, '2027-01-05')
    expect(day?.find((crew) => crew.name === 'Crew A')).toMatchObject({
      people: [],
      wrote: [{ names: 'Sam, Alex', stops: 2 }],
      finishedStops: 3,
    })
    expect(day?.find((crew) => crew.name === 'Crew B')).toMatchObject({ wrote: [], finishedStops: 0 })
  })
})

describe('the headcount beside the crew list', () => {
  it('counts who was on that crew that day, for the office only', async () => {
    await finish(crewA[0]!, hoursAgo(1), null)
    await sql`
      insert into crew_person_assignments
        (crew_id, crew, first_name, last_name, employment_type, assigned_on, released_on)
      select c.id, c.name, p.first, 'Person', 'employee', p.from_day::date, p.to_day::date
      from (values
        ('Crew A', 'Current', '2026-04-06', null), ('Crew A', 'Last day', '2026-04-06', '2027-01-05'),
        ('Crew A', 'Gone', '2026-04-06', '2027-01-04'), ('Crew A', 'Later', '2027-01-06', null),
        ('Crew B', 'Elsewhere', '2026-04-06', null)
      ) as p (crew, first, from_day, to_day) join crews c on c.name = p.crew`
    try {
      const [row] = await sql<{ id: string }[]>`
        select property_id as id from visits where id = ${crewA[0]!}`
      const { getPropertyActivityThread } = await import('@/db/queries/property-activity')
      const read = async (role: 'office' | 'crew') =>
        (await getPropertyActivityThread(row!.id, { role }, { limit: 500 }))?.visits.find(
          (visit) => visit.id === crewA[0],
        )
      expect(await read('office')).toMatchObject({ crewSize: 1, rosterSize: 2 })
      const asCrew = await read('crew')
      expect(asCrew).toBeDefined()
      expect(asCrew).not.toHaveProperty('rosterSize')
      expect(asCrew).not.toHaveProperty('crewSize')
    } finally {
      await sql`delete from crew_person_assignments`
    }
  })
})

describe('the demo reset', () => {
  it('clears names typed on finished and on still-scheduled seeded visits', async () => {
    await finish(crewA[0]!, hoursAgo(1), 'Typed by a visitor')
    await sql`
      update visits set who_was_here = 'Typed by a visitor'
      where id = (select id from visits where status = 'complete' and id <> ${crewA[0]!} limit 1)`

    const { resetDemoDatabase } = await import('@/db/destructive/demo-reset')
    await db.transaction(async (tx) => resetDemoDatabase(tx))
    expect(await sql`select id from visits where who_was_here is not null`).toHaveLength(0)
  })
})
