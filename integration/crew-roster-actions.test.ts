import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

import type { Session } from '@/lib/auth'

import { createScratchDatabase, dropScratchDatabase, type Db, type Sql } from './harness'

// THE ROSTER'S REAL ACTIONS AGAINST REAL POSTGRES (TURF-069). What matters is the rows left behind, so
// nothing here is mocked except the connection, the session and Next's cache.

let sql: Sql
let db: Db

vi.mock('@/db/client', () => ({
  get db() {
    return db
  },
}))
vi.mock('next/cache', () => ({ revalidatePath: () => {} }))

const { setSessionProvider, resetSessionProvider } = await import('@/auth/session-provider')
const { addCrewPerson, endCrewPerson, moveCrewPerson } = await import('@/actions/crew-people')
const { getCrewRoster } = await import('@/db/queries/crew-roster')

const TODAY = '2026-08-21'
const USER_ID = '66666666-6666-4666-8666-666666666666'
let crewA = ''
let crewB = ''

function signInAs(role: 'office' | 'crew'): void {
  const session: Session = {
    userId: USER_ID,
    email: 'someone@example.com',
    name: 'Someone',
    role,
    assignedCrew: role === 'crew' ? 'Crew A' : null,
    expiresAt: new Date(Date.now() + 86_400_000),
  }
  setSessionProvider({ getSession: async () => session })
}

beforeAll(async () => {
  const scratch = await createScratchDatabase()
  sql = scratch.sql
  db = scratch.db
  await sql`insert into users (id, email, name, role) values (${USER_ID}, 'someone@example.com', 'Someone', 'office')`
  const crews = await sql<{ id: string }[]>`
    insert into crews (name, color_tone, sort_order)
    values ('Crew A', 'complete', 1), ('Crew B', 'snow', 2) returning id`
  crewA = crews[0]!.id
  crewB = crews[1]!.id
}, 180_000)

afterAll(async () => {
  resetSessionProvider()
  if (sql !== undefined) await dropScratchDatabase(sql)
})

beforeEach(async () => {
  await sql`delete from crew_person_assignments`
  signInAs('office')
})

const luis = () => ({
  firstName: 'Test',
  lastName: 'Person',
  employmentType: 'seasonal',
  crewId: crewA,
  assignedOn: '2026-04-06',
})

const rows = () => sql<
  { id: string; crew: string; first_name: string; employment_type: string; from: string; to: string | null }[]
>`
  select id, crew, first_name, employment_type, assigned_on::text as from, released_on::text as to
  from crew_person_assignments order by assigned_on`

async function addOne(): Promise<string> {
  expect((await addCrewPerson(luis(), TODAY)).ok).toBe(true)
  return (await rows())[0]!.id
}

describe('who may use the roster', () => {
  it.each(['crew', 'signed out'] as const)('refuses %s on every action and the read', async (who) => {
    const id = await addOne()
    if (who === 'crew') signInAs('crew')
    else resetSessionProvider()

    const results = [
      await addCrewPerson({ ...luis(), firstName: 'Other' }, TODAY),
      await moveCrewPerson({ assignmentId: id, crewId: crewB, startsOn: '2026-08-01' }, TODAY),
      await endCrewPerson({ assignmentId: id, releasedOn: '2026-08-01' }, TODAY),
    ]
    expect(results.map((result) => result.ok)).toEqual([false, false, false])
    expect(await rows()).toMatchObject([{ crew: 'Crew A', to: null }])
    expect(await getCrewRoster({ role: 'crew' }, TODAY)).toBeNull()
  })
})

