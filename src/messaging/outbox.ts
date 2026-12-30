import 'server-only'

import { and, eq, sql } from 'drizzle-orm'

import type { ChannelSender } from '@/adapters/notifier/types'
import { createResendSender, emailApiKey, fromHeader } from '@/adapters/notifier/email-resend'
import { requireAuthUrl } from '@/auth/config'
import { brand } from '@/config/brand'
import type { db } from '@/db/client'
import { businessSettings, emailOptOuts, messageDeliveries, messageTemplates } from '@/db/schema/messages'
import { businessLocalDate } from '@/lib/datetime'
import { fillBlanks, MESSAGES, type MessageContent, type MessageKind, type MessageValues } from '@/lib/messages'

import { optOutUrl } from './opt-out'

// DECIDING TO SEND AND SENDING ARE TWO STEPS (TURF-015). `queueMessage` writes the row inside the
// caller's transaction, so a message exists exactly when the thing it is about does. `sendQueued` does
// the slow, failing part afterwards and can be run again safely.

export type Database = typeof db
export type Writer = Pick<Database, 'select' | 'insert' | 'update' | 'delete' | 'execute'>
export type Settings = typeof businessSettings.$inferSelect

const MAX_ATTEMPTS = 3
const BATCH = 40

export async function getSettings(reader: Pick<Writer, 'select'>): Promise<Settings> {
  const [row] = await reader.select().from(businessSettings).where(eq(businessSettings.id, 1))
  return (
    row ?? {
      id: 1,
      name: brand.name,
      phone: null,
      website: null,
      mailingAddress: null,
      email: null,
      emailDomainId: null,
      emailDomainVerified: false,
      emailDnsRecords: null,
      messagesOn: false,
      morningEmailOn: true,
      updatedAt: new Date(0),
    }
  )
}

/** What a message says today: the owner's version if they saved one, otherwise ours. */
export async function getMessageContent(reader: Pick<Writer, 'select'>, kind: MessageKind): Promise<MessageContent> {
  const [saved] = await reader.select().from(messageTemplates).where(eq(messageTemplates.kind, kind))
  const { subject, body, isOn, waitDays } = MESSAGES[kind]
  if (saved === undefined) return { subject, body, isOn, waitDays }
  return { subject: saved.subject, body: saved.body, isOn: saved.isOn, waitDays: waitDays === null ? null : saved.waitDays }
}

export type MessageRequest = {
  kind: MessageKind
  /** The thing this message is about. The same kind for the same thing is only ever sent once. */
  about: string
  to: string
  values: MessageValues
  leadId?: string
  invoiceId?: string
  /** Somebody pressed a button to send this one, so the switch for automatic messages does not apply. */
  isAskedFor?: boolean
}

/** Writes the message to be sent. False when it is switched off, opted out of, or already written. */
export async function queueMessage(writer: Writer, settings: Settings, request: MessageRequest): Promise<boolean> {
  if (!settings.messagesOn && !request.isAskedFor) return false
  const content = await getMessageContent(writer, request.kind)
  if (!content.isOn) return false

  const to = request.to.trim().toLowerCase()
  const isSales = MESSAGES[request.kind].group === 'leads'
  if (isSales) {
    const [optedOut] = await writer.select().from(emailOptOuts).where(eq(emailOptOuts.email, to))
    if (optedOut !== undefined) return false
  }

  const values: MessageValues = {
    'business name': settings.name,
    'business phone': settings.phone ?? settings.email ?? '',
    ...request.values,
  }
  const footer = isSales
    ? [
        '',
        '',
        [settings.name, settings.mailingAddress].filter(Boolean).join(', '),
        `Don’t want these emails? ${optOutUrl(requireAuthUrl(), to)}`,
      ].join('\n')
    : ''

  const written = await writer
    .insert(messageDeliveries)
    .values({
      idempotencyKey: `${request.kind}:${request.about}`,
      kind: request.kind,
      recipientEmail: to,
      subject: fillBlanks(content.subject, values),
      body: fillBlanks(content.body, values) + footer,
      leadId: request.leadId,
      invoiceId: request.invoiceId,
      businessDate: businessLocalDate(),
    })
    .onConflictDoNothing({ target: messageDeliveries.idempotencyKey })
    .returning({ id: messageDeliveries.id })
  return written.length > 0
}

