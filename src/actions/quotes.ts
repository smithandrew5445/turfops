'use server'

import { randomBytes } from 'node:crypto'
import { after } from 'next/server'
import { headers } from 'next/headers'
import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { and, eq, inArray } from 'drizzle-orm'

import { requireAuthUrl } from '@/auth/config'
import { requirePermission } from '@/auth/guard'
import { db } from '@/db/client'
import { leadEvents, leads } from '@/db/schema/leads'
import { messageDeliveries } from '@/db/schema/messages'
import { quoteLines, quotes } from '@/db/schema/quotes'
import { businessLocalDate } from '@/lib/datetime'
import { nextFollowUp, OPEN_LEAD_STAGES } from '@/lib/leads'
import { greetingName } from '@/lib/messages'
import { priceText, QUOTE_GOOD_FOR_DAYS } from '@/lib/quotes'
import { consume } from '@/lib/rate-limit/consume'
import { err, ok, type Result } from '@/lib/result'
import { getSettings, queueMessage, senderFor, sendQueued } from '@/messaging/outbox'
import { quoteUrl } from '@/messaging/quote-link'

import { type FormState, invalid, typedValues } from './form-state'
import { addDays } from './invoices.schema'
import { answerQuoteSchema, QUOTE_NO_REASONS, saveQuoteSchema } from './quotes.schema'

// QUOTES (TURF-093). `saveQuote` is the owner's. `answerQuote` is the customer's: no session, and the long
// random token in their link is what lets them in.

function sendSoon(): void {
  after(async () => {
    await sendQueued(db, senderFor(await getSettings(db)))
  })
}

export async function saveQuote(input: unknown): Promise<Result<{ leadId: string }>> {
  const auth = await requirePermission('lead:manage')
  if (!auth.ok) return auth
  const parsed = saveQuoteSchema.safeParse(input)
  if (!parsed.success) return invalid(parsed.error)
  const { leadId, lines, note, send } = parsed.data
  const today = businessLocalDate()
  const goodUntil = parsed.data.goodUntil ?? addDays(today, QUOTE_GOOD_FOR_DAYS)
  if (goodUntil < today) {
    return err({ code: 'VALIDATION_FAILED', message: 'Check the highlighted fields and try again.', fields: { goodUntil: 'Pick today or later.' } })
  }

  const saved = await db.transaction(async (tx) => {
    const [lead] = await tx
      .select({ name: leads.name, email: leads.email, followUpOn: leads.followUpOn })
      .from(leads)
      .where(and(eq(leads.id, leadId), inArray(leads.stage, [...OPEN_LEAD_STAGES])))
      .for('update')
    if (lead === undefined) return false

    await tx.update(quotes).set({ status: 'replaced' }).where(and(eq(quotes.leadId, leadId), inArray(quotes.status, ['open', 'accepted'])))
    const [quote] = await tx
      .insert(quotes)
      .values({ leadId, note, goodUntil, token: randomBytes(18).toString('base64url') })
      .returning({ id: quotes.id, number: quotes.number, token: quotes.token })
    if (quote === undefined) throw new Error('saveQuote: insert returned no row.')
    await tx.insert(quoteLines).values(lines.map((line, position) => ({ ...line, position, quoteId: quote.id })))

    await tx
      .update(leads)
      .set({ stage: 'quoted', followUpOn: nextFollowUp({ stage: 'quoted', chosen: null, previous: null, today }), updatedAt: new Date() })
      .where(eq(leads.id, leadId))
    // Always a move to quoted, even from quoted: the reminders count from the latest one.
    await tx.insert(leadEvents).values({
      leadId, toStage: 'quoted', note: `Quote ${quote.number}: ${priceText(lines)}.`, userId: auth.data.session.userId,
    })
    if (send && lead.email !== null) {
      await queueMessage(tx, await getSettings(tx), {
        kind: 'quote_sent',
        about: quote.id,
        to: lead.email,
        leadId,
        isAskedFor: true,
        values: {
          'first name': greetingName(lead.name),
          'quote number': String(quote.number),
          'quote price': priceText(lines),
          'quote link': quoteUrl(quote.token),
        },
      })
    }
    return true
  })
  if (!saved) {
    return err({ code: 'LEAD_NOT_OPEN', message: 'This lead is already closed, or it was removed. Reload the page to see where it stands.' })
  }
  if (send) sendSoon()
  revalidatePath('/leads', 'layout')
  return ok({ leadId })
}