describe('adding someone', () => {
  it('tidies spaces in the name and shows them on the roster', async () => {
    const result = await addCrewPerson({ ...luis(), firstName: '  Mary   Ann ' }, TODAY)
    expect(result).toEqual({ ok: true, data: { personName: 'Mary Ann Person', crewName: 'Crew A' } })
    const roster = await getCrewRoster({ role: 'office' }, TODAY)
    expect(roster?.crews.map((crew) => crew.people.map((p) => p.firstName))).toEqual([['Mary Ann'], []])
  })

  it('refuses somebody already there, in any case', async () => {
    await addOne()
    const again = await addCrewPerson({ ...luis(), firstName: 'TEST', assignedOn: '2026-08-01' }, TODAY)
    expect(again).toMatchObject({ ok: false, error: { code: 'ALREADY_ON_CREW' } })
    expect(await rows()).toHaveLength(1)
  })

  it('writes one row when the same form is submitted twice at once', async () => {
    const results = await Promise.all([addCrewPerson(luis(), TODAY), addCrewPerson(luis(), TODAY)])
    expect(results.filter((result) => result.ok)).toHaveLength(1)
    expect(await rows()).toHaveLength(1)
  })

  it.each([
    [{ firstName: '   ' }, 'firstName'],
    [{ employmentType: 'owner' }, 'employmentType'],
    [{ assignedOn: '2026-02-30' }, 'assignedOn'],
    [{ assignedOn: '2027-08-01' }, 'assignedOn'],
    [{ crewId: '' }, 'crewId'],
  ])('refuses %o and says which field', async (bad, field) => {
    const result = await addCrewPerson({ ...luis(), ...bad }, TODAY)
    expect(result.ok ? {} : result.error.fields).toHaveProperty(field)
    expect(await rows()).toHaveLength(0)
  })
})

describe('moving someone', () => {
  it('closes the old row the day before and keeps it', async () => {
    const id = await addOne()
    const result = await moveCrewPerson({ assignmentId: id, crewId: crewB, startsOn: '2026-08-10' }, TODAY)
    expect(result.ok).toBe(true)
    expect(await rows()).toMatchObject([
      { crew: 'Crew A', from: '2026-04-06', to: '2026-08-09' },
      { crew: 'Crew B', from: '2026-08-10', to: null, employment_type: 'seasonal' },
    ])
  })

  it.each([
    ['the crew they are on', () => ({ crewId: crewA, startsOn: '2026-08-10' }), 'SAME_CREW'],
    ['a day before they started', () => ({ crewId: crewB, startsOn: '2026-04-06' }), 'MOVE_BEFORE_START'],
  ])('refuses %s and changes nothing', async (_label, input, code) => {
    const id = await addOne()
    const result = await moveCrewPerson({ assignmentId: id, ...input() }, TODAY)
    expect(result).toMatchObject({ ok: false, error: { code } })
    expect(await rows()).toMatchObject([{ crew: 'Crew A', to: null }])
  })
})

describe('ending someone’s time', () => {
  it('keeps the row, and lets them come back next season', async () => {
    const id = await addOne()
    expect((await endCrewPerson({ assignmentId: id, releasedOn: '2026-08-14' }, TODAY)).ok).toBe(true)
    const roster = await getCrewRoster({ role: 'office' }, TODAY)
    expect(roster?.past).toHaveLength(1)

    const overlapping = await addCrewPerson({ ...luis(), assignedOn: '2026-08-14' }, TODAY)
    expect(overlapping).toMatchObject({ ok: false, error: { code: 'ALREADY_ON_CREW' } })
    expect((await addCrewPerson({ ...luis(), assignedOn: '2026-08-15' }, TODAY)).ok).toBe(true)
  })

  it('refuses a last day before the first, and a second ending', async () => {
    const id = await addOne()
    expect(await endCrewPerson({ assignmentId: id, releasedOn: '2026-04-05' }, TODAY)).toMatchObject({
      ok: false,
      error: { code: 'END_BEFORE_START' },
    })
    await endCrewPerson({ assignmentId: id, releasedOn: '2026-08-14' }, TODAY)
    expect(await endCrewPerson({ assignmentId: id, releasedOn: '2026-08-20' }, TODAY)).toMatchObject({
      ok: false,
      error: { code: 'ASSIGNMENT_NOT_FOUND' },
    })
    expect(await rows()).toMatchObject([{ to: '2026-08-14' }])
  })
})