/** The real sender, or null when this deployment is not ready to send as the business. */
export function senderFor(settings: Settings): ChannelSender | null {
  const apiKey = emailApiKey()
  if (apiKey === null || !settings.emailDomainVerified || settings.email === null) return null
  return createResendSender({ apiKey, from: fromHeader(settings.name, settings.email), replyTo: settings.email })
}

export type SendReport = { sent: number; failed: number; notSent: number }

/**
 * Sends what is waiting. Rows are claimed with SKIP LOCKED, so two runs at once split the work rather
 * than both sending it. A row left `sending` by a crash is taken again; the vendor drops the repeat
 * because the row id is its idempotency key, which it remembers for 24 hours, hence the 20-hour limit.
 */
export async function sendQueued(database: Database, sender: ChannelSender | null): Promise<SendReport> {
  await cancelPointless(database)

  const claimed = await database.execute<{ id: string; recipient_email: string; subject: string; body: string; kind: string }>(sql`
    update message_deliveries set status = 'sending', attempts = attempts + 1, claimed_at = now()
    where id in (
      select id from message_deliveries
      where status = 'queued'
         or (status = 'failed' and attempts < ${MAX_ATTEMPTS})
         or (status = 'sending' and attempts < ${MAX_ATTEMPTS}
             and claimed_at between now() - interval '20 hours' and now() - interval '15 minutes')
      order by created_at
      limit ${BATCH}
      for update skip locked
    )
    returning id, recipient_email, subject, body, kind`)

  const report: SendReport = { sent: 0, failed: 0, notSent: 0 }
  for (const row of claimed) {
    const finish = (values: Partial<typeof messageDeliveries.$inferInsert>) =>
      database
        .update(messageDeliveries)
        .set(values)
        .where(and(eq(messageDeliveries.id, row.id), eq(messageDeliveries.status, 'sending')))

    if (sender === null) {
      await finish({ status: 'not_sent', problem: 'Email isn’t set up yet, so this stayed here.' })
      report.notSent += 1
      continue
    }
    const result = await sender.send({
      kind: row.kind,
      recipient: { email: row.recipient_email },
      subject: row.subject,
      body: row.body,
      importance: 'important',
      idempotencyKey: row.id,
    })
    if (result.ok) {
      await finish({ status: 'sent', sentAt: new Date(), problem: null, providerMessageId: result.data.providerMessageId })
      report.sent += 1
    } else {
      await finish({ status: 'failed', problem: result.error.message })
      report.failed += 1
    }
  }
  return report
}

/** Reminding someone who has since paid or said yes is worse than not reminding them. */
async function cancelPointless(database: Database): Promise<void> {
  await database.execute(sql`
    update message_deliveries d set status = 'canceled', problem = 'No longer needed.'
    where d.status in ('queued', 'failed') and (
      (d.kind in ('invoice_due_soon', 'invoice_late_1', 'invoice_late_2') and exists (
        select 1 from invoices i where i.id = d.invoice_id and (i.paid_on is not null or i.reminders_paused)))
      or (d.kind in ('quote_reminder_1', 'quote_reminder_2') and exists (
        select 1 from leads l where l.id = d.lead_id and (l.stage <> 'quoted' or exists (
          select 1 from quotes q where q.lead_id = l.id and q.status in ('accepted', 'declined')))))
      or (d.kind like any (array['lead_%', 'quote_%']) and exists (
        select 1 from email_opt_outs o where o.email = d.recipient_email))
    )`)
}
