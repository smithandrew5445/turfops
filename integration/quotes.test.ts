import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

import type { Session } from '@/lib/auth'

import { createScratchDatabase, dropScratchDatabase, type Db, type Sql } from './harness'

// A QUOTE FROM THE OWNER'S PRICE TO THE CUSTOMER'S ANSWER (TURF-093), against real Postgres.

let sql: Sql
let db: Db
const HEADERS = new Headers({ 'x-forwarded-for': '203.0.113.9' })

vi.mock('@/db/client', () => ({ get db() { return db } }))
vi.mock('next/cache', () => ({ revalidatePath: () => {} }))
vi.mock('next/server', () => ({ after: () => {} }))
vi.mock('next/headers', () => ({ headers: async () => HEADERS }))
vi.stubEnv('AUTH_SECRET', 'integration-secret-that-is-long-enough')
vi.stubEnv('AUTH_URL', 'http://localhost:3000')
vi.stubEnv('RESEND_API_KEY', '')

const { setSessionProvider, resetSessionProvider } = await import('@/auth/session-provider')
const { createLead, loseLead, winLead } = await import('@/actions/leads')
const { answerQuote, saveQuote, submitQuoteAnswer } = await import('@/actions/quotes')
const { canEmailQuote, getQuote, getQuoteByToken, getSalesResults } = await import('@/db/queries/quotes')
const { getLead, getLeadList, parseLeadListFilters } = await import('@/db/queries/leads')
const { queueDailyMessages } = await import('@/messaging/daily')
const { sendQueued } = await import('@/messaging/outbox')
const { addDays } = await import('@/actions/invoices.schema')
const { businessLocalDate } = await import('@/lib/datetime')

const TODAY = businessLocalDate()
const USER_ID = '88888888-8888-4888-8888-888888888888'
const OFFICE = { role: 'office' as const }
const CREW = { role: 'crew' as const }
const MOW = { 'description-0': 'Mow weekly', 'price-0': '45', 'unit-0': 'visit', 'times-0': '26' }
const ADDRESS = { name: 'Vic Tran', addressLine1: '12 Elm St', city: 'Larkhaven', state: 'MN', postalCode: '55369', propertyType: 'residential' }

function signInAs(role: 'office' | 'crew' | null): void {
  const session: Session = {
    userId: USER_ID, email: 'someone@example.com', name: 'Someone', role: role ?? 'office',
    assignedCrew: role === 'crew' ? 'Crew A' : null, expiresAt: new Date(Date.now() + 86_400_000),
  }
  setSessionProvider({ getSession: async () => (role === null ? null : session) })
}

async function lead(email = 'vic@example.com'): Promise<string> {
  const made = await createLead({ name: 'Vic Tran', phone: '(612) 555-0172', email, source: 'referral', propertyType: 'residential' })
  if (!made.ok) throw new Error(JSON.stringify(made.error))
  return made.data.leadId
}

async function quote(leadId: string, over: Record<string, string> = {}): Promise<string> {
  const saved = await saveQuote({ leadId, ...MOW, ...over })
  if (!saved.ok) throw new Error(JSON.stringify(saved.error))
  return (await sql`select token from quotes where lead_id = ${leadId} and status = 'open'`)[0]!.token
}

const deliveries = async () => (await sql`select kind, status, recipient_email as to, body from message_deliveries order by created_at`).map((row) => ({ ...row }))
const daily = () => db.transaction((tx) => queueDailyMessages(tx, TODAY))
const yes = (token: string) => answerQuote({ answer: 'yes', token, name: 'Vic T.' })

beforeAll(async () => {
  const scratch = await createScratchDatabase()
  sql = scratch.sql
  db = scratch.db
  await sql`insert into users (id, email, name, role) values (${USER_ID}, 'someone@example.com', 'Someone', 'office')`
}, 180_000)

afterAll(async () => {
  resetSessionProvider()
  vi.unstubAllEnvs()
  if (sql !== undefined) await dropScratchDatabase(sql)
})

