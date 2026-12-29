'use server'

import { after } from 'next/server'
import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { and, eq, isNotNull, isNull, sql } from 'drizzle-orm'

import { getConnection } from '@/accounting/quickbooks'
import { requirePermission } from '@/auth/guard'
import { db } from '@/db/client'
import { customers } from '@/db/schema/customers'
import { invoices } from '@/db/schema/invoices'
import { businessLocalDate } from '@/lib/datetime'
import { err, ok, type Result } from '@/lib/result'
import { contactName, invoiceValues } from '@/messaging/daily'
import { getSettings, queueMessage, senderFor, sendQueued } from '@/messaging/outbox'

import { type FormState, invalid, typedValues } from './form-state'
import { addDays, createInvoiceSchema, invoiceIdSchema, TERM_DAYS } from './invoices.schema'

// UNPAID INVOICES AND CHASING THEM (TURF-091). The reminders themselves are in src/messaging/daily.ts.

const NOT_FOUND = { code: 'INVOICE_NOT_FOUND', message: 'That invoice has changed. Reload the page.' } as const

/**
 * While QuickBooks is connected it decides what is paid. A payment marked only here would be undone by the
 * next check, so say so instead of letting it look saved.
 */
async function quickbooksDecides(id: string): Promise<Result<never> | null> {
  const [row] = await db.select({ quickbooksId: invoices.quickbooksId }).from(invoices).where(eq(invoices.id, id))
  if (!row?.quickbooksId || !(await getConnection(db))?.passwordHash) return null
  return err({ code: 'INVOICE_FROM_QUICKBOOKS', message: 'This invoice comes from QuickBooks. Record the payment there and it updates here by itself.' })
}

export async function createInvoice(input: unknown): Promise<Result<{ id: string }>> {
  const auth = await requirePermission('invoice:manage')
  if (!auth.ok) return auth
  const parsed = createInvoiceSchema.safeParse(input)
  if (!parsed.success) return invalid(parsed.error)
  const { customerId, number, amount, dueOn } = parsed.data

  const [customer] = await db
    .select({ terms: customers.terms })
    .from(customers)
    .where(and(eq(customers.id, customerId), isNull(customers.deletedAt)))
  if (customer === undefined) {
    return err({ code: 'CUSTOMER_NOT_FOUND', message: 'Check the highlighted fields and try again.', fields: { customerId: 'That customer could not be found.' } })
  }
  const sentOn = parsed.data.sentOn ?? businessLocalDate()
  const due = dueOn ?? addDays(sentOn, TERM_DAYS[customer.terms])
  if (due < sentOn) {
    return err({ code: 'VALIDATION_FAILED', message: 'Check the highlighted fields and try again.', fields: { dueOn: 'The due date can’t be before the invoice was sent.' } })
  }

  const taken = err<{ id: string }>({ code: 'INVOICE_NUMBER_TAKEN', message: 'Check the highlighted fields and try again.', fields: { number: 'You already added an invoice with this number.' } })
  // The unique index covers only the ones typed in here, so look for the same bill from QuickBooks.
  const [imported] = await db
    .select({ id: invoices.id })
    .from(invoices)
    .where(and(eq(invoices.customerId, customerId), eq(invoices.number, number), isNotNull(invoices.quickbooksId)))
  if (imported !== undefined) return taken

  const [row] = await db
    .insert(invoices)
    .values({ customerId, number, amountMicros: amount, sentOn, dueOn: due })
    .onConflictDoNothing({ target: invoices.number, where: isNull(invoices.quickbooksId) })
    .returning({ id: invoices.id })
  if (row === undefined) return taken
  revalidatePath('/invoices')
  return ok({ id: row.id })
}

/** Marks it paid, which stops the reminders, and thanks them. */
export async function markInvoicePaid(input: unknown): Promise<Result<null>> {
  const auth = await requirePermission('invoice:manage')
  if (!auth.ok) return auth
  const parsed = invoiceIdSchema.safeParse(input)
  if (!parsed.success) return invalid(parsed.error)
  const { id } = parsed.data
  const refusal = await quickbooksDecides(id)
  if (refusal !== null) return refusal

  const paid = await db.transaction(async (tx) => {
    const [row] = await tx
      .update(invoices)
      .set({ paidOn: businessLocalDate(), updatedAt: new Date() })
      .where(and(eq(invoices.id, id), isNull(invoices.paidOn)))
      .returning({ id: invoices.id })
    if (row === undefined) return false
    const [found] = await tx.execute<{ number: string; amount_micros: string; due_on: string; contact: string | null; email: string | null }>(sql`
      select i.number, i.amount_micros::text, i.due_on::text, ${contactName} as contact, c.billing_email as email
      from invoices i join customers c on c.id = i.customer_id where i.id = ${id}`)
    if (found?.email) {
      await queueMessage(tx, await getSettings(tx), {
        kind: 'invoice_thanks', about: id, to: found.email, invoiceId: id, values: invoiceValues(found),
      })
    }
    return true
  })
  if (!paid) return err(NOT_FOUND)

  after(async () => {
    await sendQueued(db, senderFor(await getSettings(db)))
  })
  revalidatePath('/invoices')
  return ok(null)
}

/** For the wrong row clicked. */
export async function markInvoiceUnpaid(input: unknown): Promise<Result<null>> {
  const auth = await requirePermission('invoice:manage')
  if (!auth.ok) return auth
  const parsed = invoiceIdSchema.safeParse(input)
  if (!parsed.success) return invalid(parsed.error)
  const refusal = await quickbooksDecides(parsed.data.id)
  if (refusal !== null) return refusal
  const [row] = await db
    .update(invoices)
    .set({ paidOn: null, updatedAt: new Date() })
    .where(and(eq(invoices.id, parsed.data.id), isNotNull(invoices.paidOn)))
    .returning({ id: invoices.id })
  if (row === undefined) return err(NOT_FOUND)
  revalidatePath('/invoices')
  return ok(null)
}

export async function setRemindersPaused(input: unknown, isPaused: boolean): Promise<Result<null>> {
  const auth = await requirePermission('invoice:manage')
  if (!auth.ok) return auth
  const parsed = invoiceIdSchema.safeParse(input)
  if (!parsed.success) return invalid(parsed.error)
  const [row] = await db
    .update(invoices)
    .set({ remindersPaused: isPaused === true, updatedAt: new Date() })
    .where(eq(invoices.id, parsed.data.id))
    .returning({ id: invoices.id })
  if (row === undefined) return err(NOT_FOUND)
  revalidatePath('/invoices')
  return ok(null)
}

export async function submitInvoiceForm(previous: FormState, formData: FormData): Promise<FormState> {
  const values = typedValues(formData)
  const result = await createInvoice(values)
  if (!result.ok) return { attempt: (previous.attempt ?? 0) + 1, error: result.error, values }
  redirect('/invoices')
}

/** One form per row; the button pressed says what to do. */
export async function submitInvoiceRow(previous: FormState, formData: FormData): Promise<FormState> {
  const input = { id: formData.get('id') }
  const task = formData.get('task')
  const result =
    task === 'paid' ? await markInvoicePaid(input)
    : task === 'unpaid' ? await markInvoiceUnpaid(input)
    : await setRemindersPaused(input, task === 'pause')
  return result.ok ? {} : { attempt: (previous.attempt ?? 0) + 1, error: result.error }
}
