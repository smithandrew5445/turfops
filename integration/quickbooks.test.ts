import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

import type { Session } from '@/lib/auth'

import { createScratchDatabase, dropScratchDatabase, type Db, type Sql } from './harness'

// A STAND-IN FOR THE WEB CONNECTOR AND QUICKBOOKS (TURF-092), talking to the real endpoint over real XML and
// real Postgres. It follows Intuit's guide, but it is ours: it cannot prove the real program agrees.

let sql: Sql
let db: Db
const waiting: (() => unknown)[] = []

vi.mock('@/db/client', () => ({ get db() { return db } }))
vi.mock('next/cache', () => ({ revalidatePath: () => {} }))
vi.mock('next/server', () => ({ after: (task: () => unknown) => { waiting.push(task) } }))
vi.stubEnv('AUTH_SECRET', 'integration-secret-that-is-long-enough')
vi.stubEnv('AUTH_URL', 'http://localhost:3000')
vi.stubEnv('RESEND_API_KEY', '')

const { setSessionProvider, resetSessionProvider } = await import('@/auth/session-provider')
const { POST, GET } = await import('@/app/api/quickbooks/route')
const file = await import('@/app/(office)/settings/quickbooks/connection-file/route')
const { connectQuickbooks, disconnectQuickbooks } = await import('@/actions/quickbooks')
const { createInvoice, markInvoicePaid } = await import('@/actions/invoices')
const { queueDailyMessages } = await import('@/messaging/daily')
const { parseXml, child, escapeXml, textOf } = await import('@/adapters/accounting/xml')
const { addDays } = await import('@/actions/invoices.schema')
const { businessLocalDate } = await import('@/lib/datetime')

const TODAY = businessLocalDate()
const USER_ID = '77777777-7777-4777-8777-777777777777'

function signInAs(role: 'office' | 'crew'): void {
  const session: Session = {
    userId: USER_ID, email: 'someone@example.com', name: 'Someone', role,
    assignedCrew: role === 'crew' ? 'Crew A' : null, expiresAt: new Date(Date.now() + 86_400_000),
  }
  setSessionProvider({ getSession: async () => session })
}

type BookInvoice = {
  id: string; customer: string; number?: string; due?: string; balance: string; total?: string; paidOn?: string; pending?: boolean
}
type BookCustomer = { id: string; name: string; parent?: string; company?: string; first?: string; last?: string; email?: string }

let books: { file: string; invoices: BookInvoice[]; customers: BookCustomer[] }
let password = ''

async function call(method: string, args: Record<string, string>): Promise<string[]> {
  const body = `<?xml version="1.0" encoding="utf-8"?><soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/"><soap:Body><${method} xmlns="http://developer.intuit.com/">${
    Object.entries(args).map(([name, value]) => `<${name}>${escapeXml(value)}</${name}>`).join('')}</${method}></soap:Body></soap:Envelope>`
  const response = await POST(new Request('http://localhost:3000/api/quickbooks', { method: 'POST', body }))
  expect(response.status).toBe(200)
  const result = child(child(child(parseXml(await response.text()) ?? undefined, 'Body'), `${method}Response`), `${method}Result`)
  if (result === undefined) throw new Error(`${method}: no result`)
  return result.children.length > 0 ? result.children.map((node) => node.text) : [result.text]
}

const tag = (name: string, value?: string) => (value === undefined ? '' : `<${name}>${escapeXml(value)}</${name}>`)

