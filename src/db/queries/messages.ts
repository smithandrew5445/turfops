import 'server-only'

import { desc, eq, inArray } from 'drizzle-orm'

import { db } from '@/db/client'
import { messageDeliveries, messageTemplates } from '@/db/schema/messages'
import { can, type Role } from '@/lib/auth'
import { formatDate } from '@/lib/datetime'
import { isMessageKind, MESSAGE_KINDS, MESSAGES, type MessageContent, type MessageKind } from '@/lib/messages'

export type MessageSummary = MessageContent & { kind: MessageKind; isEdited: boolean }

export async function getMessages(viewer: { role: Role }): Promise<MessageSummary[]> {
  if (!can(viewer.role, 'settings:manage')) return []
  const saved = new Map((await db.select().from(messageTemplates)).map((row) => [row.kind, row]))
  return MESSAGE_KINDS.map((kind) => {
    const original = MESSAGES[kind]
    const row = saved.get(kind)
    return {
      kind,
      isEdited: row !== undefined,
      subject: row?.subject ?? original.subject,
      body: row?.body ?? original.body,
      isOn: row?.isOn ?? original.isOn,
      waitDays: original.waitDays === null ? null : (row?.waitDays ?? original.waitDays),
    }
  })
}

const STATUS_LABEL = {
  queued: 'Waiting to send',
  sending: 'Waiting to send',
  sent: 'Sent',
  failed: 'Didn’t send',
  not_sent: 'Not sent',
  canceled: 'Not needed',
} as const

export type DeliveryLine = {
  id: string
  title: string
  to: string
  subject: string
  body: string
  statusLabel: string
  isProblem: boolean
  problem: string | null
  whenLabel: string
}

export async function getRecentDeliveries(
  viewer: { role: Role },
  about: { leadId?: string } = {},
): Promise<DeliveryLine[]> {
  if (!can(viewer.role, 'settings:manage')) return []
  const rows = await db
    .select()
    .from(messageDeliveries)
    .where(about.leadId === undefined ? undefined : eq(messageDeliveries.leadId, about.leadId))
    .orderBy(desc(messageDeliveries.createdAt))
    .limit(20)
  return rows.map((row) => ({
    id: row.id,
    title: isMessageKind(row.kind) ? MESSAGES[row.kind].title : row.kind === 'owner_notice' ? 'A note to you' : 'Your morning email',
    to: row.recipientEmail,
    subject: row.subject,
    body: row.body,
    statusLabel: STATUS_LABEL[row.status],
    isProblem: row.status === 'failed',
    problem: row.problem,
    whenLabel: formatDate(row.sentAt ?? row.createdAt),
  }))
}

const REMINDER_LABEL = {
  queued: 'Reminder waiting to send',
  sending: 'Reminder waiting to send',
  sent: 'Reminded',
  failed: 'Reminder didn’t send',
  not_sent: 'Reminder not sent',
  canceled: '',
} as const

/** The last reminder each invoice got, for the invoice list. */
export async function getLastReminders(invoiceIds: readonly string[]): Promise<ReadonlyMap<string, string>> {
  if (invoiceIds.length === 0) return new Map()
  const rows = await db
    .select({ invoiceId: messageDeliveries.invoiceId, status: messageDeliveries.status, at: messageDeliveries.createdAt })
    .from(messageDeliveries)
    .where(inArray(messageDeliveries.invoiceId, [...invoiceIds]))
    .orderBy(messageDeliveries.createdAt)
  return new Map(
    rows
      .filter((row) => row.status !== 'canceled')
      .map((row) => [row.invoiceId ?? '', `${REMINDER_LABEL[row.status]} ${formatDate(row.at)}`]),
  )
}
