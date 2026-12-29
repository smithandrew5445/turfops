import { dollarsToMicros } from '@/lib/money'
import { err, ok, type Result } from '@/lib/result'

import type { AccountingCustomer, BooksSnapshot, OwedInvoice, SettledInvoice } from './types'
import { child, escapeXml, parseXml, textOf, type XmlNode } from './xml'

// QUICKBOOKS DESKTOP, AND THE ONLY FILE THAT SPEAKS ITS LANGUAGE (TURF-092).
//
// Desktop has no web API. Intuit's free Web Connector sits on the PC beside it, calls us over HTTPS, asks
// "what do you want to know?", and posts back the answer, in a loop until we say we are done. So this is
// a conversation we answer, never a request we make. It only ever ASKS: nothing here can change his books.

// ---------------------------------------------------------------- the Web Connector's side (SOAP)

const SERVICE = 'http://developer.intuit.com/'

export type ConnectorCall = { method: string; argument: (name: string) => string }

export function readCall(body: string): ConnectorCall | null {
  const envelope = parseXml(body)
  const call = envelope?.name === 'Envelope' ? child(envelope, 'Body')?.children[0] : undefined
  if (call === undefined) return null
  return { method: call.name, argument: (name) => child(call, name)?.text ?? '' }
}

export function writeAnswer(method: string, answer: string | number | readonly string[]): string {
  const result = Array.isArray(answer)
    ? answer.map((item: string) => `<string>${escapeXml(item)}</string>`).join('')
    : escapeXml(String(answer))
  return (
    '<?xml version="1.0" encoding="utf-8"?>' +
    '<soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/"><soap:Body>' +
    `<${method}Response xmlns="${SERVICE}"><${method}Result>${result}</${method}Result></${method}Response>` +
    '</soap:Body></soap:Envelope>'
  )
}

/** Identifies this app to QuickBooks. One per app, and never changed: it is how it knows us again. */
const OWNER_ID = '6f0c1d0e-3b52-4a53-9d0b-5c7a2f4e8b16'
export const CONNECTOR_USER = 'quickbooks'
const EVERY_MINUTES = 30

/** The small file he opens on the PC to introduce us to the Web Connector. Holds no password. */
export function connectionFile(details: { appName: string; url: string; fileId: string }): string {
  const url = escapeXml(details.url)
  return [
    '<?xml version="1.0"?>',
    '<QBWCXML>',
    `  <AppName>${escapeXml(details.appName)}</AppName>`,
    '  <AppID></AppID>',
    `  <AppURL>${url}</AppURL>`,
    '  <AppDescription>Reads unpaid invoices so customers can be reminded.</AppDescription>',
    `  <AppSupport>${url}</AppSupport>`,
    `  <UserName>${CONNECTOR_USER}</UserName>`,
    `  <OwnerID>{${OWNER_ID}}</OwnerID>`,
    `  <FileID>{${details.fileId}}</FileID>`,
    '  <QBType>QBFS</QBType>',
    `  <Scheduler><RunEveryNMinutes>${EVERY_MINUTES}</RunEveryNMinutes></Scheduler>`,
    '  <IsReadOnly>false</IsReadOnly>',
    '</QBWCXML>',
    '',
  ].join('\r\n')
}

// ---------------------------------------------------------------- QuickBooks' side (qbXML)

/**
 * Where one check has got to. The Web Connector makes a fresh request each turn, so this is stored between
 * them. Nothing is applied until `done`, which is what makes an interrupted check harmless.
 */
export type CheckState = BooksSnapshot & {
  step: 'invoices' | 'customers' | 'settled' | 'done'
  iteratorId: string | null
  customerQueue: string[]
  settledQueue: string[]
  /** After an answer that left something out, ask one at a time, so we know exactly what is missing. */
  isOneByOne: boolean
}

export const newCheck = (): CheckState => ({
  step: 'invoices', iteratorId: null, owed: [], customers: [], settled: [], customerQueue: [], settledQueue: [], isOneByOne: false,
})

const PAGE = 100
const CUSTOMER_BATCH = 50
const SETTLED_BATCH = 20
const MOST_INVOICES = 10_000

const request = (body: string) =>
  '<?xml version="1.0" encoding="utf-8"?><?qbxml version="7.0"?>' +
  `<QBXML><QBXMLMsgsRq onError="stopOnError">${body}</QBXMLMsgsRq></QBXML>`

const elements = (name: string, values: readonly string[]) =>
  values.map((value) => `<${name}>${escapeXml(value)}</${name}>`).join('')

const batchOf = (state: CheckState): string[] =>
  state.step === 'customers'
    ? state.customerQueue.slice(0, state.isOneByOne ? 1 : CUSTOMER_BATCH)
    : state.settledQueue.slice(0, state.isOneByOne ? 1 : SETTLED_BATCH)