/** What QuickBooks would say, one invoice to a page so that paging is always exercised. */
function quickbooksAnswer(question: string): string {
  const query = child(parseXml(question) ?? undefined, 'QBXMLMsgsRq')?.children[0]
  if (query === undefined) throw new Error(`Not a question: ${question}`)
  const wrap = (kind: string, rows: string, attributes: string) =>
    `<?xml version="1.0" ?><QBXML><QBXMLMsgsRs><${kind}QueryRs ${attributes}>${rows}</${kind}QueryRs></QBXMLMsgsRs></QBXML>`
  const named = (name: string) => query.children.filter((node) => node.name === name).map((node) => node.text)
  const invoiceXml = (row: BookInvoice, linked: boolean) =>
    `<InvoiceRet>${tag('TxnID', row.id)}<CustomerRef>${tag('ListID', row.customer)}${tag('FullName', 'From the invoice')}</CustomerRef>` +
    tag('TxnDate', addDays(TODAY, -30)) + tag('RefNumber', row.number) + tag('IsPending', String(row.pending ?? false)) + tag('DueDate', row.due) +
    tag('AppliedAmount', row.paidOn ? '-1.00' : '0.00') + tag('BalanceRemaining', row.balance) +
    (linked && row.paidOn ? `<LinkedTxn>${tag('TxnID', 'P')}${tag('TxnType', 'ReceivePayment')}${tag('TxnDate', row.paidOn)}</LinkedTxn>` : '') + '</InvoiceRet>'

  if (query.name === 'CustomerQueryRq') {
    const found = books.customers.filter((row) => named('ListID').includes(row.id))
    return wrap('Customer', found.map((row) =>
      `<CustomerRet>${tag('ListID', row.id)}${tag('Name', row.name)}${row.parent ? `<ParentRef>${tag('ListID', row.parent)}</ParentRef>` : ''}` +
      tag('CompanyName', row.company) + tag('FirstName', row.first) + tag('LastName', row.last) + tag('Email', row.email) + '</CustomerRet>').join(''),
    `statusCode="${found.length === named('ListID').length ? 0 : 500}"`)
  }
  if (named('TxnID').length > 0) {
    const found = books.invoices.filter((row) => named('TxnID').includes(row.id))
    return wrap('Invoice', found.map((row) => invoiceXml(row, true)).join(''), `statusCode="${found.length === named('TxnID').length ? 0 : 500}"`)
  }
  const unpaid = books.invoices.filter((row) => Number(row.balance) > 0)
  if (unpaid.length === 0) return wrap('Invoice', '', 'statusCode="1"')
  const at = query.attributes.iterator === 'Start' ? 0 : Number(query.attributes.iteratorID)
  return wrap('Invoice', invoiceXml(unpaid[at]!, false), `statusCode="0" iteratorRemainingCount="${unpaid.length - at - 1}" iteratorID="${at + 1}"`)
}

const signIn = (secret = password) => call('authenticate', { strUserName: 'quickbooks', strPassword: secret })

/** One Update Selected, start to finish. Returns the last error, or null when it finished. */
async function runConnector(stopAfter = Infinity): Promise<string | null> {
  const [ticket = ''] = await signIn()
  expect(ticket).not.toBe('')
  for (let turn = 0; turn < Math.min(stopAfter, 50); turn += 1) {
    const [question = ''] = await call('sendRequestXML', { ticket, strHCPResponse: '', strCompanyFileName: books.file, qbXMLCountry: 'US', qbXMLMajorVers: '13', qbXMLMinorVers: '0' })
    if (question === '') return (await call('getLastError', { ticket }))[0] ?? ''
    const [progress] = await call('receiveResponseXML', { ticket, response: quickbooksAnswer(question), hresult: '', message: '' })
    if (Number(progress) < 0) return (await call('getLastError', { ticket }))[0] ?? ''
    if (progress === '100') {
      await call('closeConnection', { ticket })
      return null
    }
  }
  return 'stopped'
}

const list = () => sql`
  select i.number, i.amount_micros::text as amount, i.due_on::text as due, i.paid_on::text as paid, i.reminders_paused as paused, c.name, c.billing_email as email
  from invoices i join customers c on c.id = i.customer_id order by i.number`
