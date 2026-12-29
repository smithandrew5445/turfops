import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

import type { ChannelSender } from '@/adapters/notifier/types'
import type { Session } from '@/lib/auth'

import { createScratchDatabase, dropScratchDatabase, type Db, type Sql } from './harness'

// WHO GETS EMAILED, AND WHO MUST NOT BE (TURF-090, TURF-091, TURF-015), against real Postgres.

let sql: Sql
let db: Db
const HEADERS = new Headers({ 'x-forwarded-for': '203.0.113.7' })

vi.mock('@/db/client', () => ({ get db() { return db } }))
vi.mock('next/cache', () => ({ revalidatePath: () => {} }))
vi.mock('next/server', () => ({ after: () => {} }))
vi.mock('next/headers', () => ({ headers: async () => HEADERS }))
vi.stubEnv('AUTH_SECRET', 'integration-secret-that-is-long-enough')
vi.stubEnv('AUTH_URL', 'http://localhost:3000')
vi.stubEnv('CRON_SECRET', 'integration-cron-secret')
vi.stubEnv('RESEND_API_KEY', '')

const { setSessionProvider, resetSessionProvider } = await import('@/auth/session-provider')
const { queueDailyMessages } = await import('@/messaging/daily')
const { sendQueued } = await import('@/messaging/outbox')
const { optOutToken } = await import('@/messaging/opt-out')
const { submitOptOut, submitQuoteRequest } = await import('@/actions/quote-request')
const { createInvoice, markInvoicePaid, markInvoiceUnpaid, setRemindersPaused } = await import('@/actions/invoices')
const settingsActions = await import('@/actions/settings')
const { GET } = await import('@/app/api/cron/daily/route')
const { addDays } = await import('@/actions/invoices.schema')
const { businessLocalDate } = await import('@/lib/datetime')

const TODAY = businessLocalDate()
const USER_ID = '66666666-6666-4666-8666-666666666666'

function signInAs(role: 'office' | 'crew'): void {
  const session: Session = {
    userId: USER_ID, email: 'someone@example.com', name: 'Someone', role,
    assignedCrew: role === 'crew' ? 'Crew A' : null, expiresAt: new Date(Date.now() + 86_400_000),
  }
  setSessionProvider({ getSession: async () => session })
}

function fakeSender(failures = 0) {
  const sent: { to: string; subject: string; body: string }[] = []
  let left = failures
  const sender: ChannelSender = {
    channel: 'email',
    canReach: () => true,
    async send(message) {
      if (left > 0) {
        left -= 1
        return { ok: false, error: { code: 'X', message: 'Try later.' } }
      }
      sent.push({ to: message.recipient.email ?? '', subject: message.subject, body: message.body })
      return { ok: true, data: { providerMessageId: 'm' } }
    },
  }
  return { sender, sent }
}

const form = (values: Record<string, string>) => {
  const data = new FormData()
  for (const [key, value] of Object.entries(values)) data.set(key, value)
  return data
}

const kinds = async () => (await sql`select kind from message_deliveries order by kind`).map((row) => row.kind)
const daily = () => db.transaction((tx) => queueDailyMessages(tx, TODAY))

async function customer(name: string, email: string | null = 'pays@example.com'): Promise<string> {
  const [row] = await sql<{ id: string }[]>`insert into customers (name, billing_email) values (${name}, ${email}) returning id`
  return row!.id
}

async function invoice(customerId: string, number: string, dueIn: number): Promise<string> {
  const result = await createInvoice({ customerId, number, amount: '100', sentOn: addDays(TODAY, -90), dueOn: addDays(TODAY, dueIn) })
  if (!result.ok) throw new Error(JSON.stringify(result.error))
  return result.data.id
}

async function quotedLead(daysAgo: number, email = 'lead@example.com'): Promise<string> {
  const [row] = await sql<{ id: string }[]>`
    insert into leads (name, email, source, stage, received_on) values ('Vic Tran', ${email}, 'other', 'quoted', ${TODAY}) returning id`
  await sql`insert into lead_events (lead_id, to_stage, occurred_at) values (${row!.id}, 'quoted', now() - ${daysAgo} * interval '1 day')`
  return row!.id
}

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
  for (const table of ['message_deliveries', 'message_templates', 'email_opt_outs', 'invoices', 'leads', 'customers', 'rate_limits', 'business_settings']) {
    await sql.unsafe(`delete from ${table}`)
  }
  await sql`insert into business_settings (id, name, phone, email, messages_on, morning_email_on)
            values (1, 'Smith Lawn', '(612) 555-0100', 'office@smithlawn.example', true, false)`
  signInAs('office')
})

