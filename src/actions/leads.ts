'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { and, eq, inArray, isNull } from 'drizzle-orm'

import { requirePermission } from '@/auth/guard'
import { db } from '@/db/client'
import { customers } from '@/db/schema/customers'
import { leadEvents, leads } from '@/db/schema/leads'
import { properties } from '@/db/schema/properties'
import { quotes } from '@/db/schema/quotes'
import { businessLocalDate } from '@/lib/datetime'
import { nextFollowUp, OPEN_LEAD_STAGES } from '@/lib/leads'
import { err, ok, type Result } from '@/lib/result'

import { type FormState, invalid, typedValues } from './form-state'
import {
  createLeadSchema,
  loseLeadSchema,
  logLeadSchema,
  reopenLeadSchema,
  updateLeadSchema,
  winLeadSchema,
} from './leads.schema'

// WORKING A LEAD (TURF-089). Every stage change is one statement that names the stage it expects, so
// two people closing the same lead cannot both succeed, and winning one twice cannot make two customers.

type LeadResult = Result<{ leadId: string }>

const NOT_OPEN = {
  code: 'LEAD_NOT_OPEN',
  message: 'This lead is already closed, or it was removed. Reload the page to see where it stands.',
} as const

/** Closing the lead answers the quote too, when they told him in person. One answered online keeps its record. */
const answerOpenQuote = (tx: Pick<typeof db, 'update'>, leadId: string, status: 'accepted' | 'declined') =>
  tx.update(quotes).set({ status, answeredAt: new Date() }).where(and(eq(quotes.leadId, leadId), eq(quotes.status, 'open')))

const isOpen = (id: string) => and(eq(leads.id, id), inArray(leads.stage, [...OPEN_LEAD_STAGES]))

function refresh(id: string): void {
  revalidatePath('/leads')
  revalidatePath(`/leads/${id}`)
}

export async function createLead(input: unknown): Promise<LeadResult> {
  const auth = await requirePermission('lead:manage')
  if (!auth.ok) return auth
  const parsed = createLeadSchema.safeParse(input)
  if (!parsed.success) return invalid(parsed.error)

  const leadId = await db.transaction(async (tx) => {
    const [row] = await tx
      .insert(leads)
      .values({ ...parsed.data, followUpOn: parsed.data.followUpOn ?? businessLocalDate(), receivedOn: businessLocalDate() })
      .returning({ id: leads.id })
    if (row === undefined) throw new Error('createLead: insert returned no row.')
    await tx.insert(leadEvents).values({ leadId: row.id, toStage: 'new', userId: auth.data.session.userId })
    return row.id
  })

  refresh(leadId)
  return ok({ leadId })
}

/** Correct what we know about them. Allowed on a closed lead: a wrong phone number is still wrong. */
export async function updateLead(input: unknown): Promise<LeadResult> {
  const auth = await requirePermission('lead:manage')
  if (!auth.ok) return auth
  const parsed = updateLeadSchema.safeParse(input)
  if (!parsed.success) return invalid(parsed.error)

  const { id, ...columns } = parsed.data
  const [row] = await db
    .update(leads)
    .set({ ...columns, updatedAt: new Date() })
    .where(eq(leads.id, id))
    .returning({ id: leads.id })
  if (row === undefined) return err({ code: 'LEAD_NOT_FOUND', message: 'That lead could not be found.' })

  refresh(id)
  return ok({ leadId: id })
}

export async function logLead(input: unknown): Promise<LeadResult> {
  const auth = await requirePermission('lead:manage')
  if (!auth.ok) return auth
  const parsed = logLeadSchema.safeParse(input)
  if (!parsed.success) return invalid(parsed.error)
  const { id, note, stage, followUpOn } = parsed.data

  const saved = await db.transaction(async (tx) => {
    const [before] = await tx.select({ stage: leads.stage, followUpOn: leads.followUpOn }).from(leads).where(isOpen(id)).for('update')
    if (before === undefined) return false
    const nextOn = nextFollowUp({ stage, chosen: followUpOn, previous: before.followUpOn, today: businessLocalDate() })
    await tx.update(leads).set({ stage, followUpOn: nextOn, updatedAt: new Date() }).where(eq(leads.id, id))
    // Moving only the follow-up date is not history.
    if (note !== null || before.stage !== stage) {
      await tx.insert(leadEvents).values({
        leadId: id,
        note,
        toStage: before.stage === stage ? null : stage,
        userId: auth.data.session.userId,
      })
    }
    return true
  })
  if (!saved) return err(NOT_OPEN)

  refresh(id)
  return ok({ leadId: id })
}

export async function loseLead(input: unknown): Promise<LeadResult> {
  const auth = await requirePermission('lead:manage')
  if (!auth.ok) return auth
  const parsed = loseLeadSchema.safeParse(input)
  if (!parsed.success) return invalid(parsed.error)
  const { id, reason, note } = parsed.data

  const saved = await db.transaction(async (tx) => {
    const [row] = await tx
      .update(leads)
      .set({ stage: 'lost', lostReason: reason, followUpOn: null, updatedAt: new Date() })
      .where(isOpen(id))
      .returning({ id: leads.id })
    if (row === undefined) return false
    await answerOpenQuote(tx, id, 'declined')
    await tx.insert(leadEvents).values({ leadId: id, note, toStage: 'lost', userId: auth.data.session.userId })
    return true
  })
  if (!saved) return err(NOT_OPEN)

  refresh(id)
  return ok({ leadId: id })
}