const status = async () => (await sql`select * from quickbooks_connection`)[0]!
const deliveries = async () => (await sql`select kind, status from message_deliveries order by kind`).map((row) => `${row.kind} ${row.status}`)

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
  for (const table of ['message_deliveries', 'invoices', 'customers', 'rate_limits', 'business_settings', 'quickbooks_connection']) {
    await sql.unsafe(`delete from ${table}`)
  }
  await sql`insert into business_settings (id, name, messages_on, morning_email_on, email) values (1, 'Smith Lawn', true, false, 'o@example.com')`
  waiting.length = 0
  vi.stubEnv('NEXT_PUBLIC_DEMO_MODE', 'false')
  signInAs('office')
  const made = await connectQuickbooks()
  if (!made.ok) throw new Error(made.error.message)
  password = made.data.password
  books = {
    file: 'C:\\Books\\Smith.qbw',
    customers: [
      { id: 'V', name: 'Tran, Vic', first: 'Vic', last: 'Tran', email: 'vic@example.com' },
      { id: 'R', name: 'Ridgeline HOA', company: 'Ridgeline HOA', email: 'board@example.com' },
      { id: 'R1', name: 'Pool house', parent: 'R' },
    ],
    invoices: [
      { id: 'A', customer: 'V', number: '1042', balance: '240.10', due: addDays(TODAY, -3) },
      { id: 'B', customer: 'R1', number: '1043', balance: '1200.00', due: addDays(TODAY, 40) },
      { id: 'C', customer: 'R', balance: '55.00' },
      { id: 'D', customer: 'R', number: '1044', balance: '10.00', pending: true },
    ],
  }
})

describe('a whole check', () => {
  it('brings in unpaid invoices with the customers who pay them', async () => {
    expect(await runConnector()).toBeNull()
    const rows = await list()
    expect(rows.map(({ number, amount, name, email }) => ({ number, amount, name, email }))).toEqual([
      { number: '1042', amount: '240100000', name: 'Tran, Vic', email: 'vic@example.com' },
      { number: '1043', amount: '1200000000', name: 'Ridgeline HOA', email: 'board@example.com' },
      { number: expect.stringMatching(/^dated /), amount: '55000000', name: 'Ridgeline HOA', email: 'board@example.com' },
    ])
    expect(rows[2]!.due).toBe(addDays(TODAY, -30))
    expect((await sql`select billing_contact_name as contact, type from customers order by name`).map((row) => ({ ...row }))).toEqual([
      { contact: null, type: 'commercial' }, { contact: 'Vic Tran', type: 'residential' },
    ])
    expect(await status()).toMatchObject({ company_file: books.file, last_problem: null, session_state: null })
  })

  it('changes nothing the second time', async () => {
    await runConnector()
    const before = await sql`select * from invoices order by id`
    const people = await sql`select * from customers order by id`
    expect(await runConnector()).toBeNull()
    expect(await sql`select * from invoices order by id`).toEqual(before)
    expect(await sql`select * from customers order by id`).toEqual(people)
  })

  it('follows a part payment, then a full one, and thanks them once', async () => {
    await runConnector()
    books.invoices[0]!.balance = '40.10'
    await runConnector()
    expect((await list())[0]).toMatchObject({ amount: '40100000', paid: null })

    Object.assign(books.invoices[0]!, { balance: '0.00', paidOn: addDays(TODAY, -1) })
    expect(await runConnector()).toBeNull()
    await runConnector()
    expect((await list())[0]).toMatchObject({ number: '1042', paid: addDays(TODAY, -1) })
    expect(await deliveries()).toEqual(['invoice_thanks queued'])
  })

  it('removes a voided or deleted invoice, thanks nobody, and stops what was waiting', async () => {
    await runConnector()
    await db.transaction((tx) => queueDailyMessages(tx, TODAY))
    expect(await deliveries()).toEqual(['invoice_late_1 queued'])
    books.invoices = books.invoices.filter((row) => row.id !== 'A')
    books.invoices.find((row) => row.id === 'B')!.balance = '0.00'
    expect(await runConnector()).toBeNull()
    expect(await list()).toHaveLength(1)
    expect(await deliveries()).toEqual(['invoice_late_1 canceled'])
  })
})