describe('invoice reminders', () => {
  it('go out at the right time, say the right thing, and only once', async () => {
    const id = await customer('Dana Cole')
    await invoice(id, 'SOON', 3)
    await invoice(id, 'LATE', -3)
    await invoice(id, 'LATER', -14)
    await invoice(id, 'QUIET', 9)
    await invoice(id, 'ANCIENT', -80)

    expect(await daily()).toMatchObject({ invoiceReminders: 3 })
    expect(await daily()).toMatchObject({ invoiceReminders: 0 })
    expect(await kinds()).toEqual(['invoice_due_soon', 'invoice_late_1', 'invoice_late_2'])

    const { sender, sent } = fakeSender()
    await sendQueued(db, sender)
    await sendQueued(db, sender)
    expect(sent).toHaveLength(3)
    const late = sent.find((message) => message.subject.includes('LATE is'))!
    expect(late.body).toContain('Hi Dana,')
    expect(late.body).toContain('$100.00')
    expect(late.body).toContain('Smith Lawn')
    expect(late.body).not.toMatch(/[[\]]/)
  })

  it('skip anyone who paid, was paused, or has no email', async () => {
    const id = await customer('Dana Cole')
    const paid = await invoice(id, 'PAID', -3)
    const paused = await invoice(id, 'PAUSED', -3)
    await invoice(await customer('No Email', null), 'NOEMAIL', -3)
    await sql`update invoices set paid_on = ${TODAY} where id = ${paid}`
    await setRemindersPaused({ id: paused }, true)
    expect(await daily()).toMatchObject({ invoiceReminders: 0 })
  })

  it('are dropped if the money arrives before a retry', async () => {
    const id = await invoice(await customer('Dana Cole'), 'A', -3)
    await daily()
    await sendQueued(db, fakeSender(1).sender)
    await markInvoicePaid({ id })
    const { sender, sent } = fakeSender()
    await sendQueued(db, sender)
    expect(sent.map((message) => message.subject)).toEqual(['Thank you, we got your payment'])
  })

  it('thank someone once, however often it is marked paid', async () => {
    const id = await invoice(await customer('Dana Cole'), 'A', 5)
    expect((await markInvoicePaid({ id })).ok).toBe(true)
    expect((await markInvoicePaid({ id })).ok).toBe(false)
    await markInvoiceUnpaid({ id })
    await markInvoicePaid({ id })
    expect(await kinds()).toEqual(['invoice_thanks'])
  })

  it('use the owner’s own wording and timing', async () => {
    const saved = await settingsActions.saveMessage({
      kind: 'invoice_late_1', subject: 'Hey', body: 'You owe [amount]', isOn: 'on', waitDays: '5',
    })
    expect(saved.ok).toBe(true)
    await settingsActions.saveMessage({ kind: 'invoice_due_soon', subject: 'x', body: 'x', waitDays: '3' })
    const id = await customer('Dana Cole')
    await invoice(id, 'THREE', -3)
    await invoice(id, 'FIVE', -5)
    await invoice(id, 'SOON', 3)
    await daily()
    expect(await sql`select subject, body from message_deliveries`).toEqual([{ subject: 'Hey', body: 'You owe $100.00' }])
  })
})

describe('quote reminders', () => {
  it('go to people who have gone quiet, not to people we are talking to', async () => {
    await quotedLead(3)
    const talking = await quotedLead(3, 'talking@example.com')
    await sql`insert into lead_events (lead_id, note) values (${talking}, 'Called, wants it moved to May')`
    await quotedLead(1, 'fresh@example.com')
    expect(await daily()).toMatchObject({ quoteReminders: 1 })
    const [row] = await sql`select recipient_email, body from message_deliveries`
    expect(row!.recipient_email).toBe('lead@example.com')
    expect(row!.body).toContain('http://localhost:3000/stop?')
  })

  it('stop for good when someone asks', async () => {
    await quotedLead(3)
    await daily()
    expect((await submitOptOut({}, form({ email: 'lead@example.com', key: 'guess' }))).error).toBeDefined()
    expect((await submitOptOut({}, form({ email: 'lead@example.com', key: optOutToken('lead@example.com') }))).done).toBeDefined()
    const { sender, sent } = fakeSender()
    await sendQueued(db, sender)
    await quotedLead(3)
    await daily()
    await sendQueued(db, sender)
    expect(sent).toEqual([])
  })
})

describe('sending', () => {
  it('sends each message once when two runs overlap', async () => {
    const id = await customer('Dana Cole')
    for (const number of ['1', '2', '3']) await invoice(id, number, -3)
    await daily()
    const { sender, sent } = fakeSender()
    await Promise.all([sendQueued(db, sender), sendQueued(db, sender)])
    expect(sent).toHaveLength(3)
  })

  it('tries a failure again, and gives up after three', async () => {
    await invoice(await customer('Dana Cole'), '1', -3)
    await daily()
    const { sender, sent } = fakeSender(3)
    for (let run = 0; run < 5; run += 1) await sendQueued(db, sender)
    expect(sent).toEqual([])
    expect(await sql`select status, attempts, problem from message_deliveries`).toEqual([{ status: 'failed', attempts: 3, problem: 'Try later.' }])
  })

  it('writes nothing while messages are off, and sends nothing without an email service', async () => {
    await invoice(await customer('Dana Cole'), '1', -3)
    await settingsActions.setMessagesOn(false)
    await daily()
    expect(await kinds()).toEqual([])
    await settingsActions.setMessagesOn(true)
    const call = (secret: string) => GET(new Request('http://x/api/cron/daily', { headers: { authorization: `Bearer ${secret}` } }))
    expect((await call('wrong')).status).toBe(404)
    expect(await kinds()).toEqual([])
    expect(await (await call('integration-cron-secret')).json()).toMatchObject({ queued: { invoiceReminders: 1 }, sending: { notSent: 1, sent: 0 } })
  })
})

