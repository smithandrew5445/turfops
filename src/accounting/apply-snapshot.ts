import 'server-only'

import { and, eq, inArray, isNull, or, sql } from 'drizzle-orm'

import type { AccountingCustomer, BooksSnapshot } from '@/adapters/accounting/types'
import { addDays } from '@/actions/invoices.schema'
import { customers } from '@/db/schema/customers'
import { invoices } from '@/db/schema/invoices'
import { messageDeliveries } from '@/db/schema/messages'
import { businessLocalDate, formatDate, parseCalendarDate } from '@/lib/datetime'
import { dollarsToMicros } from '@/lib/money'
import { contactName, invoiceValues } from '@/messaging/daily'
import { getSettings, queueMessage, type Writer } from '@/messaging/outbox'

// MAKING OUR LIST MATCH THE BOOKS (TURF-092). Called once per finished check, in one transaction. The books
// decide what is owed; the owner's own choices here (stopped reminders, contact details) are kept.

/** Older payments, found after a long gap, are not worth a thank-you nobody expects. */
const THANK_WITHIN_DAYS = 7

/** The first usable address. QuickBooks allows several in one box, or a note that is not one at all. */
export function firstEmail(value: string | null): string | null {
  return value?.split(/[\s,;]+/).find((part) => /^[^@\s<>]+@[^@\s<>]+\.[^@\s<>]+$/.test(part))?.toLowerCase() ?? null
}

/** QuickBooks lists are often kept as "Tran, Vic" so they sort. Nobody wants an email that says "Hi Tran". */
export function personName(name: string): string | null {
  const [last, first, ...rest] = name.split(',').map((part) => part.trim())
  return last && first && rest.length === 0 ? `${first} ${last}` : null
}

type Payer = Omit<AccountingCustomer, 'parentId'>

/** Who pays for each QuickBooks id: the customer at the top, with a job's details filling any gaps. */
export function payersByAccount(snapshot: Pick<BooksSnapshot, 'owed' | 'customers'>): Map<string, Payer> {
  const known = new Map(snapshot.customers.map((customer) => [customer.id, customer]))
  const payers = new Map<string, Payer>()
  const byAccount = new Map<string, Payer>()
  for (const { customerId, customerName } of snapshot.owed) {
    if (byAccount.has(customerId)) continue
    const job = known.get(customerId)
    let top = job
    const climbed = new Set<string>()
    while (top?.parentId && known.has(top.parentId) && !climbed.has(top.id)) {
      climbed.add(top.id)
      top = known.get(top.parentId)
    }
    const base: Payer = top ?? { id: customerId, name: customerName, companyName: null, contactName: null, email: null, phone: null }
    const payer = payers.get(base.id) ?? { ...base }
    payer.email ??= job?.email ?? null
    payer.phone ??= job?.phone ?? null
    payer.contactName ??= job?.contactName ?? null
    payers.set(base.id, payer)
    byAccount.set(customerId, payer)
  }
  return byAccount
}

async function linkCustomers(writer: Writer, payers: readonly Payer[]): Promise<Map<string, string>> {
  const ours = await writer
    .select({
      id: customers.id, name: customers.name, email: customers.billingEmail, phone: customers.billingPhone,
      contact: customers.billingContactName, quickbooksId: customers.quickbooksId, quickbooksEmail: customers.quickbooksEmail,
      deletedAt: customers.deletedAt,
    })
    .from(customers)
  const linked = new Map(ours.flatMap((row) => (row.quickbooksId ? [[row.quickbooksId, row] as const] : [])))
  const free = ours.filter((row) => row.quickbooksId === null && row.deletedAt === null)
  const same = (a: string | null, b: string | null) => a !== null && b !== null && a.trim().toLowerCase() === b.trim().toLowerCase()
  const ids = new Map<string, string>()

  for (const payer of payers) {
    const email = firstEmail(payer.email)
    let row = linked.get(payer.id)
    if (row === undefined) {
      // Only when exactly one fits. A second account is a nuisance; a bill sent to the wrong person is worse.
      const byName = free.filter((item) => same(item.name, payer.name) || same(item.name, payer.companyName) || same(item.name, personName(payer.name)))
      const matches = byName.length > 0 ? byName : free.filter((item) => same(item.email, email))
      if (matches.length === 1 && matches[0]) {
        row = matches[0]
        free.splice(free.indexOf(row), 1)
      }
    }
    if (row === undefined) {
      const [created] = await writer
        .insert(customers)
        .values({
          name: payer.name,
          type: payer.companyName ? 'commercial' : 'residential',
          billingContactName: payer.contactName ?? (payer.companyName ? null : personName(payer.name)),
          billingEmail: email,
          billingPhone: payer.phone,
          invoiceDeliveryMethod: 'quickbooks',
          quickbooksId: payer.id,
          quickbooksEmail: email,
        })
        .returning({ id: customers.id })
      if (created === undefined) throw new Error('linkCustomers: insert returned no row.')
      ids.set(payer.id, created.id)
      continue
    }
    ids.set(payer.id, row.id)
    const isNewEmail = email !== null && row.quickbooksId !== null && email !== row.quickbooksEmail
    const next = {
      quickbooksId: payer.id,
      quickbooksEmail: email ?? row.quickbooksEmail,
      billingEmail: isNewEmail ? email : (row.email ?? email),
      billingPhone: row.phone ?? payer.phone,
      billingContactName: row.contact ?? payer.contactName,
    }
    const isSame =
      next.quickbooksId === row.quickbooksId && next.quickbooksEmail === row.quickbooksEmail && next.billingEmail === row.email &&
      next.billingPhone === row.phone && next.billingContactName === row.contact
    if (!isSame) await writer.update(customers).set({ ...next, updatedAt: new Date() }).where(eq(customers.id, row.id))
  }
  return ids
}