/** They called back. Due today, because reopening a lead means someone is about to act on it. */
export async function reopenLead(input: unknown): Promise<LeadResult> {
  const auth = await requirePermission('lead:manage')
  if (!auth.ok) return auth
  const parsed = reopenLeadSchema.safeParse(input)
  if (!parsed.success) return invalid(parsed.error)
  const { id } = parsed.data

  const saved = await db.transaction(async (tx) => {
    const [row] = await tx
      .update(leads)
      .set({ stage: 'contacted', lostReason: null, followUpOn: businessLocalDate(), updatedAt: new Date() })
      // Only a lost one. A won lead has a customer behind it, and undoing that is not this button.
      .where(and(eq(leads.id, id), eq(leads.stage, 'lost')))
      .returning({ id: leads.id })
    if (row === undefined) return false
    await tx.insert(leadEvents).values({ leadId: id, toStage: 'contacted', userId: auth.data.session.userId })
    return true
  })
  if (!saved) return err({ code: 'LEAD_NOT_LOST', message: 'Only a lost lead can be reopened.' })

  refresh(id)
  return ok({ leadId: id })
}

/** Close the lead as won: a customer (new or existing) and a property, or nothing at all. */
export async function winLead(input: unknown): Promise<Result<{ leadId: string; propertyId: string }>> {
  const auth = await requirePermission('lead:manage')
  if (!auth.ok) return auth
  // It writes both records, so it needs both permissions, not only the lead's.
  for (const permission of ['customer:write', 'property:write'] as const) {
    const allowed = await requirePermission(permission)
    if (!allowed.ok) return allowed
  }
  const parsed = winLeadSchema.safeParse(input)
  if (!parsed.success) return invalid(parsed.error)
  const { id, customerId: existingId, name, propertyType, ...address } = parsed.data

  const outcome = await db.transaction(async (tx) => {
    if (existingId !== null) {
      const [existing] = await tx
        .select({ id: customers.id })
        .from(customers)
        .where(and(eq(customers.id, existingId), isNull(customers.deletedAt)))
      if (existing === undefined) return 'no-customer' as const
    }

    // Closing the lead comes first: it is what a second click loses to, before anything is created.
    const [lead] = await tx
      .update(leads)
      .set({ stage: 'won', followUpOn: null, updatedAt: new Date() })
      .where(isOpen(id))
      .returning({ phone: leads.phone, email: leads.email })
    if (lead === undefined) return 'not-open' as const

    let customerId = existingId
    if (customerId === null) {
      const [created] = await tx
        .insert(customers)
        .values({
          name,
          billingPhone: lead.phone,
          billingEmail: lead.email,
          type: CUSTOMER_TYPE_FOR[propertyType],
          customerSince: businessLocalDate(),
        })
        .returning({ id: customers.id })
      if (created === undefined) throw new Error('winLead: customer insert returned no row.')
      customerId = created.id
    }

    const [property] = await tx
      .insert(properties)
      .values({ ...address, customerId, type: propertyType })
      .returning({ id: properties.id })
    if (property === undefined) throw new Error('winLead: property insert returned no row.')

    await tx.update(leads).set({ customerId }).where(eq(leads.id, id))
    await answerOpenQuote(tx, id, 'accepted')
    await tx.insert(leadEvents).values({ leadId: id, toStage: 'won', userId: auth.data.session.userId })
    return { propertyId: property.id }
  })

  if (outcome === 'not-open') return err(NOT_OPEN)
  if (outcome === 'no-customer') {
    return err({
      code: 'CUSTOMER_NOT_FOUND',
      message: 'Check the highlighted fields and try again.',
      fields: { customerId: 'That customer could not be found.' },
    })
  }

  refresh(id)
  revalidatePath('/customers')
  revalidatePath('/properties')
  return ok({ leadId: id, propertyId: outcome.propertyId })
}

/** A municipal property bills to a government account, which has its own tax and payment rules. */
const CUSTOMER_TYPE_FOR = {
  residential: 'residential',
  commercial: 'commercial',
  industrial: 'commercial',
  municipal: 'government',
} as const

// ---------------------------------------------------------------------------
// Form wrappers
// ---------------------------------------------------------------------------

export type LeadFormState = FormState

async function submit<T>(
  action: (input: unknown) => Promise<Result<T>>,
  previous: LeadFormState,
  formData: FormData,
  destination: (data: T) => string,
): Promise<LeadFormState> {
  const values = typedValues(formData)
  const result = await action(values)
  if (!result.ok) return { attempt: (previous.attempt ?? 0) + 1, error: result.error, values }
  redirect(destination(result.data))
}

const toLead = ({ leadId }: { leadId: string }) => `/leads/${leadId}`

export async function submitLeadForm(previous: LeadFormState, formData: FormData) {
  return submit(formData.get('id') ? updateLead : createLead, previous, formData, toLead)
}

export async function submitLogLeadForm(previous: LeadFormState, formData: FormData) {
  return submit(logLead, previous, formData, toLead)
}

export async function submitLoseLeadForm(previous: LeadFormState, formData: FormData) {
  return submit(loseLead, previous, formData, toLead)
}

export async function submitReopenLeadForm(previous: LeadFormState, formData: FormData) {
  return submit(reopenLead, previous, formData, toLead)
}

/** Lands on the new property, because the next thing is to book the first job there. */
export async function submitWinLeadForm(previous: LeadFormState, formData: FormData) {
  return submit(winLead, previous, formData, ({ propertyId }) => `/properties/${propertyId}`)
}