const CALL_US = { code: 'QUOTE_NOT_OPEN', message: 'This quote has changed since you opened it. Reload the page, or call us.' } as const

export async function answerQuote(input: unknown): Promise<Result<null>> {
  const parsed = answerQuoteSchema.safeParse(input)
  if (!parsed.success) return invalid(parsed.error)
  const reply = parsed.data
  const today = businessLocalDate()

  const saved = await db.transaction(async (tx) => {
    // The lead first, like every other writer, so two of them cannot wait on each other.
    const [found] = await tx.select({ leadId: quotes.leadId }).from(quotes).where(eq(quotes.token, reply.token))
    if (found === undefined) return false
    const [lead] = await tx
      .select({ id: leads.id, name: leads.name, phone: leads.phone, email: leads.email })
      .from(leads)
      .where(and(eq(leads.id, found.leadId), inArray(leads.stage, [...OPEN_LEAD_STAGES])))
      .for('update')
    const [quote] = await tx.select().from(quotes).where(and(eq(quotes.token, reply.token), eq(quotes.status, 'open')))
    if (lead === undefined || quote === undefined || quote.goodUntil < today) return false

    const isYes = reply.answer === 'yes'
    await tx
      .update(quotes)
      .set({ status: isYes ? 'accepted' : 'declined', answeredAt: new Date(), answeredBy: isYes ? reply.name : null })
      .where(eq(quotes.id, quote.id))
    // Due today either way: a yes needs a date, and a no is sometimes only a question about the price.
    await tx.update(leads).set({ followUpOn: today, updatedAt: new Date() }).where(eq(leads.id, lead.id))
    const what = isYes
      ? `Said yes to quote ${quote.number} online. Signed ${reply.name}.`
      : [`Said no to quote ${quote.number} online. Reason: ${QUOTE_NO_REASONS[reply.reason].toLowerCase()}.`, reply.note].filter(Boolean).join('\n')
    await tx.insert(leadEvents).values({ leadId: lead.id, note: what })

    const settings = await getSettings(tx)
    if (settings.email !== null) {
      await tx
        .insert(messageDeliveries)
        .values({
          idempotencyKey: `owner_notice:${quote.id}`,
          kind: 'owner_notice',
          recipientEmail: settings.email,
          subject: `${lead.name} said ${reply.answer} to your quote`.replace(/\s+/g, ' '),
          body: [what, '', `Call them: ${lead.phone ?? lead.email}`, `${requireAuthUrl()}/leads/${lead.id}`].join('\n'),
          businessDate: today,
        })
        .onConflictDoNothing({ target: messageDeliveries.idempotencyKey })
    }
    return true
  })
  if (!saved) return err(CALL_US)
  sendSoon()
  revalidatePath('/leads', 'layout')
  revalidatePath(`/q/${reply.token}`)
  return ok(null)
}

export async function submitQuoteForm(previous: FormState, formData: FormData): Promise<FormState> {
  const values = typedValues(formData)
  const result = await saveQuote(values)
  if (!result.ok) return { attempt: (previous.attempt ?? 0) + 1, error: result.error, values }
  redirect(`/leads/${result.data.leadId}`)
}

const PER_VISITOR = { window: 600, max: 20 }

export async function submitQuoteAnswer(previous: FormState, formData: FormData): Promise<FormState> {
  const values = typedValues(formData)
  const attempt = (previous.attempt ?? 0) + 1
  const visitor = (await headers()).get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown'
  if (!(await consume(db, `quote-answer:${visitor}`, PER_VISITOR)).allowed) {
    return { attempt, error: { message: 'Please wait a few minutes and try again, or call us.' }, values }
  }
  const result = await answerQuote(values)
  // The page itself then shows the answer, so there is nothing to add here.
  return result.ok ? { attempt } : { attempt, error: result.error, values }
}