export type ApplyReport = { added: number; paid: number; removed: number }

export async function applySnapshot(writer: Writer, snapshot: BooksSnapshot): Promise<ApplyReport> {
  const report: ApplyReport = { added: 0, paid: 0, removed: 0 }
  const payers = payersByAccount(snapshot)
  const customerIds = await linkCustomers(writer, [...new Set(payers.values())])

  const wanted = snapshot.owed.map((invoice) => {
    const customerId = customerIds.get(payers.get(invoice.customerId)?.id ?? '')
    const amountMicros = dollarsToMicros(invoice.balance)
    if (customerId === undefined || amountMicros === null) throw new Error('applySnapshot: an invoice lost its customer or amount.')
    const { sentOn } = invoice
    return {
      quickbooksId: invoice.id,
      customerId,
      // Reads as "Invoice dated Dec 1, 2026", on our list and in an email.
      number: invoice.number ?? `dated ${formatDate(parseCalendarDate(sentOn))}`,
      amountMicros,
      sentOn,
      dueOn: invoice.dueOn !== null && invoice.dueOn > sentOn ? invoice.dueOn : sentOn,
    }
  })

  if (wanted.length > 0) {
    const existing = await writer
      .select()
      .from(invoices)
      .where(or(
        inArray(invoices.quickbooksId, wanted.map((row) => row.quickbooksId)),
        and(isNull(invoices.quickbooksId), inArray(invoices.number, wanted.map((row) => row.number))),
      ))
    const linked = new Map(existing.flatMap((row) => (row.quickbooksId ? [[row.quickbooksId, row] as const] : [])))
    // One he already typed in here by hand, before connecting.
    const typed = new Map<string, (typeof existing)[number]>(existing.flatMap((row) => (row.quickbooksId ? [] : [[`${row.customerId}:${row.number}`, row] as const])))

    const added: (typeof wanted)[number][] = []
    for (const next of wanted) {
      const key = `${next.customerId}:${next.number}`
      let row = linked.get(next.quickbooksId)
      if (row === undefined) {
        row = typed.get(key)
        typed.delete(key)
      }
      if (row === undefined) {
        added.push(next)
        continue
      }
      const isReopened = row.paidOn !== null
      const isSame =
        !isReopened && row.quickbooksId === next.quickbooksId && row.customerId === next.customerId && row.number === next.number &&
        row.amountMicros === next.amountMicros && row.sentOn === next.sentOn && row.dueOn === next.dueOn
      if (isSame) continue
      await writer
        .update(invoices)
        .set({
          ...next,
          paidOn: null,
          // Somebody told us this was paid and the books disagree. Show it, but do not email the customer.
          remindersPaused: row.remindersPaused || isReopened,
          updatedAt: new Date(),
        })
        .where(eq(invoices.id, row.id))
    }
    for (let start = 0; start < added.length; start += 500) {
      await writer.insert(invoices).values(added.slice(start, start + 500))
    }
    report.added = added.length
  }

  await settle(writer, snapshot, report)
  return report
}

async function settle(writer: Writer, snapshot: BooksSnapshot, report: ApplyReport): Promise<void> {
  const today = businessLocalDate()
  const settings = await getSettings(writer)
  for (const item of snapshot.settled) {
    const isIt = and(eq(invoices.quickbooksId, item.id), isNull(invoices.paidOn))
    if (item.outcome === 'gone') {
      const [row] = await writer.select({ id: invoices.id }).from(invoices).where(isIt)
      if (row === undefined) continue
      await writer
        .update(messageDeliveries)
        .set({ status: 'canceled', problem: 'The invoice was removed in QuickBooks.' })
        .where(and(eq(messageDeliveries.invoiceId, row.id), inArray(messageDeliveries.status, ['queued', 'failed'])))
      await writer.delete(invoices).where(eq(invoices.id, row.id))
      report.removed += 1
      continue
    }
    const paidOn = item.paidOn ?? today
    const [row] = await writer.update(invoices).set({ paidOn, updatedAt: new Date() }).where(isIt).returning({ id: invoices.id })
    if (row === undefined) continue
    report.paid += 1
    if (!item.isPayment || paidOn < addDays(today, -THANK_WITHIN_DAYS)) continue
    const [found] = await writer.execute<{ number: string; amount_micros: string; due_on: string; contact: string | null; email: string | null }>(sql`
      select i.number, i.amount_micros::text, i.due_on::text, ${contactName} as contact, c.billing_email as email
      from invoices i join customers c on c.id = i.customer_id where i.id = ${row.id}`)
    if (found?.email) {
      await queueMessage(writer, settings, {
        kind: 'invoice_thanks', about: row.id, to: found.email, invoiceId: row.id, values: invoiceValues(found),
      })
    }
  }
}
