import 'server-only'

import { asc, desc, eq, isNotNull, isNull } from 'drizzle-orm'

import { getConnection } from '@/accounting/quickbooks'
import { db } from '@/db/client'
import { customers } from '@/db/schema/customers'
import { invoices } from '@/db/schema/invoices'
import { can, type Role } from '@/lib/auth'
import { formatDate, parseCalendarDate } from '@/lib/datetime'
import { formatMicros } from '@/lib/money'

import { getLastReminders } from './messages'

export type InvoiceLine = {
  id: string
  customer: { id: string; name: string; phone: string | null; hasEmail: boolean }
  number: string
  amountLabel: string
  dueLabel: string
  isLate: boolean
  isPaid: boolean
  remindersPaused: boolean
  /** QuickBooks decides whether it is paid, so there is nothing to mark here. */
  isFromQuickbooks: boolean
  reminderLabel: string | null
}

export type InvoiceList = { late: InvoiceLine[]; waiting: InvoiceLine[]; paid: InvoiceLine[]; owedLabel: string; lateLabel: string }

const DAY_MS = 86_400_000

function dueLabel(dueOn: string, today: string): string {
  const days = Math.round((parseCalendarDate(today).getTime() - parseCalendarDate(dueOn).getTime()) / DAY_MS)
  if (days === 0) return 'Due today'
  if (days > 0) return days === 1 ? '1 day late' : `${days} days late`
  return `Due ${formatDate(parseCalendarDate(dueOn))}`
}

export async function getInvoiceList(viewer: { role: Role }, today: string): Promise<InvoiceList | null> {
  if (!can(viewer.role, 'invoice:manage')) return null
  const base = () =>
    db
      .select({ invoice: invoices, name: customers.name, phone: customers.billingPhone, email: customers.billingEmail })
      .from(invoices)
      .innerJoin(customers, eq(customers.id, invoices.customerId))
  // Every unpaid one, because a debt hidden by a page size is a debt nobody collects.
  const unpaid = await base().where(isNull(invoices.paidOn)).orderBy(asc(invoices.dueOn), asc(invoices.number))
  const paid = await base().where(isNotNull(invoices.paidOn)).orderBy(desc(invoices.paidOn)).limit(20)
  const isConnected = Boolean((await getConnection(db))?.passwordHash)
  const reminders = await getLastReminders(unpaid.map((row) => row.invoice.id))

  const line = ({ invoice, name, phone, email }: (typeof unpaid)[number]): InvoiceLine => ({
    id: invoice.id,
    customer: { id: invoice.customerId, name, phone, hasEmail: email !== null },
    number: invoice.number,
    amountLabel: formatMicros(invoice.amountMicros),
    dueLabel: invoice.paidOn ? `Paid ${formatDate(parseCalendarDate(invoice.paidOn))}` : dueLabel(invoice.dueOn, today),
    isLate: invoice.paidOn === null && invoice.dueOn < today,
    isPaid: invoice.paidOn !== null,
    remindersPaused: invoice.remindersPaused,
    isFromQuickbooks: isConnected && invoice.quickbooksId !== null,
    reminderLabel: reminders.get(invoice.id) ?? null,
  })
  const total = (rows: typeof unpaid) => formatMicros(rows.reduce((all, row) => all + row.invoice.amountMicros, 0n))
  const lateRows = unpaid.filter((row) => row.invoice.dueOn < today)
  return {
    late: lateRows.map(line),
    waiting: unpaid.filter((row) => row.invoice.dueOn >= today).map(line),
    paid: paid.map(line),
    owedLabel: total(unpaid),
    lateLabel: total(lateRows),
  }
}

export async function getInvoiceCustomers(viewer: { role: Role }): Promise<{ id: string; name: string }[]> {
  if (!can(viewer.role, 'invoice:manage')) return []
  return db
    .select({ id: customers.id, name: customers.name })
    .from(customers)
    .where(isNull(customers.deletedAt))
    .orderBy(asc(customers.name))
}