describe('what he already had here', () => {
  it('links the same customer and invoice instead of adding them twice, keeping what he typed', async () => {
    const [mine] = await sql<{ id: string }[]>`insert into customers (name, billing_email) values ('Vic Tran', 'better@example.com') returning id`
    await createInvoice({ customerId: mine!.id, number: '1042', amount: '999' })
    await runConnector()
    expect(await sql`select 1 from customers where name ilike '%tran%'`).toHaveLength(1)
    expect((await list())[0]).toMatchObject({ number: '1042', amount: '240100000', email: 'better@example.com' })

    // A change made in QuickBooks afterwards is news, and wins.
    books.customers[0]!.email = 'moved@example.com'
    await runConnector()
    expect((await list())[0]!.email).toBe('moved@example.com')
  })

  it('adds a new customer when two here could be the one', async () => {
    await sql`insert into customers (name) values ('Vic Tran'), ('vic tran')`
    await runConnector()
    expect(await sql`select 1 from customers where name ilike '%tran%'`).toHaveLength(3)
  })

  it('shows an invoice the books say is unpaid after all, without emailing about it', async () => {
    const [mine] = await sql<{ id: string }[]>`insert into customers (name) values ('Vic Tran') returning id`
    const made = await createInvoice({ customerId: mine!.id, number: '1042', amount: '240.10' })
    await sql`update invoices set paid_on = ${TODAY} where id = ${made.ok ? made.data.id : ''}`
    await runConnector()
    expect((await list())[0]).toMatchObject({ paid: null, paused: true })
  })

  it('keeps reminders stopped, and leaves marking paid to QuickBooks until disconnected', async () => {
    await runConnector()
    const [row] = await sql<{ id: string }[]>`update invoices set reminders_paused = true where number = '1042' returning id`
    books.invoices[0]!.balance = '100.00'
    await runConnector()
    expect((await list())[0]).toMatchObject({ paused: true, amount: '100000000' })

    expect(await markInvoicePaid({ id: row!.id })).toMatchObject({ ok: false, error: { code: 'INVOICE_FROM_QUICKBOOKS' } })
    expect(await createInvoice({ customerId: (await sql`select customer_id from invoices where id = ${row!.id}`)[0]!.customer_id, number: '1042', amount: '1' }))
      .toMatchObject({ ok: false, error: { code: 'INVOICE_NUMBER_TAKEN' } })
    await disconnectQuickbooks()
    expect((await markInvoicePaid({ id: row!.id })).ok).toBe(true)
  })
})

describe('when it goes wrong, nothing here changes', () => {
  it('a check that stops half way is as if it never happened', async () => {
    await runConnector()
    const before = await sql`select * from invoices order by id`
    books.invoices = [{ id: 'Z', customer: 'V', number: '9', balance: '9.00' }, { id: 'Y', customer: 'V', number: '8', balance: '8.00' }]
    expect(await runConnector(2)).toBe('stopped')
    expect(await sql`select * from invoices order by id`).toEqual(before)
    expect(await runConnector()).toBeNull()
    expect((await list()).map((row) => row.number)).toEqual(['8', '9'])
  })

  it('a different company file is refused, and said so', async () => {
    await runConnector()
    const before = await sql`select * from invoices order by id`
    books = { file: 'C:\\Books\\Other.qbw', customers: [], invoices: [] }
    expect(await runConnector()).toContain('different company file')
    expect(await sql`select * from invoices order by id`).toEqual(before)
    expect((await status()).last_problem).toContain('Other.qbw')
  })

  it('a check that cannot be saved is rolled back', async () => {
    books.invoices.push({ id: 'E', customer: 'V', number: '7', balance: '7.00', due: '2026-99-99' })
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(await runConnector()).toContain('couldn’t save')
    quiet.mockRestore()
    expect(await list()).toHaveLength(0)
  })

  it('QuickBooks being closed is recorded, and cleared by the next good check', async () => {
    const [ticket = ''] = await signIn()
    expect(await call('connectionError', { ticket, hresult: '0x80040408', message: 'Could not start QuickBooks.' })).toEqual(['done'])
    expect((await status()).last_problem).toContain('Could not start QuickBooks.')
    expect(await runConnector()).toBeNull()
    expect((await status()).last_problem).toBeNull()
  })
})