/** The next question, or null when there is nothing left to ask. Element order is fixed by QuickBooks. */
export function nextQuestion(state: CheckState): string | null {
  switch (state.step) {
    case 'invoices': {
      const iterator = state.iteratorId === null
        ? 'iterator="Start"'
        : `iterator="Continue" iteratorID="${escapeXml(state.iteratorId)}"`
      return request(
        `<InvoiceQueryRq requestID="1" ${iterator}><MaxReturned>${PAGE}</MaxReturned><PaidStatus>NotPaidOnly</PaidStatus>` +
          elements('IncludeRetElement', ['TxnID', 'CustomerRef', 'TxnDate', 'RefNumber', 'IsPending', 'DueDate', 'BalanceRemaining']) +
          '</InvoiceQueryRq>',
      )
    }
    case 'customers':
      return request(
        `<CustomerQueryRq requestID="1">${elements('ListID', batchOf(state))}` +
          elements('IncludeRetElement', ['ListID', 'Name', 'ParentRef', 'CompanyName', 'FirstName', 'LastName', 'Phone', 'Email']) +
          '</CustomerQueryRq>',
      )
    case 'settled':
      // Payments are only listed as linked transactions, and they are what tells "paid" from "voided".
      return request(
        `<InvoiceQueryRq requestID="1">${elements('TxnID', batchOf(state))}<IncludeLinkedTxns>true</IncludeLinkedTxns></InvoiceQueryRq>`,
      )
    case 'done':
      return null
  }
}

/** Percent done, which the Web Connector shows. 100 means finished, so nothing else may say it. */
export const PROGRESS: Readonly<Record<CheckState['step'], number>> = { invoices: 20, customers: 60, settled: 85, done: 100 }

const UNREADABLE = { code: 'QUICKBOOKS_UNREADABLE', message: 'QuickBooks sent something we couldn’t read. It will try again by itself.' }

const DATE = /^\d{4}-\d{2}-\d{2}$/
const cents = (value: string | null) => (value === null ? null : dollarsToMicros(value))

/** Takes in one answer. `knownUnpaid` is every QuickBooks invoice we currently show as unpaid. */
export function readAnswer(state: CheckState, answer: string, knownUnpaid: readonly string[]): Result<CheckState> {
  if (state.step === 'done') return ok(state)
  const isCustomers = state.step === 'customers'
  const response = child(child(parseXml(answer) ?? undefined, 'QBXMLMsgsRs'), isCustomers ? 'CustomerQueryRs' : 'InvoiceQueryRs')
  if (response === undefined) return err(UNREADABLE)

  // 0 is fine, 1 is "nothing matched", and 500 is "some of the ones you named don't exist".
  const status = response.attributes.statusCode ?? ''
  if (status !== '0' && status !== '1' && !(status === '500' && state.step !== 'invoices')) {
    const reason = (response.attributes.statusMessage ?? '').trim().slice(0, 300)
    return err({ code: 'QUICKBOOKS_REFUSED', message: `QuickBooks said: ${reason || `error ${status}`}` })
  }

  if (state.step === 'invoices') return readInvoicePage(state, response, knownUnpaid)
  return isCustomers ? readCustomers(state, response) : readSettled(state, response)
}

function readInvoicePage(state: CheckState, response: XmlNode, knownUnpaid: readonly string[]): Result<CheckState> {
  const rows = response.children.filter((node) => node.name === 'InvoiceRet')
  const owed = [...state.owed]
  for (const row of rows) {
    const id = textOf(row, 'TxnID')
    const customer = child(row, 'CustomerRef')
    const customerId = textOf(customer, 'ListID')
    const sentOn = textOf(row, 'TxnDate')
    const dueOn = textOf(row, 'DueDate')
    const balance = textOf(row, 'BalanceRemaining')
    const amount = cents(balance)
    if (!id || !customerId || !sentOn || !DATE.test(sentOn) || (dueOn && !DATE.test(dueOn)) || !balance || amount === null) {
      return err(UNREADABLE)
    }
    // Pending means he has not finalised it, so nobody owes it yet.
    if (textOf(row, 'IsPending') === 'true' || amount <= 0n) continue
    owed.push({ id, customerId, customerName: textOf(customer, 'FullName') ?? 'Unnamed customer', number: textOf(row, 'RefNumber'), sentOn, dueOn, balance })
  }

  const remaining = Number(response.attributes.iteratorRemainingCount ?? 0)
  if (remaining > 0) {
    const iteratorId = response.attributes.iteratorID ?? state.iteratorId
    // An empty page that promises more would go round forever.
    if (!iteratorId || rows.length === 0) return err(UNREADABLE)
    if (owed.length > MOST_INVOICES) {
      return err({ code: 'QUICKBOOKS_TOO_MANY', message: `QuickBooks has more than ${MOST_INVOICES} unpaid invoices, which is more than we can read.` })
    }
    return ok({ ...state, owed, iteratorId })
  }

  const owedIds = new Set(owed.map((invoice) => invoice.id))
  return ok(skipEmptySteps({
    ...state,
    owed,
    iteratorId: null,
    step: 'customers',
    customerQueue: [...new Set(owed.map((invoice) => invoice.customerId))],
    settledQueue: knownUnpaid.filter((id) => !owedIds.has(id)),
  }))
}