beforeEach(async () => {
  for (const table of ['message_deliveries', 'message_templates', 'email_opt_outs', 'leads', 'properties', 'customers', 'rate_limits', 'business_settings']) {
    await sql.unsafe(`delete from ${table}`)
  }
  await sql`insert into business_settings (id, name, phone, email, messages_on, morning_email_on)
            values (1, 'Smith Lawn', '(612) 555-0100', 'office@smithlawn.example', false, false)`
  signInAs('office')
})

describe('writing one', () => {
  it('moves the lead to quoted, sets the next call and writes the history', async () => {
    const id = await lead()
    await quote(id, { 'description-1': 'Cleanup', 'price-1': '120', 'unit-1': 'once' })
    const record = await getLead(id, OFFICE, TODAY)
    expect(record).toMatchObject({ stage: 'quoted', followUpOn: addDays(TODAY, 4) })
    expect(record!.history[0]!.note).toMatch(/^Quote \d{4}: \$45\.00 each visit, plus \$120\.00 one time\.$/)
    expect(await getQuote(id, OFFICE, TODAY)).toMatchObject({ status: 'open', isExpired: false, lines: [{ description: 'Mow weekly' }, { description: 'Cleanup' }] })
    expect(await deliveries()).toEqual([])
  })

  it('emails it when asked, even with automatic messages off, but not to someone who opted out', async () => {
    const id = await lead()
    const token = await quote(id, { send: 'email' })
    const [sent] = await deliveries()
    expect(sent).toMatchObject({ kind: 'quote_sent', to: 'vic@example.com' })
    expect(sent!.body).toContain(`http://localhost:3000/q/${token}`)
    expect(sent!.body).toContain('$45.00 each visit')

    await sql`delete from message_deliveries`
    await sql`insert into email_opt_outs (email) values ('vic@example.com')`
    await quote(id, { send: 'email' })
    expect(await deliveries()).toEqual([])
    // No email service here, so the button is not offered at all.
    expect(await canEmailQuote('vic@example.com', OFFICE)).toBe(false)
  })

  it('replaces the old one, whose link then says so and takes no answer', async () => {
    const id = await lead()
    const old = await quote(id)
    const next = await quote(id, { 'price-0': '40' })
    expect((await getQuoteByToken(old, TODAY))?.quote.status).toBe('replaced')
    expect((await yes(old)).ok).toBe(false)
    expect((await yes(next)).ok).toBe(true)
  })

  it('leaves one open quote when saved twice at once', async () => {
    const id = await lead()
    await Promise.all([saveQuote({ leadId: id, ...MOW }), saveQuote({ leadId: id, ...MOW })])
    expect(await sql`select 1 from quotes where lead_id = ${id} and status = 'open'`).toHaveLength(1)
  })

  it('refuses the crew, a closed lead and a date that has passed', async () => {
    const id = await lead()
    expect(await saveQuote({ leadId: id, ...MOW, goodUntil: addDays(TODAY, -1) })).toMatchObject({ ok: false, error: { fields: { goodUntil: expect.any(String) } } })
    await loseLead({ id, reason: 'price' })
    expect(await saveQuote({ leadId: id, ...MOW })).toMatchObject({ ok: false, error: { code: 'LEAD_NOT_OPEN' } })
    signInAs('crew')
    expect((await saveQuote({ leadId: id, ...MOW })).ok).toBe(false)
    expect(await getQuote(id, CREW, TODAY)).toBeNull()
    expect(await getSalesResults(CREW, addDays(TODAY, -365), TODAY)).toBeNull()
  })
})