describe('reminders', () => {
  it('go out after a check, but not from a copy of the books that is out of date', async () => {
    await runConnector()
    await sql`update quickbooks_connection set last_checked_at = now() - interval '37 hours'`
    await db.transaction((tx) => queueDailyMessages(tx, TODAY))
    expect(await deliveries()).toEqual([])

    vi.useFakeTimers({ toFake: ['Date'], now: new Date(`${TODAY}T18:00:00Z`) })
    try {
      await sql`update quickbooks_connection set last_checked_at = now()`
      await waiting.at(-1)!()
    } finally {
      vi.useRealTimers()
    }
    expect(await deliveries()).toEqual(['invoice_late_1 not_sent'])
  })

  it('wait for morning when the check runs at night', async () => {
    await runConnector()
    vi.useFakeTimers({ toFake: ['Date'], now: new Date(`${TODAY}T06:30:00Z`) })
    try {
      await waiting.at(-1)!()
    } finally {
      vi.useRealTimers()
    }
    expect(await deliveries()).toEqual([])
  })

  it('the morning email says when QuickBooks has gone quiet', async () => {
    await sql`update business_settings set morning_email_on = true`
    await sql`update quickbooks_connection set connected_at = now() - interval '4 days'`
    await db.transaction((tx) => queueDailyMessages(tx, TODAY))
    expect((await sql`select subject, body from message_deliveries`)[0]).toMatchObject({
      subject: '1 thing to do today', body: expect.stringContaining('QUICKBOOKS HAS GONE QUIET'),
    })
  })
})

describe('who may talk to it', () => {
  it('refuses a wrong password, an old one, and any after disconnecting', async () => {
    expect(await signIn('guess')).toEqual(['', 'nvu'])
    expect(await signIn('')).toEqual(['', 'nvu'])
    const old = password
    await connectQuickbooks()
    expect(await signIn(old)).toEqual(['', 'nvu'])
    await disconnectQuickbooks()
    expect(await signIn(old)).toEqual(['', 'nvu'])
  })

  it('stops answering an address that keeps guessing', async () => {
    for (let guess = 0; guess < 30; guess += 1) await signIn('guess')
    expect(await signIn()).toEqual(['', 'nvu'])
  })

  it('ignores a made-up, replaced or expired ticket', async () => {
    const [first = ''] = await signIn()
    const [second = ''] = await signIn()
    const ask = (ticket: string) => call('sendRequestXML', { ticket, strCompanyFileName: '' })
    expect(await ask('made-up')).toEqual([''])
    expect(await ask(first)).toEqual([''])
    expect((await ask(second))[0]).toContain('InvoiceQueryRq')
    expect(await call('receiveResponseXML', { ticket: first, response: '<x/>' })).toEqual(['-1'])
    await call('connectionError', { ticket: 'made-up', message: 'rude words' })
    expect((await status()).last_problem).toBeNull()
    await sql`update quickbooks_connection set session_started_at = now() - interval '3 hours'`
    expect(await ask(second)).toEqual([''])
  })

  it('stores only a fingerprint of the password', async () => {
    expect(JSON.stringify(await status())).not.toContain(password)
  })

  it('lets only the office connect or fetch the file, and nobody on the demo', async () => {
    const download = await file.GET()
    const text = await download.text()
    expect(text).toContain('<AppURL>http://localhost:3000/api/quickbooks</AppURL>')
    expect(text).not.toContain(password)
    vi.stubEnv('NEXT_PUBLIC_DEMO_MODE', 'true')
    expect(await connectQuickbooks()).toMatchObject({ ok: false, error: { code: 'NOT_ON_DEMO' } })
    vi.stubEnv('NEXT_PUBLIC_DEMO_MODE', 'false')
    signInAs('crew')
    expect((await connectQuickbooks()).ok).toBe(false)
    expect((await disconnectQuickbooks()).ok).toBe(false)
    expect((await file.GET()).status).toBe(404)
  })

  it('answers a visit, and turns away anything that is not a call', async () => {
    expect(GET().status).toBe(200)
    const post = (body: string) => POST(new Request('http://localhost:3000/api/quickbooks', { method: 'POST', body }))
    expect((await post('hello')).status).toBe(400)
    expect((await post('x'.repeat(4_000_001))).status).toBe(400)
    expect((await post('<Envelope><Body><dropTables/></Body></Envelope>')).status).toBe(400)
  })
})
