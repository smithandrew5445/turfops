'use server'

import { after } from 'next/server'
import { headers } from 'next/headers'

import { db } from '@/db/client'
import { emailOptOuts } from '@/db/schema/messages'
import { leadEvents, leads } from '@/db/schema/leads'
import { businessLocalDate } from '@/lib/datetime'
import { greetingName } from '@/lib/messages'
import { consume } from '@/lib/rate-limit/consume'
import { isOptOutToken } from '@/messaging/opt-out'
import { getSettings, queueMessage, senderFor, sendQueued } from '@/messaging/outbox'

import { type FormState, invalid, typedValues } from './form-state'
import { quoteRequestSchema } from './quote-request.schema'

// THE TWO ACTIONS ANYONE CAN CALL (TURF-090). No session, so each defends itself: the quote form by a
// limit and a trap field, the opt-out by a signed link.

const DONE = 'Thank you. We have your request and will be in touch soon.'
const PER_VISITOR = { window: 600, max: 5 }
/** Across everyone, so a crowd of addresses cannot use the automatic reply to send mail at scale.
 *  Keyed by the date: `consume` only starts over after a quiet window, and a busy form never has one. */
const PER_DAY = { window: 86_400, max: 60 }

export async function submitQuoteRequest(previous: FormState, formData: FormData): Promise<FormState> {
  const values = typedValues(formData)
  const attempt = (previous.attempt ?? 0) + 1
  // Hidden from people, so only a script fills it in. It is told it worked, so it has nothing to learn.
  if (values.company) return { attempt, done: DONE }

  const parsed = quoteRequestSchema.safeParse(values)
  if (!parsed.success) {
    const problem = invalid(parsed.error)
    return problem.ok ? { attempt } : { attempt, error: problem.error, values }
  }

  const visitor = (await headers()).get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown'
  for (const [key, rule] of [[`quote-form:${visitor}`, PER_VISITOR], [`quote-form:${businessLocalDate()}`, PER_DAY]] as const) {
    if (!(await consume(db, key, rule)).allowed) {
      return { attempt, error: { message: 'We can’t take more requests online right now. Please call us instead.' }, values }
    }
  }

  await db.transaction(async (tx) => {
    const today = businessLocalDate()
    const [lead] = await tx
      .insert(leads)
      .values({ ...parsed.data, receivedOn: today, followUpOn: today })
      .returning({ id: leads.id })
    if (lead === undefined) throw new Error('submitQuoteRequest: insert returned no row.')
    await tx.insert(leadEvents).values({ leadId: lead.id, toStage: 'new', note: 'Filled in the quote form.' })
    if (parsed.data.email !== null) {
      await queueMessage(tx, await getSettings(tx), {
        kind: 'lead_reply',
        about: lead.id,
        to: parsed.data.email,
        leadId: lead.id,
        values: { 'first name': greetingName(parsed.data.name) },
      })
    }
  })

  // After the answer is on its way, so nobody watches a spinner while an email goes out.
  after(async () => {
    await sendQueued(db, senderFor(await getSettings(db)))
  })
  return { attempt, done: DONE }
}

export async function submitOptOut(previous: FormState, formData: FormData): Promise<FormState> {
  const { email = '', key = '' } = typedValues(formData)
  if (!isOptOutToken(email, key)) {
    return { attempt: (previous.attempt ?? 0) + 1, error: { message: 'This link isn’t complete. Open it again from the email.' } }
  }
  await db.insert(emailOptOuts).values({ email: email.trim().toLowerCase() }).onConflictDoNothing()
  return { done: 'Done. You won’t get any more of these emails.' }
}