/** What is left to ask after an answer. Something is only called missing when it was asked for alone. */
function afterBatch(state: CheckState, queue: readonly string[], found: ReadonlySet<string>) {
  const batch = batchOf(state)
  const missing = batch.filter((id) => !found.has(id))
  const rest = queue.slice(batch.length)
  if (missing.length === 0) return { queue: rest, isOneByOne: state.isOneByOne, gone: null }
  if (batch.length === 1) return { queue: rest, isOneByOne: state.isOneByOne, gone: missing[0] ?? null }
  return { queue: [...missing, ...rest], isOneByOne: true, gone: null }
}

function readCustomers(state: CheckState, response: XmlNode): Result<CheckState> {
  const found: AccountingCustomer[] = []
  for (const row of response.children) {
    const id = textOf(row, 'ListID')
    const name = textOf(row, 'Name')
    if (row.name !== 'CustomerRet') continue
    if (!id || !name) return err(UNREADABLE)
    found.push({
      id,
      parentId: textOf(child(row, 'ParentRef'), 'ListID'),
      name,
      companyName: textOf(row, 'CompanyName'),
      contactName: [textOf(row, 'FirstName'), textOf(row, 'LastName')].filter(Boolean).join(' ') || null,
      email: textOf(row, 'Email'),
      phone: textOf(row, 'Phone'),
    })
  }
  const customers = [...state.customers, ...found]
  // One we could not find is left out; its invoice still carries a name.
  const { queue, isOneByOne } = afterBatch(state, state.customerQueue, new Set(found.map((customer) => customer.id)))
  // An invoice for a job names the job. The person who pays is the customer above it.
  const seen = new Set([...customers.map((customer) => customer.id), ...queue])
  const parents = found.flatMap(({ parentId }) => (parentId !== null && !seen.has(parentId) ? [parentId] : []))
  return ok(skipEmptySteps({ ...state, customers, isOneByOne, customerQueue: [...queue, ...new Set(parents)] }))
}

function readSettled(state: CheckState, response: XmlNode): Result<CheckState> {
  const rows = response.children.filter((node) => node.name === 'InvoiceRet')
  const settled: SettledInvoice[] = [...state.settled]
  const found = new Set<string>()
  for (const row of rows) {
    const id = textOf(row, 'TxnID')
    const balance = cents(textOf(row, 'BalanceRemaining'))
    if (!id || balance === null) return err(UNREADABLE)
    found.add(id)
    if (textOf(row, 'IsPending') === 'true') {
      settled.push({ id, outcome: 'gone' })
      continue
    }
    // Reopened while we were asking. Leave it alone: the next check will see it as unpaid.
    if (balance > 0n) continue
    const payments = row.children
      .filter((node) => node.name === 'LinkedTxn' && textOf(node, 'TxnType') === 'ReceivePayment')
      .flatMap((node) => textOf(node, 'TxnDate') ?? [])
      .filter((date) => DATE.test(date))
      .sort()
    const applied = cents(textOf(row, 'AppliedAmount')) ?? 0n
    if (payments.length > 0) settled.push({ id, outcome: 'paid', paidOn: payments.at(-1) ?? null, isPayment: true })
    // Cleared by a credit: no longer owed, but nobody paid, so nobody is thanked.
    else if (applied !== 0n) settled.push({ id, outcome: 'paid', paidOn: null, isPayment: false })
    else settled.push({ id, outcome: 'gone' })
  }
  const { queue, isOneByOne, gone } = afterBatch(state, state.settledQueue, found)
  if (gone !== null) settled.push({ id: gone, outcome: 'gone' })
  return ok(skipEmptySteps({ ...state, settled, isOneByOne, settledQueue: queue }))
}

function skipEmptySteps(state: CheckState): CheckState {
  if (state.step === 'customers' && state.customerQueue.length === 0) return skipEmptySteps({ ...state, step: 'settled', isOneByOne: false })
  if (state.step === 'settled' && state.settledQueue.length === 0) return { ...state, step: 'done', isOneByOne: false }
  return state
}