describe('the customer answers', () => {
  it('a yes needs no account, tells the owner and tops the call list', async () => {
    const first = await lead('other@example.com')
    const id = await lead()
    const token = await quote(id)
    signInAs(null)
    expect((await yes(token)).ok).toBe(true)
    // A second press, or the back button.
    expect((await yes(token)).ok).toBe(false)

    expect(await getQuote(id, OFFICE, TODAY)).toMatchObject({ status: 'accepted', answeredBy: 'Vic T.' })
    const list = await getLeadList(OFFICE, parseLeadListFilters({}), TODAY)
    expect(list.groups[0]!.rows.map((row) => [row.id, row.answer])).toEqual([[id, 'yes'], [first, null]])
    const sent = await deliveries()
    expect(sent).toHaveLength(1)
    expect(sent[0]).toMatchObject({ kind: 'owner_notice', to: 'office@smithlawn.example', body: expect.stringContaining('(612) 555-0172') })
  })

  it('a no keeps the lead open to call, with the reason', async () => {
    const id = await lead()
    const token = await quote(id)
    expect((await answerQuote({ answer: 'no', token, reason: 'price', note: 'A bit much' })).ok).toBe(true)
    const record = await getLead(id, OFFICE, TODAY)
    expect(record).toMatchObject({ stage: 'quoted', followUpOn: TODAY })
    expect(record!.history[0]!.note).toContain('Reason: the price.\nA bit much')
  })

  it('is refused after the date, after the lead closes, without a name or with a made-up link', async () => {
    const id = await lead()
    const token = await quote(id)
    expect(await answerQuote({ answer: 'yes', token, name: ' ' })).toMatchObject({ ok: false, error: { fields: { name: expect.any(String) } } })
    expect((await yes('a'.repeat(24))).ok).toBe(false)
    expect(await getQuoteByToken('a'.repeat(24), TODAY)).toBeNull()
    expect(await getQuoteByToken("' or 1=1 --", TODAY)).toBeNull()
    await sql`update quotes set good_until = ${addDays(TODAY, -1)}`
    expect((await yes(token)).ok).toBe(false)
    expect((await getQuoteByToken(token, TODAY))?.quote.isExpired).toBe(true)
    await sql`update quotes set good_until = ${TODAY}`
    await loseLead({ id, reason: 'price' })
    expect((await yes(token)).ok).toBe(false)
  })

  it('is slowed down when one address keeps trying', async () => {
    const form = new FormData()
    form.set('answer', 'yes')
    form.set('token', 'a'.repeat(24))
    form.set('name', 'X')
    for (let n = 0; n < 20; n += 1) await submitQuoteAnswer({}, form)
    expect((await submitQuoteAnswer({}, form)).error?.message).toContain('wait a few minutes')
  })
})

describe('reminders about a quote', () => {
  // Every event, because anything logged after the quote means they are already talking.
  const ageQuote = (days: number) => sql`update lead_events set occurred_at = occurred_at - ${days} * interval '1 day'`

  it('carry the link, and stop once there is an answer', async () => {
    await sql`update business_settings set messages_on = true`
    const id = await lead()
    const token = await quote(id)
    await ageQuote(3)
    await daily()
    const [reminder] = await deliveries()
    expect(reminder).toMatchObject({ kind: 'quote_reminder_1', status: 'queued' })
    expect(reminder!.body).toContain(`/q/${token}`)

    // The answer arrives before the reminder leaves.
    await yes(token)
    await sendQueued(db, null)
    expect((await deliveries()).find((row) => row.kind === 'quote_reminder_1')?.status).toBe('canceled')
  })

  it('do not chase a price that has run out', async () => {
    await sql`update business_settings set messages_on = true`
    await quote(await lead())
    await ageQuote(3)
    await sql`update quotes set good_until = ${addDays(TODAY, -1)}`
    await daily()
    expect(await deliveries()).toEqual([])
    // The same quote a day earlier does get one, so it is the date that stopped it.
    await sql`update quotes set good_until = ${TODAY}`
    await daily()
    expect(await deliveries()).toHaveLength(1)
  })
})

describe('how sales are going', () => {
  it('counts a yes said in person, with what it is worth', async () => {
    const won = await lead()
    await quote(won)
    expect((await winLead({ id: won, ...ADDRESS })).ok).toBe(true)
    const lost = await lead()
    await quote(lost)
    await loseLead({ id: lost, reason: 'price' })
    await quote(await lead(), { 'price-0': '10', 'times-0': '10' })

    const results = await getSalesResults(OFFICE, addDays(TODAY, -365), TODAY)
    expect(results).toMatchObject({ won: 1, lost: 1, wonLabel: '$1,170.00', wonWithoutQuote: 0, waitingLabel: '$100.00', reasons: [{ label: 'Price was too high', count: 1 }] })
    expect(await getQuote(won, OFFICE, TODAY)).toMatchObject({ status: 'accepted', answeredBy: null })
  })
})