describe('the morning email', () => {
  it('lists the calls and the late money, and stays quiet when there is nothing', async () => {
    await settingsActions.setMorningEmailOn(true)
    expect(await daily()).toMatchObject({ morningEmail: false })
    await sql`insert into leads (name, phone, source, received_on, follow_up_on) values ('Ann Lee', '(612) 555-0144', 'other', ${TODAY}, ${TODAY})`
    await invoice(await customer('Dana Cole'), '1', -20)
    expect(await daily()).toMatchObject({ morningEmail: true })
    const [row] = await sql`select * from message_deliveries where kind = 'morning_email'`
    expect(row).toMatchObject({ recipient_email: 'office@smithlawn.example', subject: '2 things to do today' })
    expect(row!.body).toContain('Ann Lee: (612) 555-0144')
    expect(row!.body).toContain('Dana Cole: $100.00, 20 days late')
  })
})

describe('the public quote form', () => {
  const request = { name: 'Ann Lee', phone: '', email: 'Ann@Example.com', request: 'Mow my lawn', source: 'social', company: '' }

  it('adds a lead to call today and answers them, with nobody signed in', async () => {
    setSessionProvider({ getSession: async () => null })
    expect((await submitQuoteRequest({}, form(request))).done).toBeDefined()
    expect(await sql`select name, source, stage, follow_up_on::text from leads`).toEqual([
      { name: 'Ann Lee', source: 'social', stage: 'new', follow_up_on: TODAY },
    ])
    const [reply] = await sql`select recipient_email, body from message_deliveries`
    expect(reply!.recipient_email).toBe('ann@example.com')
    expect(reply!.body).toContain('Hi Ann,')
  })

  it('ignores a script, refuses nonsense, and limits one visitor', async () => {
    expect((await submitQuoteRequest({}, form({ ...request, company: 'x' }))).done).toBeDefined()
    expect((await submitQuoteRequest({}, form({ ...request, email: '' }))).error?.fields).toHaveProperty('phone')
    expect(await sql`select 1 from leads`).toHaveLength(0)
    for (let i = 0; i < 5; i += 1) await submitQuoteRequest({}, form(request))
    expect((await submitQuoteRequest({}, form(request))).error).toBeDefined()
    expect(await sql`select 1 from leads`).toHaveLength(5)
  })
})

describe('the form’s daily limit', () => {
  it('starts over each day, even when people write in every day', async () => {
    await sql`insert into rate_limits (key, count, last_request)
              values (${`quote-form:${addDays(TODAY, -1)}`}, 60, ${Date.now() - 3_600_000})`
    const request = { name: 'Ann Lee', phone: '(612) 555-0144', email: '', request: 'Mow', source: 'other' }
    expect((await submitQuoteRequest({}, form(request))).done).toBeDefined()
    await sql`update rate_limits set count = 60 where key = ${`quote-form:${TODAY}`}`
    expect((await submitQuoteRequest({}, form(request))).error).toBeDefined()
  })
})

describe('who may use it', () => {
  it('refuses a crew login everywhere', async () => {
    const id = await invoice(await customer('Dana Cole'), '1', 5)
    signInAs('crew')
    const results = await Promise.all([
      createInvoice({}), markInvoicePaid({ id }), markInvoiceUnpaid({ id }), setRemindersPaused({ id }, true),
      settingsActions.saveBusiness({}), settingsActions.checkEmailDomain(), settingsActions.setMessagesOn(false),
      settingsActions.setMorningEmailOn(false), settingsActions.saveMessage({}), settingsActions.resetMessage('lead_reply'),
    ])
    expect(results.every((result) => !result.ok && result.error.code === 'FORBIDDEN')).toBe(true)
  })

  it('makes a new email domain prove itself again', async () => {
    await sql`update business_settings set email_domain_verified = true, email_domain_id = 'd1'`
    const save = (email: string) => settingsActions.saveBusiness({ name: 'Smith Lawn', phone: '', website: '', mailingAddress: '', email })
    await save('hello@smithlawn.example')
    expect(await sql`select email_domain_verified as ok from business_settings`).toEqual([{ ok: true }])
    await save('office@other.example')
    expect(await sql`select email_domain_verified as ok, email_domain_id as id from business_settings`).toEqual([{ ok: false, id: null }])
  })
})
