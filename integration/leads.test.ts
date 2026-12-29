import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

import type { Session } from '@/lib/auth'

import { createScratchDatabase, dropScratchDatabase, type Db, type Sql } from './harness'

// WORKING A LEAD, REAL ACTIONS AGAINST REAL POSTGRES (TURF-089). What matters is the rows left behind:
// winning a lead writes three tables, and must write all of them once or none of them.

let sql: Sql
let db: Db

vi.mock('@/db/client', () => ({
  get db() {
    return db
  },
}))
vi.mock('next/cache', () => ({ revalidatePath: () => {} }))

const { setSessionProvider, resetSessionProvider } = await import('@/auth/session-provider')
const { createLead, logLead, loseLead, reopenLead, updateLead, winLead } = await import('@/actions/leads')
const { getCustomerChoices, getLead } = await import('@/db/queries/leads')
const { businessLocalDate } = await import('@/lib/datetime')

const USER_ID = '66666666-6666-4666-8666-666666666666'
const OFFICE = { role: 'office' as const }
const LEAD = { name: 'Victor Tran', phone: '(612) 555-0172', email: 'v@example.com', source: 'referral', propertyType: 'residential' }
const ADDRESS = { name: 'Victor Tran', addressLine1: '12 Elm St', city: 'Larkhaven', state: 'MN', postalCode: '55369', propertyType: 'municipal' }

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

async function addLead(overrides: Record<string, string> = {}): Promise<string> {
  const result = await createLead({ ...LEAD, ...overrides })
  if (!result.ok) throw new Error(JSON.stringify(result.error))
  return result.data.leadId
}

const record = async (id: string) => {
  const lead = await getLead(id, OFFICE, businessLocalDate())
  if (lead === null) throw new Error('lead not found')
  return lead
}

const count = async (table: string) => Number((await sql.unsafe(`select count(*) as n from ${table}`))[0]?.n)

beforeAll(async () => {
  const scratch = await createScratchDatabase()
  sql = scratch.sql
  db = scratch.db
  await sql`insert into users (id, email, name, role) values (${USER_ID}, 'someone@example.com', 'Someone', 'office')`
}, 180_000)

afterAll(async () => {
  resetSessionProvider()
  if (sql !== undefined) await dropScratchDatabase(sql)
})

beforeEach(async () => {
  await sql`delete from leads`
  await sql`delete from properties`
  await sql`delete from customers`
  signInAs('office')
})

describe('a lead from first call to customer', () => {
  it('keeps the history of what was said and where it moved', async () => {
    const id = await addLead()
    await logLead({ id, note: 'Left a voicemail', stage: 'contacted', followUpOn: '2030-01-04' })
    // Only the date moves, so there is nothing to add to the history.
    await logLead({ id, note: '', stage: 'contacted', followUpOn: '2030-01-05' })

    const lead = await record(id)
    expect(lead).toMatchObject({ stage: 'contacted', followUpOn: '2030-01-05' })
    expect(lead.history.map((h) => [h.toStage, h.note, h.who])).toEqual([
      ['contacted', 'Left a voicemail', 'Someone'],
      ['new', null, 'Someone'],
    ])
  })

  it('becomes a customer and a property that point back at it', async () => {
    const id = await addLead({ followUpOn: '2030-01-04' })
    const won = await winLead({ id, ...ADDRESS })
    expect(won.ok).toBe(true)

    const lead = await record(id)
    expect(lead).toMatchObject({ stage: 'won', followUpOn: null, customer: { name: 'Victor Tran' } })
    const [row] = await sql`
      select c.billing_phone, c.billing_email, c.type as customer_type, p.address_line1, p.type as property_type
      from customers c join properties p on p.customer_id = c.id where c.id = ${lead.customer!.id}`
    expect(row).toEqual({
      billing_phone: LEAD.phone,
      billing_email: LEAD.email,
      customer_type: 'government',
      address_line1: '12 Elm St',
      property_type: 'municipal',
    })
  })

  it('makes one customer when two people click at once', async () => {
    const id = await addLead()
    const results = await Promise.all([winLead({ id, ...ADDRESS }), winLead({ id, ...ADDRESS })])
    expect(results.filter((r) => r.ok)).toHaveLength(1)
    expect([await count('customers'), await count('properties')]).toEqual([1, 1])
  })

  it('adds the property to an existing account instead of making a second one', async () => {
    await sql`insert into customers (name) values ('Ridgeline HOA')`
    const [choice] = await getCustomerChoices(OFFICE)
    const id = await addLead()
    expect((await winLead({ id, customerId: choice!.id, ...ADDRESS })).ok).toBe(true)
    expect(await count('customers')).toBe(1)
    expect((await record(id)).customer?.name).toBe('Ridgeline HOA')
  })

  it('leaves the lead open when the chosen customer does not exist', async () => {
    const id = await addLead()
    const result = await winLead({ id, customerId: USER_ID, ...ADDRESS })
    expect(result).toMatchObject({ ok: false, error: { fields: { customerId: expect.any(String) } } })
    expect((await record(id)).stage).toBe('new')
    expect(await count('properties')).toBe(0)
  })
})

describe('closing a lead', () => {
  it('records why it was lost, refuses more calls, and can be reopened for today', async () => {
    const id = await addLead()
    expect((await loseLead({ id, reason: 'price', note: 'Too much' })).ok).toBe(true)
    expect(await record(id)).toMatchObject({ stage: 'lost', lostReason: 'price' })
    expect(await logLead({ id, stage: 'contacted' })).toMatchObject({ ok: false, error: { code: 'LEAD_NOT_OPEN' } })
    expect(await winLead({ id, ...ADDRESS })).toMatchObject({ ok: false, error: { code: 'LEAD_NOT_OPEN' } })

    expect((await reopenLead({ id })).ok).toBe(true)
    expect(await record(id)).toMatchObject({ stage: 'contacted', lostReason: null, followUpLabel: 'Today' })
  })

  it('does not reopen a won lead, which already has a customer', async () => {
    const id = await addLead()
    await winLead({ id, ...ADDRESS })
    expect(await reopenLead({ id })).toMatchObject({ ok: false, error: { code: 'LEAD_NOT_LOST' } })
  })
})

describe('who may do it', () => {
  it('refuses a crew session on every action and writes nothing', async () => {
    const id = await addLead()
    signInAs('crew')
    const attempts = [
      createLead(LEAD),
      updateLead({ id, ...LEAD, name: 'Changed' }),
      logLead({ id, stage: 'quoted' }),
      loseLead({ id, reason: 'price' }),
      reopenLead({ id }),
      winLead({ id, ...ADDRESS }),
    ]
    for (const result of await Promise.all(attempts)) expect(result.ok).toBe(false)
    expect(await count('leads')).toBe(1)
    expect(await record(id)).toMatchObject({ name: 'Victor Tran', stage: 'new' })
  })
})
